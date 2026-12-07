import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { currentWorkspaceId } from "@/lib/workspace-server";
import { workspaceById } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

// GET /api/wa-groups
//
// Which WhatsApp group (if any) the accounting ERP has linked for each store of the active workspace; the Upload page shows it next to the
// "Send to group (Oli)" button. The ERP owns the link (Optimizing > Clients), this route only READS it, ON THE SERVER (ERP_API_KEY never reaches the browser).
//   ERP side:  GET {ERP_WA_CLIENT_GROUPS_URL}?source=reline&workspace=<workspace name>&fresh=1   (fresh=1 skips the ERP 5-minute cache)   Authorization: Bearer ERP_API_KEY
//              -> { rows: [{ store, client?, group: string | null, erpUrl? }] }
//   Here:      { available: boolean, groups: { [store]: { group, client?, erpUrl? } }, erpUrl }
// While the ERP has no such endpoint (404 / error / timeout) `available` is false and the Upload page simply shows nothing extra.
// Only a logged-in Super Admin or Admin (the people who see the button).

const ERP_URL = process.env.ERP_WA_CLIENT_GROUPS_URL || "https://erp.profesoronline.id/api/v1/erp/wa/client-groups";
const NO_STORE = { "Cache-Control": "no-store" };
const out = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
const originOf = (u: string) => { try { return new URL(u).origin; } catch { return ""; } };

type Row = { store?: unknown; client?: unknown; group?: unknown; erpUrl?: unknown };
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return out({ error: "AUTH_REQUIRED" }, 401);
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  const role = (profile as { role?: string } | null)?.role;
  if (role !== "superadmin" && role !== "client_admin") return out({ error: "FORBIDDEN" }, 403);

  const key = process.env.ERP_API_KEY;
  const erpUrl = process.env.ERP_CLIENTS_URL || originOf(ERP_URL);
  if (!key) return out({ available: false, groups: {}, erpUrl });

  const ws = workspaceById(await currentWorkspaceId());
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12_000);
  try {
    const res = await fetch(`${ERP_URL}?source=reline&workspace=${encodeURIComponent(ws.name)}&fresh=1`, { headers: { Authorization: `Bearer ${key}` }, signal: ctl.signal, cache: "no-store" });
    if (!res.ok) return out({ available: false, groups: {}, erpUrl });
    const j = (await res.json().catch(() => null)) as { rows?: Row[] } | null;
    if (!j || !Array.isArray(j.rows)) return out({ available: false, groups: {}, erpUrl });
    const groups: Record<string, { group: string | null; client: string | null; erpUrl: string | null }> = {};
    for (const r of j.rows) {
      const store = str(r.store);
      if (!store) continue;
      const link = str(r.erpUrl);
      groups[store] = { group: str(r.group), client: str(r.client), erpUrl: link && /^https:\/\//.test(link) ? link : null };
    }
    return out({ available: true, groups, erpUrl });
  } catch {
    return out({ available: false, groups: {}, erpUrl });
  } finally {
    clearTimeout(timer);
  }
}
