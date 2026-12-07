import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

let user: { id: string } | null = { id: "u1" };
let profile: { role: string; display_name: string | null; email: string | null } | null = { role: "client_admin", display_name: "Vani", email: "v@x.id" };
let dealerExists = true;
let uploads: unknown[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: (t: string) => t === "profiles"
      ? { select: () => ({ eq: () => ({ single: async () => ({ data: profile }) }) }) }
      : t === "uploads"
        ? { select: () => ({ eq: () => ({ order: () => ({ range: async () => ({ data: uploads, error: null }) }) }) }) }
        : { select: () => ({ eq: () => ({ limit: async () => ({ data: dealerExists ? [{ id: 1 }] : [], error: null }) }) }) },
  }),
}));
vi.mock("@/lib/workspace-server", () => ({ currentWorkspaceId: async () => "alpha" }));

const KEY = "test-only-erp-key";
const fetchMock = vi.fn();
const erp = (status: number, body: unknown) => fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status }));
const MONTH = "2026-11";
const week = (tanggal: string) => [
  { source: "perf", meta: { store_name: "S", tanggal } }, { source: "spos", meta: { store_name: "S", tanggal } },
  { source: "ads", meta: { store_name: "S", tanggal, kind: "ads" } },
  { source: "ads", meta: { store_name: "S", tanggal, kind: "ads_group", ads_level: "incubation" } },
  { source: "ads", meta: { store_name: "S", tanggal, kind: "ads_group", ads_level: "x" } },
];
const FOUR = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"].flatMap(week);
const pdf = (size = 100) => new File([new TextEncoder().encode("%PDF-1.4 " + "x".repeat(size))], "r.pdf", { type: "application/pdf" });
const post = (fields: Record<string, string>, file: File | null = pdf()) => {
  const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); if (file) fd.set("file", file);
  return new NextRequest(new URL("/api/wa-monthly", "http://localhost"), { method: "POST", body: fd });
};
const get = (q: string) => new NextRequest(new URL(`/api/wa-monthly?${q}`, "http://localhost"));

