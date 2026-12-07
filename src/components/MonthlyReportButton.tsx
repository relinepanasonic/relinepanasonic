"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { WEEKS_NEEDED } from "@/lib/monthlyReport";

// "Finish all report": the monthly client report of ONE store for the PREVIOUS month.
//   1. disabled until at least 4 weeks of that month have all 5 files ("Finish all report (2 of 4 weeks)")
//   2. click: builds the PDF on our server ("Generating the report...") and posts it to the ERP through our server ("Sending to Oli...")
//   3. the ERP sends it to the client's WhatsApp group; the button then reads "Sent to <group> on <date>" with a small "Send again" link
// The browser never talks to the ERP (the key stays on the server). Nothing is sent without a click. The PDF is kept after an error, so
// "Try again" does not build it twice.

type Status = { group?: string | null; status?: "not_sent" | "sent" | "failed"; sentAt?: string | null; canSend?: boolean; message?: string; error?: string };
type Phase = "idle" | "building" | "sending";
type Msg = { ok: boolean; text: string };

const JKT = "Asia/Jakarta";
const fmtWhen = (v: string | Date) => { const t = new Date(v); return Number.isNaN(t.getTime()) ? String(v) : t.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: JKT }) + " WIB"; };
const NO_GROUP = "This client has no WhatsApp group yet. Link it in the ERP (Optimizing > Clients).";

export default function MonthlyReportButton({ store, ym, weeks, erpUrl }: { store: string; ym: string; weeks: number; erpUrl?: string }) {
  const [st, setSt] = useState<Status | null>(null);
  const [stFailed, setStFailed] = useState(false);       // the status could not be read: the button still works, the ERP answers on the click
  const [phase, setPhase] = useState<Phase>("idle");
  const [msg, setMsg] = useState<Msg | null>(null);
  const pdf = useRef<Blob | null>(null);                  // the generated report, kept until it was sent
  const busy = useRef(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/wa-monthly?store=${encodeURIComponent(store)}&month=${ym}`, { cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as Status;
      if (res.ok) { setSt(j); setStFailed(false); } else setStFailed(true);
    } catch { setStFailed(true); }
  }, [store, ym]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { loadStatus(); }, [loadStatus]);

  async function finish(resend: boolean) {
    if (busy.current) return;                             // one request at a time: a double click is not a second send
    busy.current = true; setMsg(null);
    try {
      if (!pdf.current) {
        setPhase("building");
        const r = await fetch("/api/reports/monthly", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ store, month: ym }) });
        if (!r.ok) { const j = await r.json().catch(() => ({})); setMsg({ ok: false, text: j.message || `The report could not be generated (${r.status}).` }); return; }
        pdf.current = await r.blob();
      }
      setPhase("sending");
      const fd = new FormData();
      fd.set("store", store); fd.set("month", ym); if (resend) fd.set("resend", "1");
      fd.set("file", pdf.current, `Laporan-Bulanan-${store}-${ym}.pdf`);
      const res = await fetch("/api/wa-monthly", { method: "POST", body: fd });
      const a = (await res.json().catch(() => ({}))) as { ok?: boolean; sent?: boolean; group?: string; error?: string; message?: string; sentAt?: string };
      if (res.status === 200 && a.ok && a.sent !== false) { pdf.current = null; setMsg({ ok: true, text: `Sent to ${a.group || st?.group || "the client group"}` }); await loadStatus(); return; }
      if (res.status === 409 && a.error === "no_group") { setSt((s) => ({ ...s, canSend: false, group: null })); setMsg({ ok: false, text: NO_GROUP }); return; }
      if (res.status === 409 && a.error === "already_sent") { setMsg({ ok: false, text: `Already sent on ${a.sentAt ? fmtWhen(a.sentAt) : "an earlier date"}.` }); await loadStatus(); return; }
      if (res.status === 409 && a.error === "pdf_off") { setMsg({ ok: false, text: "Sending PDF is switched off in the ERP (WA Control > Founder). Ask the founder." }); return; }
      if (a.error === "send_failed") { setMsg({ ok: false, text: `WhatsApp refused it: ${a.message || "unknown reason"}. Try again.` }); return; }
      setMsg({ ok: false, text: a.message || `Could not complete (${a.error || res.status}).` });
    } catch {
      setMsg({ ok: false, text: "The request failed. Check your connection; if you were sending, check WhatsApp before pressing the button again." });
    } finally { busy.current = false; setPhase("idle"); }
  }

  const enough = weeks >= WEEKS_NEEDED;
  const noGroup = st?.canSend === false;
  const sent = st?.status === "sent";
  const working = phase !== "idle";
  const label = phase === "building" ? "Generating the report..." : phase === "sending" ? "Sending to Oli..." : enough ? "Finish all report" : `Finish all report (${weeks} of ${WEEKS_NEEDED} weeks)`;
  const link = erpUrl ? <a href={erpUrl} target="_blank" rel="noopener noreferrer" style={{ color: "#fbbf24", textDecoration: "underline", whiteSpace: "nowrap" }}>Link in ERP ↗</a> : null;

  return (
    <div style={{ display: "inline-flex", flexDirection: "column", gap: 6, alignItems: "flex-start", maxWidth: 320 }}>
      {st?.group && <div style={{ fontSize: 11.5, color: "#4ade80" }}>● {st.group}</div>}
      {sent && !working ? (
        <div style={{ fontSize: 13, color: "#4ade80", fontWeight: 700 }}>
          ✓ Sent to {st?.group || "the client group"}{st?.sentAt ? ` on ${fmtWhen(st.sentAt)}` : ""}{" "}
          {enough && !noGroup && (
            <button onClick={() => { if (window.confirm(`Send the ${ym} report of ${store} again?`)) finish(true); }}
              style={{ background: "none", border: "none", padding: 0, color: "var(--muted)", fontSize: 12, textDecoration: "underline", cursor: "pointer", fontWeight: 400 }}>Send again</button>
          )}
        </div>
      ) : (
        <button className="btn-gold" disabled={working || !enough || noGroup || st === null && !stFailed} onClick={() => finish(false)}
          style={{ padding: "6px 12px", fontSize: 12, whiteSpace: "nowrap" }} title={`Monthly report of ${store}, ${ym}`}>{label}</button>
      )}
      {enough && noGroup && !msg && <div style={{ fontSize: 12, color: "#fbbf24" }}>{NO_GROUP} {link}</div>}
      {st?.status === "failed" && !msg && !sent && <div style={{ fontSize: 12, color: "#fbbf24" }}>The last send failed. You can try again.</div>}
      {msg && <div style={{ fontSize: 12, color: msg.ok ? "#4ade80" : "#f87171" }}>{msg.ok ? "✓" : "✗"} {msg.text}{msg.text === NO_GROUP && link ? <> {link}</> : null}</div>}
      {stFailed && !st && <div style={{ fontSize: 11.5, color: "var(--muted)" }}>The ERP status could not be read; the ERP will answer when you press the button.</div>}
    </div>
  );
}
