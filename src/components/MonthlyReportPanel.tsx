"use client";
import { useMemo } from "react";
import MonthlyReportButton from "@/components/MonthlyReportButton";
import WeeklyReportButton from "@/components/WeeklyReportButton";
import { FILE_LABELS, monthOptions, parseYm, storesOfMonth, WEEKS_NEEDED, type UploadLite } from "@/lib/monthlyReport";

// Upload page: the monthly client report ("Finish all report"). The files and the weekly report go out every week; this panel is where a FINISHED
// month is sent, once, to the client's WhatsApp group (Oli). Pick the Year and Month, then each store shows its weeks (all 5 files = ✓) and its button.
//   Stages: Weekly files (5 per week) -> Weekly report sent -> Month finished -> Finish all report -> Sent to Oli.
export const MONTHLY_PANEL_ID = "monthly-report";
const dayMon = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export default function MonthlyReportPanel({ uploads, erpUrl, ym, onYm }: { uploads: UploadLite[]; erpUrl?: string; ym: string | null; onYm: (ym: string) => void }) {
  const options = useMemo(() => monthOptions(uploads), [uploads]);
  const target = useMemo(() => options.find((o) => o.ym === ym) ?? options[0], [options, ym]);
  const rows = useMemo(() => (target ? storesOfMonth(uploads, target) : []), [uploads, target]);
  if (!target) return null;
  const years = [...new Set(options.map((o) => o.year))];
  const months = options.filter((o) => o.year === target.year);
  const ready = rows.filter((r) => r.weeks >= WEEKS_NEEDED).length;
  const maxWeeks = Math.max(5, ...rows.map((r) => r.detail.length));
  const pick = (y: number, monthIndex?: number) => { const o = options.find((x) => x.year === y && (monthIndex == null || x.monthIndex === monthIndex)) ?? options.find((x) => x.year === y); if (o) onYm(o.ym); };

  return (
    <div className="panel" id={MONTHLY_PANEL_ID} style={{ marginTop: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <div style={{ flex: "1 1 420px" }}>
          <h3 style={{ margin: 0 }}>Weekly and monthly client report</h3>
          <div className="hint">
            Send each week’s report under its week (it appears as soon as a week has files), and when the month is over send its monthly report here, once per store. A store needs at least {WEEKS_NEEDED} complete weeks
            (Performa, SPOS, Ads, GMV Auto, Group Ads; Sumber Multi - Cinere, Multi - Tangerang and One Stop - Sunter need only Performa, SPOS and Ads); weeks run Monday to Sunday and belong to the month of their Monday. Nothing is sent without your click.
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
          <label className="fld" style={{ minWidth: 110 }}><span style={{ fontSize: 12, color: "var(--muted)" }}>Year</span>
            <select value={target.year} onChange={(e) => pick(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
          <label className="fld" style={{ minWidth: 150 }}><span style={{ fontSize: 12, color: "var(--muted)" }}>Month</span>
            <select value={target.ym} onChange={(e) => onYm(e.target.value)}>{months.map((o) => <option key={o.ym} value={o.ym}>{o.name}</option>)}</select></label>
        </div>
      </div>
      <div style={{ fontSize: 13, color: "var(--text-2)", marginBottom: 10 }}>
        <b style={{ color: "#fff" }}>{target.name} {target.year}</b> · {rows.length} store{rows.length === 1 ? "" : "s"} with uploads · <b style={{ color: ready ? "#4ade80" : "#fbbf24" }}>{ready}</b> ready to send
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>Store</th>{Array.from({ length: maxWeeks }, (_, i) => <th key={i} className="num">W{i + 1}</th>)}<th className="num">Complete</th><th>Monthly report</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.store}|${target.ym}`}>
                <td style={{ fontWeight: 600 }}>{r.store}</td>
                {Array.from({ length: maxWeeks }, (_, i) => {
                  const w = r.detail[i];
                  if (!w) return <td key={i} className="num" style={{ color: "var(--muted)" }}>·</td>;
                  const tip = w.complete ? `Week of ${dayMon(w.monday)}: complete` : `Week of ${dayMon(w.monday)}: missing ${w.missing.map((k) => FILE_LABELS[k] ?? k).join(", ")}`;
                  const mark = w.complete ? "✓" : w.have.length ? `${w.need - w.missing.length}/${w.need}` : "✗";
                  return (
                    <td key={i} className="num" style={{ verticalAlign: "top", paddingTop: 10 }}>
                      <div title={tip} style={{ color: w.complete ? "#4ade80" : w.have.length ? "#fbbf24" : "#f87171", fontWeight: 700, cursor: "help", marginBottom: 6 }}>{mark}</div>
                      {w.have.length > 0 && <WeeklyReportButton mini store={r.store} week={w.monday} />}
                    </td>
                  );
                })}
                <td className="num" style={{ fontWeight: 700 }}>{r.weeks}</td>
                <td><MonthlyReportButton key={`${r.store}|${target.ym}`} store={r.store} ym={target.ym} weeks={r.weeks} erpUrl={erpUrl} /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={maxWeeks + 3} style={{ textAlign: "center", color: "var(--muted)", padding: 20 }}>No uploads in {target.name} {target.year}.</td></tr>}
          </tbody>
        </table>
      </div>
      {parseYm(target.ym) && <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 8 }}>✓ week complete · 3/5 = three of the five needed files uploaded · ✗ nothing uploaded. Hover a mark to see what is missing. &ldquo;Send weekly&rdquo; sends that week’s report to the client group (Oli).</div>}
    </div>
  );
}
