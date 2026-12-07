import { fmtDate } from "@/lib/dates";
import { renderToBuffer } from "@react-pdf/renderer";
import { BodReportDocument, prevMonth, lastN, type Summary, type BaselineVsActive, type Scope } from "@/lib/bodReportPdf";
import { BOD_T, periodOrAllLabel } from "@/lib/bodLang";
import type { Lang } from "@/lib/dashLang";
import type { createClient } from "@/lib/supabase/server";

// The BOD / monthly report PDF for one scope (year, month, city, dealer...). Shared by POST /api/reports/bod (the dashboard's download)
// and POST /api/reports/monthly (the "Finish all report" button of the Upload page). Every figure comes from dashboard_summary /
// dashboard_baseline_vs_active, which are SECURITY DEFINER RPCs that scope their result to the caller's role: the PDF holds exactly what
// that user can already see.
export type RenderResult = { ok: true; buffer: Buffer; filename: string } | { ok: false; status: number; error: string };

export async function renderBodPdf(supabase: Awaited<ReturnType<typeof createClient>>, f: Partial<Scope> & { lang?: Lang }): Promise<RenderResult> {
  const year = f.year ? Number(f.year) : null;
  const quarter = f.quarter || null;
  const month = f.month || null;
  const week = f.week || null;
  const city = f.city || null;
  const dealer = f.dealer || null;
  const lang: Lang = f.lang === "en" || f.lang === "jp" ? f.lang : "id";
  const t = BOD_T[lang];

  const args = (y: number | null, q: string | null, m: string | null, w: string | null) => ({
    p_year: y, p_quarter: q, p_month: m, p_week: w, p_city: city, p_store: dealer,
  });

  // Comparison period for the MoM deltas: the previous month when a month is picked, else the previous year when only a year is picked.
  // With no period filter at all there is nothing meaningful to compare against, so deltas render as "—" rather than inventing a baseline.
  let prevArgs: ReturnType<typeof args> | null = null;
  if (year && month) {
    const p = prevMonth(year, month);
    prevArgs = args(p.year, null, p.month, week);
  } else if (year) {
    prevArgs = args(year - 1, quarter, null, week);
  }

  const [curRes, prevRes, trendRes, bvaRes] = await Promise.all([
    supabase.rpc("dashboard_summary", args(year, quarter, month, week)),
    prevArgs ? supabase.rpc("dashboard_summary", prevArgs) : Promise.resolve({ data: null, error: null }),
    // Trend charts need history: a month-filtered summary only ever holds that one month's bucket, so this one drops month/week/quarter.
    supabase.rpc("dashboard_summary", args(year, null, null, null)),
    supabase.rpc("dashboard_baseline_vs_active", { p_city: city, p_store: dealer }),
  ]);

  if (curRes.error || !curRes.data) {
    const noDataMsg = lang === "en" ? "No data for this filter" : lang === "jp" ? "このフィルターに該当するデータがありません" : "Tidak ada data untuk filter ini";
    return { ok: false, status: 400, error: curRes.error?.message || noDataMsg };
  }

  const current = curRes.data as Summary;
  const trendSummary = (trendRes.data as Summary) || null;
  const upTo = year && month ? { year, month } : undefined;
  const trend = lastN(trendSummary?.monthly_sales || [], 6, upTo);
  const costRoasTrend = lastN(trendSummary?.cost_roas || [], 6, upTo);

  const scopeLabel = dealer || city || t.scopeAllDealers;
  const periodLabel = periodOrAllLabel(lang, f.year || "", quarter || "", month || "", week);
  const buffer = await renderToBuffer(
    BodReportDocument({
      scopeLabel,
      periodLabel,
      generatedAt: fmtDate(new Date(), "Asia/Jakarta"), // server clock, shown in Jakarta time
      scope: { year: f.year || "", quarter: quarter || "", month: month || "", week: week || "", city: city || "", dealer: dealer || "" },
      current,
      previous: (prevRes.data as Summary) || null,
      trend,
      costRoasTrend,
      bva: (bvaRes.data as BaselineVsActive) || null,
      lang,
    })
  );

  // "year.month.dealer.RelineProject.Panasonic.pdf": dots are the requested separator, so each segment is stripped of characters that would
  // break a filename (or read as another dot-separated field).
  const safeSeg = (v: string) => v.replace(/[\\/:*?"<>|.]/g, "").trim();
  const filename = `${safeSeg(f.year || "AllYears")}.${safeSeg(month || "AllMonths")}.${safeSeg(dealer || city || "AllDealers")}.RelineProject.Panasonic.pdf`;
  return { ok: true, buffer, filename };
}
