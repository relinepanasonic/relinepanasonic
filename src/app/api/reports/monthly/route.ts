import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { renderBodPdf } from "@/lib/renderBodPdf";
import { parseYm, previousMonth, WEEKS_NEEDED } from "@/lib/monthlyReport";
import { weeksReady } from "@/lib/monthlyReport.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/reports/monthly  { store, month: "YYYY-MM" }  ->  the monthly report PDF of that store ("Finish all report", step 1 of 2).
// Same report as the dashboard's BOD download (all the weeks of the month, charts and totals), scoped to one dealer and one month, in Bahasa.
// Only a Super Admin or Admin, only the PREVIOUS month, only a store with at least 4 complete weeks (5 files each).
// Nothing is sent anywhere here: the browser keeps the PDF and posts it to /api/wa-monthly.
const MAX_BYTES = 3.5 * 1024 * 1024;     // the ERP's limit; a Vercel request body may not exceed 4.5 MB
const NO_STORE = { "Cache-Control": "no-store" };
const err = (error: string, message: string, status: number) => NextResponse.json({ error, message }, { status, headers: NO_STORE });

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return err("AUTH_REQUIRED", "Please log in again.", 401);
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  const role = (profile as { role?: string } | null)?.role;
  if (role !== "superadmin" && role !== "client_admin") return err("FORBIDDEN", "Only an Admin can finish the report.", 403);

  const b = (await req.json().catch(() => ({}))) as { store?: unknown; month?: unknown };
  const store = typeof b.store === "string" ? b.store.trim() : "";
  const target = parseYm(b.month);
  if (!store || store.length > 200 || !target) return err("bad_request", "Pick a store and a month (YYYY-MM).", 400);
  if (target.ym !== previousMonth().ym) return err("not_finished", "Only the previous month can be finished, never the current one.", 400);

  const ready = await weeksReady(supabase, store, target);
  if (!ready) return err("bad_request", "Could not check the uploaded weeks.", 500);
  if (!ready.ok) return err("not_ready", `${store} has ${ready.weeks} of ${WEEKS_NEEDED} weeks with all 5 files in ${target.name} ${target.year}.`, 400);

  const r = await renderBodPdf(supabase, { year: String(target.year), month: target.name, dealer: store, lang: "id" });
  if (!r.ok) return err("no_data", r.error, r.status);
  if (r.buffer.length > MAX_BYTES) return err("too_big", `The report is ${(r.buffer.length / 1048576).toFixed(1)} MB; the limit is 3.5 MB.`, 413);

  return new NextResponse(new Uint8Array(r.buffer), {
    status: 200,
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Laporan-Bulanan-${store.replace(/[\\/:*?"<>|]/g, "")}-${target.ym}.pdf"`, ...NO_STORE },
  });
}