describe("/api/wa-monthly", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-07T03:00:00Z"));
    process.env.ERP_API_KEY = KEY;
    user = { id: "u1" }; profile = { role: "client_admin", display_name: "Vani", email: "v@x.id" }; dealerExists = true; uploads = FOUR;
    fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock);
  });

  it("GET: admin only; asks the ERP with source, workspace name, store, month and the key", async () => {
    const { GET } = await import("./route");
    user = null; expect((await GET(get(`store=S&month=${MONTH}`))).status).toBe(401);
    user = { id: "u1" }; profile = { role: "sales", display_name: null, email: null }; expect((await GET(get(`store=S&month=${MONTH}`))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    profile = { role: "client_admin", display_name: "Vani", email: null };
    erp(200, { group: "G", status: "not_sent", sentAt: null, canSend: true, secret: "no" });
    const r = await GET(get(`store=S&month=${MONTH}`)); const j = await r.json();
    expect(r.status).toBe(200); expect(j).toEqual({ group: "G", status: "not_sent", sentAt: null, canSend: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("source=reline"); expect(String(url)).toContain("workspace=Alpha+Project"); expect(String(url)).toContain("month=2026-11"); expect(String(url)).toContain("store=S");
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect((await GET(get("store=S&month=nope"))).status).toBe(400);
  });

  it("POST sends exactly source, store, workspace, month, sentBy and file; resend only when asked", async () => {
    const { POST } = await import("./route");
    erp(200, { ok: true, sent: true, group: "G" });
    const r = await POST(post({ store: "S", month: MONTH }));
    expect([r.status, (await r.json()).sent]).toEqual([200, true]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://erp.profesoronline.id/api/v1/erp/wa/client-monthly");
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    const fd = init.body as FormData;
    expect([...fd.keys()].sort()).toEqual(["file", "month", "sentBy", "source", "store", "workspace"]);
    expect([fd.get("source"), fd.get("store"), fd.get("workspace"), fd.get("month"), fd.get("sentBy")]).toEqual(["reline", "S", "Alpha Project", "2026-11", "Vani"]);
    expect((fd.get("file") as File).name).toBe("Laporan-Bulanan-S-2026-11.pdf");
    erp(200, { ok: true, sent: true });
    await POST(post({ store: "S", month: MONTH, resend: "1", sentBy: "Hacker" }));
    const fd2 = fetchMock.mock.calls[1][1].body as FormData;
    expect(fd2.get("resend")).toBe("1"); expect(fd2.get("sentBy")).toBe("Vani");
  });

  it("POST refuses before calling the ERP: current month, fewer than 4 weeks, unknown dealer, big or non-PDF file, no file", async () => {
    const { POST } = await import("./route");
    let r = await POST(post({ store: "S", month: "2026-12" })); expect([r.status, (await r.json()).error]).toEqual([400, "not_finished"]);
    uploads = week("2026-11-02").concat(week("2026-11-09"), week("2026-11-16"));
    r = await POST(post({ store: "S", month: MONTH })); const j = await r.json(); expect([r.status, j.error]).toEqual([400, "not_ready"]); expect(j.message).toContain("3 of 4");
    uploads = FOUR; dealerExists = false;
    expect((await POST(post({ store: "S", month: MONTH }))).status).toBe(400);
    dealerExists = true;
    r = await POST(post({ store: "S", month: MONTH }, pdf(4 * 1024 * 1024))); expect([r.status, (await r.json()).error]).toEqual([413, "too_big"]);
    expect((await POST(post({ store: "S", month: MONTH }, new File(["hello"], "a.pdf")))).status).toBe(400);
    expect((await POST(post({ store: "S", month: MONTH }, null))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an older finished month can be sent too; the current and a future month cannot", async () => {
    const { POST } = await import("./route");
    uploads = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].flatMap(week);
    erp(200, { ok: true, sent: true });
    expect((await POST(post({ store: "S", month: "2026-10" }))).status).toBe(200);
    expect((await POST(post({ store: "S", month: "2027-01" }))).status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a month with 5 weeks still needs only 4", async () => {
    const { POST } = await import("./route");
    uploads = [...FOUR, ...week("2026-11-30").slice(0, 2)];
    erp(200, { ok: true, sent: true });
    expect((await POST(post({ store: "S", month: MONTH }))).status).toBe(200);
  });

  it("passes the ERP's answers on: no_group, already_sent, pdf_off, send_failed, 413; a 401 is a configuration problem", async () => {
    const { POST } = await import("./route");
    const cases: [number, Record<string, unknown>][] = [[409, { error: "no_group" }], [409, { error: "already_sent", sentAt: "2026-12-01T03:00:00.000Z" }], [409, { error: "pdf_off" }], [502, { error: "send_failed", message: "WhatsApp refused" }], [413, { error: "too_big", message: "big" }]];
    for (const [status, body] of cases) {
      erp(status, body); const r = await POST(post({ store: "S", month: MONTH })); const j = await r.json();
      expect([r.status, j.error]).toEqual([status, body.error]);
    }
    erp(401, null); const r = await POST(post({ store: "S", month: MONTH })); const j = await r.json();
    expect([r.status, j.error]).toEqual([502, "erp_auth"]); expect(JSON.stringify(j)).not.toContain(KEY);
  });

  it("no key on the server is a 500 and nothing is sent; a network error is a 502 with no retry", async () => {
    const { POST } = await import("./route");
    fetchMock.mockRejectedValueOnce(new Error("down"));
    const r = await POST(post({ store: "S", month: MONTH })); expect([r.status, (await r.json()).error]).toEqual([502, "erp_unreachable"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    delete process.env.ERP_API_KEY;
    expect((await POST(post({ store: "S", month: MONTH }))).status).toBe(500); expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
