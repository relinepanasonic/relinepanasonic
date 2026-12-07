import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { currentWorkspaceId } from "@/lib/workspace-server";
import { workspaceById } from "@/lib/workspace";
import { parseYm, previousMonth, WEEKS_NEEDED } from "@/lib/monthlyReport";
import { weeksReady } from "@/lib/monthlyReport.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// "Finish all report": the monthly client report PDF goes to the client's WhatsApp group through the accounting ERP (Oli).
//   GET  /api/wa-monthly?store=&month=YYYY-MM   -> { group, status: "not_sent" | "sent" | "failed", sentAt, canSend }  (what the ERP knows)
//   POST /api/wa-monthly  multipart: store, month, resend?, file (the PDF)  -> the ERP's answer
// Both call the ERP ON THE SERVER with the same ERP_API_KEY as the weekly report, so the key never reaches the browser.
//   - Only a logged-in Super Admin or Admin. The store must be a dealer of the active workspace.
//   - Only the PREVIOUS month (never the current one), and for a send only a store with at least 4 complete weeks (5 files each).
//   - The ERP gets exactly: source=reline, store, workspace, month, sentBy (from the session), resend=1 (only for Send again) and file. Nothing else.
//   - NO automatic retry: one request here is one call to the ERP.
const ERP_URL = process.env.ERP_WA_CLIENT_MONTHLY_URL || "https://erp.profesoronline.id/api/v1/erp/wa/client-monthly";
const TIMEOUT_MS = 55_000;
const MAX_BYTES = 3.5 * 1024 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };
const KNOWN = ["ok", "sent", "group", "client", "status", "canSend", "sentAt", "error", "message", "erpUrl", "detail"] as const;
const out = (body: Record<string, unknown>, status: number) => NextResponse.json(body, { status, headers: NO_STORE });

async function who() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { fail: out({ error: "AUTH_REQUIRED" }, 401) } as const;
  const { data: profile } = await supabase.from("profiles").select("role, display_name, email").eq("id", user.id).single();
  const p = profile as { role?: string; display_name?: string | null; email?: string | null } | null;
  if (!p || (p.role !== "superadmin" && p.role !== "client_admin")) return { fail: out({ error: "FORBIDDEN" }, 403) } as const;
  const key = process.env.ERP_API_KEY;
  if (!key) return { fail: out({ error: "not_configured", message: "ERP_API_KEY is not set on the server." }, 500) } as const;
  const ws = workspaceById(await currentWorkspaceId());
  const sentBy = (p.display_name || p.email?.split("@")[0] || "").trim() || undefined;
  return { fail: null, supabase, key, ws, sentBy } as const;
}

async function dealerExists(supabase: Awaited<ReturnType<typeof createClient>>, store: string) {
  const { data, error } = await supabase.from("sales_rows").select("id").eq("store_name", store).limit(1);
  return error ? null : !!data?.length;
}

// the ERP's answer, known fields only; a 401 is a configuration problem and never shows the ERP's own text
async function answer(res: Response): Promise<NextResponse> {
  if (res.status === 401) return out({ error: "erp_auth", message: "The ERP did not accept the key (401). Ask the administrator to check ERP_API_KEY." }, 502);
  const text = await res.text();
  let j: Record<string, unknown> | null = null;
  try { j = text ? (JSON.parse(text) as Record<string, unknown>) : null; } catch { j = null; }
  if (!j || typeof j !== "object") return out({ error: "erp_error", message: `The ERP answered ${res.status} without a readable body.` }, 502);
  const body: Record<string, unknown> = {};
  for (const k of KNOWN) if (k in j) body[k] = j[k];
  const status = [200, 400, 404, 409, 413, 502].includes(res.status) ? res.status : 502;
  if (status === 502 && !body.error) body.error = "erp_error";
  if (status === 502 && !body.message) body.message = `The ERP answered ${res.status}.`;
  return out(body, status);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const w = await who();
  if (w.fail) return w.fail;
  const store = (req.nextUrl.searchParams.get("store") || "").trim();
  const target = parseYm(req.nextUrl.searchParams.get("month"));
  if (!store || store.length > 200 || !target) return out({ error: "bad_request", message: "store and month (YYYY-MM) are required." }, 400);

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const q = new URLSearchParams({ source: "reline", store, workspace: w.ws.name, month: target.ym });
    const res = await fetch(`${ERP_URL}?${q}`, { headers: { Authorization: `Bearer ${w.key}` }, signal: ctl.signal, cache: "no-store" });
    if (res.status === 404) return out({ error: "unavailable", message: "The ERP has no monthly report endpoint yet." }, 502);
    return await answer(res);
  } catch {
    return out({ error: "erp_unreachable", message: "The ERP could not be reached." }, 502);
  } finally { clearTimeout(timer); }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const w = await who();
  if (w.fail) return w.fail;
  const form = await req.formData().catch(() => null);
  if (!form) return out({ error: "bad_request", message: "Send the report as multipart/form-data." }, 400);
  const store = String(form.get("store") ?? "").trim();
  const target = parseYm(form.get("month"));
  const file = form.get("file");
  const resend = String(form.get("resend") ?? "") === "1";
  if (!store || store.length > 200 || !target) return out({ error: "bad_request", message: "Pick a store and a month (YYYY-MM)." }, 400);
  if (target.ym !== previousMonth().ym) return out({ error: "not_finished", message: "Only the previous month can be sent, never the current one." }, 400);
  if (!(file instanceof File) || file.size === 0) return out({ error: "bad_request", message: "The PDF is missing." }, 400);
  if (file.size > MAX_BYTES) return out({ error: "too_big", message: `The report is ${(file.size / 1048576).toFixed(1)} MB; the limit is 3.5 MB.` }, 413);
  const head = new TextDecoder().decode(new Uint8Array(await file.slice(0, 5).arrayBuffer()));
  if (!head.startsWith("%PDF")) return out({ error: "bad_request", message: "The file is not a PDF." }, 400);

  const exists = await dealerExists(w.supabase, store);
  if (exists === null) return out({ error: "bad_request", message: "Could not check the dealer." }, 500);
  if (!exists) return out({ error: "bad_request", message: `No data for dealer "${store}" in this workspace.` }, 400);
  const ready = await weeksReady(w.supabase, store, target);
  if (!ready) return out({ error: "bad_request", message: "Could not check the uploaded weeks." }, 500);
  if (!ready.ok) return out({ error: "not_ready", message: `${store} has ${ready.weeks} of ${WEEKS_NEEDED} weeks with all 5 files in ${target.name} ${target.year}.` }, 400);

  const fd = new FormData();
  fd.set("source", "reline");
  fd.set("store", store);
  fd.set("workspace", w.ws.name);
  fd.set("month", target.ym);
  if (w.sentBy) fd.set("sentBy", w.sentBy);
  if (resend) fd.set("resend", "1");
  fd.set("file", new Blob([await file.arrayBuffer()], { type: "application/pdf" }), `Laporan-Bulanan-${store.replace(/[\\/:*?"<>|]/g, "")}-${target.ym}.pdf`);

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ERP_URL, { method: "POST", headers: { Authorization: `Bearer ${w.key}` }, body: fd, signal: ctl.signal, cache: "no-store" });
    return await answer(res);
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return out({ error: aborted ? "timeout" : "erp_unreachable", message: aborted ? "The ERP did not answer in time. Check WhatsApp before sending again: the report may have gone out." : "The ERP could not be reached." }, 502);
  } finally { clearTimeout(timer); }
}
