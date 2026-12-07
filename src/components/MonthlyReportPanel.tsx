"use client";
import { useMemo } from "react";
import MonthlyReportButton from "@/components/MonthlyReportButton";
import { previousMonth, storesOfMonth, WEEKS_NEEDED, type UploadLite } from "@/lib/monthlyReport";

// Upload page: the monthly client report ("Finish all report") of the PREVIOUS month, one row per store, next to the weekly report of the Upload Log.
//   Stages: Weekly files (5 per week) -> Weekly report sent -> Month finished (previous month only) -> Finish all report -> Sent to Oli.
export default function MonthlyReportPanel({ uploads, erpUrl }: { uploads: UploadLite[]; erpUrl?: string }) {
  const target = useMemo(() => previousMonth(), []);
  const rows = useMemo(() => storesOfMonth(uploads, target), [uploads, target]);
  if (!rows.length) return null;
  return (
    <div className="panel" style={{ marginTop: 18 }}>
      <div style={{ marginBottom: 14 }}>
        <h3 style={{ margin: 0 }}>Monthly client report · {target.name} {target.year}</h3>
        <div className="hint">
          A month can be finished once it is over. A store needs at least {WEEKS_NEEDED} weeks with all 5 files (Performa, SPOS, Ads, GMV Auto, Group Ads); weeks run Monday to Sunday and belong to the month of their Monday.
          Press <b>Finish all report</b> to build the report and send it to the client&apos;s WhatsApp group (Oli). Nothing is sent without your click.
        </div>
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>Store</th><th className="num">Weeks complete</th><th>Monthly report</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.store}>
                <td style={{ fontWeight: 600 }}>{r.store}</td>
                <td className="num">{r.weeks}</td>
                <td><MonthlyReportButton store={r.store} ym={target.ym} weeks={r.weeks} erpUrl={erpUrl} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
