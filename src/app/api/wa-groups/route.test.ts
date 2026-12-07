import { describe, it, expect, vi, beforeEach } from "vitest";

let user: { id: string } | null = { id: "u1" };
let role: string | null = "client_admin";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: role ? { role } : null }) }) }) }),
  }),
}));
vi.mock("@/lib/workspace-server", () => ({ currentWorkspaceId: async () => "gobel" }));

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) => fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status }));

describe("GET /api/wa-groups", () => {
  beforeEach(() => {
    process.env.ERP_API_KEY = "test-only-key";
    user = { id: "u1" }; role = "client_admin";
    fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock);
  });

  it("only for a logged-in Super Admin or Admin", async () => {
    const { GET } = await import("./route");
    user = null; expect((await GET()).status).toBe(401);
    user = { id: "u1" }; role = "store_user"; expect((await GET()).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps the ERP rows by store, asks with the key and the workspace name, never leaks the key", async () => {
    const { GET } = await import("./route");
    reply(200, { rows: [{ store: "One Stop - Sunter", client: "PT. Paradise", group: "One Stop WA", erpUrl: "https://erp.example/clients/42" }, { store: "Multi - Tangerang", group: null }, { store: "", group: "x" }] });
    const r = await GET(); const j = await r.json();
    expect(r.status).toBe(200); expect(j.available).toBe(true);
    expect(j.groups["One Stop - Sunter"]).toEqual({ group: "One Stop WA", client: "PT. Paradise", erpUrl: "https://erp.example/clients/42" });
    expect(j.groups["Multi - Tangerang"]).toEqual({ group: null, client: null, erpUrl: null });
    expect(Object.keys(j.groups)).toHaveLength(2);
    const [url, init] = fetchMock.mock.calls[0]; expect(String(url)).toMatch(/source=reline&workspace=.*&fresh=1/); expect(init.headers.Authorization).toBe("Bearer test-only-key");
    expect(JSON.stringify(j)).not.toContain("test-only-key");
  });

  it("a non-https link from the ERP is dropped; an ERP without the endpoint (404), an error or a bad body means available:false", async () => {
    const { GET } = await import("./route");
    reply(200, { rows: [{ store: "A", group: "G", erpUrl: "javascript:alert(1)" }] });
    expect((await (await GET()).json()).groups.A.erpUrl).toBeNull();
    reply(404, { error: "not_found" }); expect((await (await GET()).json()).available).toBe(false);
    reply(200, { nope: 1 }); expect((await (await GET()).json()).available).toBe(false);
    fetchMock.mockRejectedValueOnce(new Error("down")); expect((await (await GET()).json()).available).toBe(false);
  });
});
