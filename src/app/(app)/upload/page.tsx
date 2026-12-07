"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import FinOpsUploadCards from "./FinOpsUploadCards";
import { isPageHidden } from "@/lib/workspace";
import { useWorkspaceId } from "@/lib/useWorkspace";
import { fmtDateTime } from "@/lib/dates";
import { MONTH_LIST, type DataSource } from "@/lib/parse";
import WeeklyReportButton from "@/components/WeeklyReportButton";
import MonthlyReportPanel, { MONTHLY_PANEL_ID } from "@/components/MonthlyReportPanel";
import { parseYm, previousMonth } from "@/lib/monthlyReport";
import { reportWeek } from "@/lib/erpWeekly";

export const dynamic = "force-dynamic";

// Store Performance — posted to /api/upload.
const SLOTS: { source: DataSource; label: string; hint: string; accept: string }[] = [
  { source: "perf", label: "Performa", hint: "sales_overview",       accept: ".xlsx,.xls,.csv" },
  { source: "spos", label: "SPOS",     hint: "parentskudetail",      accept: ".xlsx,.xls,.csv" },
];

// Ads Performance — 3 slots, 1 shared Upload button. "ads" still posts to
// /api/upload (flat, whole-account totals); the other two post to
// /api/ads-group/upload (the "Data Grup Iklan / Shop GMV Max" matrix export).
type AdSlotKey = "ads" | "gmvmax" | "group";
const AD_SLOTS: { key: AdSlotKey; label: string; hint: string; accept: string; adsLevel?: string }[] = [
  { key: "ads",    label: "Ads Performa",       hint: "Data Keseluruhan Iklan", accept: ".xlsx,.xls,.csv" },
  { key: "gmvmax", label: "GMV Auto Performa",  hint: "Inkubasi / Shop GMV Max", accept: ".xlsx,.xls,.csv", adsLevel: "incubation" },
  { key: "group",  label: "Group Ads Performa", hint: "Data Grup Iklan",         accept: ".xlsx,.xls,.csv" },
];

// The pre-project baseline snapshot — a month value, but not a real month:
// no week number, no date range (see pickBulan).
const BASELINE = "Month Awal";
const MONTHS = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember", BASELINE];
const WEEKS  = ["Week 1","Week 2","Week 3","Week 4","Week 5"];
const THIS_YEAR = new Date().getFullYear();
const YEARS  = Array.from({ length: 6 }, (_, i) => THIS_YEAR - 2 + i); // 4 past + current + 1 future

// One badge per (source, ad-sub-kind) — the "ads" DataSource fans out into 3
// sub-kinds distinguished by meta.kind/meta.ads_level (see subKey below).
const BADGES: { key: string; label: string; color: string }[] = [
  { key: "perf",   label: "Performa",   color: "#22c55e" },
  { key: "spos",   label: "SPOS",       color: "#3b82f6" },
  { key: "ads",    label: "Ads",        color: "#f59e0b" },
  { key: "gmvmax", label: "GMV Auto",   color: "#a855f7" },
  { key: "group",  label: "Group Ads",  color: "#ec4899" },
  { key: "finance", label: "Earning",   color: "#14b8a6" },
  { key: "orders",  label: "Demographic", color: "#06b6d4" },
  { key: "orders_ship", label: "Demographic · Shipping", color: "#0ea5e9" },
  { key: "retur_cancel", label: "Order Cancel", color: "#f87171" },
  { key: "retur_failed", label: "Failed Delivery", color: "#fb923c" },
  { key: "retur_return", label: "Return Refund", color: "#fbbf24" },
];
function subKey(u: UploadRow): string {
  if ((u.source as string) === "retur") return "retur_" + (u.meta?.kind || "return");
  if (u.source !== "ads") return u.source;
  if (u.meta?.kind === "ads_group") return u.meta?.ads_level === "incubation" ? "gmvmax" : "group";
  return "ads";
}


function toISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return toISO(d);
}
function todayISO(): string { return toISO(new Date()); }

type CityRow = { value: string; pic: string | null };
type UploadRow = {
  id: string; source: DataSource; filename: string | null; row_count: number; created_at: string;
  meta: { admin?: string; city?: string; pic_client?: string; store_name?: string; bulan?: string; week?: string; year?: number; kind?: string; ads_level?: string; tanggal?: string } | null;
};
type DealerRow = {
  store_name: string; city: string; sales: number; traffic: number; in_cart: number; ad_cost: number;
  roas: number | null; trend: { year: number | null; month: string; sales: number }[];
};
// What an upload ACTUALLY contains, derived from its data rows by the
// upload_coverage() RPC — the only reliable source for bulk re-imports,
// whose meta carries no month/city/dealer at all.
type Coverage = { months: string[]; cities: string[]; stores: string[]; weeks: string[]; years: string[]; rows: number };
// One row per (city, dealer, year, month, week) — the source files
// that make up a single upload batch collapsed into one line. Bulk
// re-imports instead get one row per file, described by `cov`.
type Batch = {
  key: string; city: string; dealer: string; year: number | null; month: string; week: string;
  admin: string; latest: string;
  bySource: Partial<Record<string, UploadRow>>;
  cov?: Coverage;
};

export default function UploadPage() {
  const workspaceId = useWorkspaceId();
  const [supabase] = useState(() => createClient());
  const [clientId, setClientId] = useState("");
  // Light Solution / Alpha Project: who works with whom (Connector) replaces City and PIC, so the upload asks for the Dealer only
  const dealerOnly = !isPageHidden(workspaceId, "/payout");

  // form state
  const [form, setForm] = useState({
    admin: "", city: "", pic_panasonic: "", dealer: "",
    year: THIS_YEAR, bulan: "", week: "",
    tanggal_mulai: "", tanggal_berakhir: "",
  });
  const tanggal_input = todayISO();

  // dropdown data
  const [admins,  setAdmins]  = useState<string[]>([]);
  const [cities,  setCities]  = useState<CityRow[]>([]);
  const [dealers, setDealers] = useState<string[]>([]);
  const [files,   setFiles]   = useState<Record<string, File | null>>({});
  const [busy,    setBusy]    = useState(false);
  const [log,     setLog]     = useState<string[]>([]);
  const [justUploaded, setJustUploaded] = useState<{ store: string; week: string | null } | null>(null);   // the dealer + week of the upload that just finished: offers the WhatsApp report
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [coverage, setCoverage] = useState<Record<string, Coverage>>({});
  const [dealerRows, setDealerRows] = useState<DealerRow[]>([]);
  const [flt,     setFlt]     = useState({ year: "", month: "", week: "", city: "", dealer: "", source: "" }); // city/source kept for reset compat

  // load uploads + what each one actually contains
  const loadUploads = useCallback(async (cid: string) => {
    if (!cid) return;
    const [{ data }, { data: cov }] = await Promise.all([
      supabase.from("uploads")
        .select("id,source,filename,row_count,created_at,meta")
        .eq("client_id", cid)
        .order("created_at", { ascending: false }),
      supabase.rpc("upload_coverage"),
    ]);
    setUploads((data as UploadRow[]) || []);
    setCoverage((cov as Record<string, Coverage>) || {});
  }, [supabase]);

  // the WhatsApp group the ERP has linked per store (read-only; refreshed when you come back from linking it in the ERP)
  const [monthlyYm, setMonthlyYm] = useState<string | null>(null);   // the month of the Monthly client report panel (null = the previous month)
  const [waGroups, setWaGroups] = useState<{ available: boolean; groups: Record<string, { group: string | null; client: string | null; erpUrl: string | null }>; erpUrl: string }>({ available: false, groups: {}, erpUrl: "" });
  useEffect(() => {
    let alive = true;
    const load = () => fetch("/api/wa-groups").then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive && j && typeof j === "object" && "available" in j) setWaGroups(j); }).catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => { alive = false; window.removeEventListener("focus", load); };
  }, []);

  // initial load
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // get client id
      const { data: cs } = await supabase.from("clients").select("id").order("created_at").limit(1);
      const cid = (cs as { id: string }[])?.[0]?.id || "";
      setClientId(cid);

      // get admin list from profiles
      const { data: profiles } = await supabase.from("profiles")
        .select("display_name,email").eq("client_id", cid);
      const names = (profiles as { display_name: string | null; email: string | null }[] || [])
        .map((p) => p.display_name || p.email?.split("@")[0] || "")
        .filter(Boolean);
      // also add superadmin (client_id = null)
      const { data: sa } = await supabase.from("profiles")
        .select("display_name,email").is("client_id", null);
      const saNames = (sa as { display_name: string | null; email: string | null }[] || [])
        .map((p) => p.display_name || p.email?.split("@")[0] || "")
        .filter(Boolean);
      const allAdmins = Array.from(new Set([...names, ...saNames])).sort();
      setAdmins(allAdmins);

      // auto-select current user as default admin
      const { data: me } = await supabase.from("profiles").select("display_name,email").eq("id", user.id).single();
      const myName = (me as { display_name: string | null; email: string | null } | null)?.display_name
        || user.email?.split("@")[0] || "";
      setForm((f) => ({ ...f, admin: myName }));

      // get cities
      const { data: cityRows } = await supabase.from("master_data")
        .select("value,pic").eq("kind", "city").eq("client_id", cid).order("value");
      setCities((cityRows as CityRow[]) || []);
      if (dealerOnly) {
        const { data: all } = await supabase.from("master_data").select("value").eq("kind", "store").eq("client_id", cid).order("value");
        setDealers(((all as { value: string }[]) || []).map((d) => d.value));
      }

      loadUploads(cid);

      // dealer -> city lookup for the Upload Log (same source as the Dashboard)
      const { data: snap } = await supabase.rpc("get_dashboard_snapshot");
      setDealerRows(((snap as { dealers?: DealerRow[] } | null)?.dealers) || []);

    })();
  }, [supabase, loadUploads, dealerOnly]);

  // when city changes: auto-fill PIC + reload dealers
  async function pickCity(city: string) {
    const pic = cities.find((c) => c.value === city)?.pic || "";
    setForm((f) => ({ ...f, city, pic_panasonic: pic, dealer: "" }));
    if (!city || !clientId) { setDealers([]); return; }
    const { data } = await supabase.from("master_data")
      .select("value").eq("kind", "store").eq("client_id", clientId).eq("city", city).order("value");
    setDealers(((data as { value: string }[]) || []).map((d) => d.value));
  }

  // tanggal mulai → auto berakhir +6D
  function pickStart(v: string) {
    if (!v) { setForm((f) => ({ ...f, tanggal_mulai: "", tanggal_berakhir: "" })); return; }
    setForm((f) => ({ ...f, tanggal_mulai: v, tanggal_berakhir: addDays(v, 6) }));
  }

  // "Month Awal" is the pre-project baseline snapshot, not a real week: it
  // has no week number and no date range. Selecting it locks Week to
  // "Month Awal" and clears both dates (sales_rows.tanggal is a DATE column,
  // so the label is display-only — the stored value stays null).
  function pickBulan(v: string) {
    setForm((f) => v === BASELINE
      ? { ...f, bulan: v, week: BASELINE, tanggal_mulai: "", tanggal_berakhir: "" }
      : { ...f, bulan: v, week: f.week === BASELINE ? "" : f.week });
  }

  async function submit() {
    setBusy(true); setLog([]); setJustUploaded(null);
    let uploaded = 0;
    if (!clientId) { setLog(["Workspace not ready."]); setBusy(false); return; }
    const chosenSlots   = SLOTS.filter((s) => files[s.source]);
    const chosenAdSlots = AD_SLOTS.filter((s) => files[s.key]);
    if (!chosenSlots.length && !chosenAdSlots.length) { setLog(["Pick at least one file."]); setBusy(false); return; }
    const manualBase = {
      admin:        form.admin,
      city:         form.city,
      pic_client:   form.pic_panasonic,
      store_name:   form.dealer,
      year:         form.year,
      bulan:        form.bulan,
      week:         form.week,
      tanggal:      form.tanggal_mulai,
      tanggal_berakhir: form.tanggal_berakhir,
      tanggal_input,
    };
    for (const slot of chosenSlots) {
      const fd = new FormData();
      fd.append("file", files[slot.source]!);
      fd.append("source", slot.source);
      fd.append("manual", JSON.stringify(manualBase));
      fd.append("client_id", clientId);
      try {
        const res = await fetch("/api/upload", { method: "POST", body: fd });
        const j = await res.json();
        if (res.ok) uploaded++;
        setLog((l) => [...l, res.ok ? `✓ ${slot.label}: ${j.rows} rows` : `✗ ${slot.label}: ${j.error}`]);
      } catch (e) {
        setLog((l) => [...l, `✗ ${slot.label}: ${String(e)}`]);
      }
    }
    for (const slot of chosenAdSlots) {
      const fd = new FormData();
      fd.append("file", files[slot.key]!);
      if (slot.key === "ads") {
        // flat "Data Keseluruhan Iklan" export — same endpoint as SLOTS.
        fd.append("source", "ads");
        fd.append("manual", JSON.stringify(manualBase));
        fd.append("client_id", clientId);
        try {
          const res = await fetch("/api/upload", { method: "POST", body: fd });
          const j = await res.json();
          if (res.ok) uploaded++;
        setLog((l) => [...l, res.ok ? `✓ ${slot.label}: ${j.rows} rows` : `✗ ${slot.label}: ${j.error}`]);
        } catch (e) {
          setLog((l) => [...l, `✗ ${slot.label}: ${String(e)}`]);
        }
      } else {
        // GMV Auto / Group Ads — the "Data Grup Iklan" matrix export.
        fd.append("manual", JSON.stringify({ ...manualBase, ads_level: slot.adsLevel }));
        fd.append("client_id", clientId);
        try {
          const res = await fetch("/api/ads-group/upload", { method: "POST", body: fd });
          const j = await res.json();
          if (res.ok) uploaded++;
        setLog((l) => [...l, res.ok ? `✓ ${slot.label}: ${j.rows} rows` : `✗ ${slot.label}: ${j.error}`]);
        } catch (e) {
          setLog((l) => [...l, `✗ ${slot.label}: ${String(e)}`]);
        }
      }
    }
    setBusy(false);
    if (uploaded > 0) fetch("/api/wa-weekly", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "warm" }) }).catch(() => {});   // rebuild the weekly numbers now, so the WhatsApp report is ready when the admin presses the button
    if (uploaded > 0 && form.dealer && form.bulan !== BASELINE) setJustUploaded({ store: form.dealer, week: reportWeek({ tanggal: form.tanggal_mulai, year: form.year, month: form.bulan, week: form.week }) });
    loadUploads(clientId);
  }

  // Deletes every source (Performa/Ads/SPOS) that makes up one batch row.
  async function delBatch(batch: Batch) {
    const ids = Object.values(batch.bySource).map((u) => u!.id);
    if (!ids.length) return;
    // A bulk re-import row is one file covering a whole quarter x region —
    // deleting it wipes many dealers/months at once, so spell that out
    // instead of showing the batch's placeholder "—" fields.
    const label = batch.cov
      ? `${Object.values(batch.bySource)[0]?.filename ?? "bulk import"}\n\n` +
        `Covers ${batch.cov.stores.length} dealer(s), months: ${batch.cov.months.join(", ") || "—"}\n` +
        `${batch.cov.rows.toLocaleString("id-ID")} data row(s) will be removed.`
      : [batch.dealer, batch.month, batch.week].filter(Boolean).join(" · ");
    if (!confirm(`Delete all data for "${label}"? This removes ${ids.length} file(s) and cannot be undone.`)) return;
    const { error } = await supabase.from("uploads").delete().in("id", ids);
    if (error) { alert(error.message); return; }
    loadUploads(clientId);
  }

  // ---------- group uploads into log rows ----------
  // Two kinds of upload live in this table and they need different
  // treatment (this is why the Month filter used to match nothing for
  // baseline data — see Supabase Migration/33-upload-coverage.sql):
  //   * App-form uploads carry meta.bulan/city/store_name, so one upload
  //     == one (city, dealer, year, month, week) batch — grouped as before.
  //   * Bulk re-imports carry only {year, region, quarter}; a single file
  //     spans a whole quarter x region (many dealers, many months,
  //     including "Month Awal"). Those get one row each, described by
  //     their REAL coverage from upload_coverage().
  const batches: Batch[] = (() => {
    const map = new Map<string, Batch>();
    for (const u of uploads) {
      const cov = coverage[u.id];
      if (!u.meta?.bulan && cov) {
        map.set(u.id, {
          key: u.id, city: cov.cities.join(", ") || "—", dealer: "—",
          year: cov.years.length === 1 ? Number(cov.years[0]) : (u.meta?.year ?? null),
          month: "—", week: "—",
          admin: u.meta?.admin || "Bulk import", latest: u.created_at,
          bySource: { [subKey(u)]: u }, cov,
        });
        continue;
      }
      const city = u.meta?.city || "—";
      const dealer = u.meta?.store_name || "—";
      const year = u.meta?.year ?? null;
      const month = u.meta?.bulan || "—";
      const week = u.meta?.week || "—";
      const key = `${city}|${dealer}|${year}|${month}|${week}`;
      if (!map.has(key)) {
        map.set(key, { key, city, dealer, year, month, week, admin: u.meta?.admin || "—", latest: u.created_at, bySource: {} });
      }
      const b = map.get(key)!;
      b.bySource[subKey(u)] = u;
      if (u.created_at > b.latest) b.latest = u.created_at;
      if (!b.admin || b.admin === "—") b.admin = u.meta?.admin || b.admin;
    }
    return [...map.values()].sort((a, b) => b.latest.localeCompare(a.latest));
  })();

  // ---------- upload log filter options ----------
  // Options come from BOTH meta (app uploads) and real coverage (bulk
  // imports), so e.g. "Month Awal" appears because data actually has it.
  const covs = Object.values(coverage);
  const opts = (fromMeta: (u: UploadRow) => string | number | undefined | null, fromCov: (c: Coverage) => string[]) =>
    Array.from(new Set([
      ...uploads.map(fromMeta).filter((v) => v != null && v !== "").map(String),
      ...covs.flatMap(fromCov),
    ])).sort();
  const fYears   = opts((u) => u.meta?.year, (c) => c.years).sort((a, b) => b.localeCompare(a));
  // Calendar order (Januari..Desember), "Month Awal" (baseline) last —
  // not alphabetical, which would put "Desember" before "Januari".
  const fMonths  = opts((u) => u.meta?.bulan, (c) => c.months).sort((a, b) => {
    const ia = MONTH_LIST.indexOf(a), ib = MONTH_LIST.indexOf(b);
    return (ia === -1 ? MONTH_LIST.length : ia) - (ib === -1 ? MONTH_LIST.length : ib);
  });
  const fWeeks   = opts((u) => u.meta?.week, (c) => c.weeks);
  const fCities  = opts((u) => u.meta?.city, (c) => c.cities);
  const fDealers = opts((u) => u.meta?.store_name, (c) => c.stores);

  // Picking a City narrows the Dealer list. Dealer->city comes from the
  // dashboard snapshot first (authoritative), then upload meta, then a
  // bulk import's coverage — but only when that import covers exactly one
  // city, otherwise its store list says nothing about which city each
  // store is in.
  const cityOfDealer = (() => {
    const m = new Map<string, string>();
    for (const d of dealerRows) if (d.store_name && d.city) m.set(d.store_name, d.city);
    for (const u of uploads) if (u.meta?.store_name && u.meta?.city) m.set(u.meta.store_name, u.meta.city);
    for (const c of covs) if (c.cities.length === 1) for (const st of c.stores) if (!m.has(st)) m.set(st, c.cities[0]);
    return m;
  })();
  const dealerOpts = flt.city ? fDealers.filter((d) => cityOfDealer.get(d) === flt.city) : fDealers;

  // A bulk-import row matches a filter if its coverage CONTAINS the value;
  // an app-form row matches on exact equality as before.
  const hit = (b: Batch, val: string, exact: string | null, covKey: keyof Coverage) =>
    !val || (b.cov ? (b.cov[covKey] as string[]).includes(val) : exact === val);

  const shownBatches = batches.filter((b) =>
    hit(b, flt.year,   b.year == null ? null : String(b.year), "years") &&
    hit(b, flt.month,  b.month,  "months") &&
    hit(b, flt.week,   b.week,   "weeks") &&
    hit(b, flt.city,   b.city,   "cities") &&
    hit(b, flt.dealer, b.dealer, "stores")
  );

  const isBaseline = form.bulan === BASELINE;
  // YYYY-MM of a log row, only when that month is over (the Monthly client report can be opened for it)
  const monthOfBatch = (year: number | null, bulan: string) => {
    const i = MONTH_LIST.indexOf(bulan); if (year == null || i < 0 || i > 11) return null;
    const t = parseYm(`${year}-${String(i + 1).padStart(2, "0")}`); const p = previousMonth();
    return t && t.year * 12 + t.monthIndex <= p.year * 12 + p.monthIndex ? t.ym : null;
  };

  function fmtWhen(iso: string): string {
    return fmtDateTime(iso);
  }

  return (
    <>
      {/* ───── Upload form ───── */}
      <div className="panel">
        <h3 style={{ margin: "0 0 4px" }}>Upload Shopee Data</h3>
        <div className="hint" style={{ marginBottom: 18 }}>
          Pick the week&apos;s details once, attach one or more exports (Performa / SPOS / Ads Performa / GMV Auto Performa / Group Ads Performa), then Upload. Brand &amp; Tipe Produk are auto-detected from the product/campaign name.
        </div>

        {/* Row 1: Admin | City | PIC Panasonic   (Light Solution / Alpha Project: Admin | Dealer) */}
        <div style={{ display: "grid", gridTemplateColumns: dealerOnly ? "repeat(2,1fr)" : "repeat(3,1fr)", gap: 14, marginBottom: 14 }}>
          <Field label="Admin">
            <select value={form.admin} onChange={(e) => setForm((f) => ({ ...f, admin: e.target.value }))}>
              <option value="">Select admin</option>
              {admins.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
          {dealerOnly ? (
            <Field label="Dealer">
              <select value={form.dealer} onChange={(e) => setForm((f) => ({ ...f, dealer: e.target.value }))}>
                <option value="">{dealers.length ? "Select dealer" : "No dealer yet: add it in Connector"}</option>
                {dealers.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </Field>
          ) : (
            <>
              <Field label="City">
                <select value={form.city} onChange={(e) => pickCity(e.target.value)}>
                  <option value="">Select city</option>
                  {cities.map((c) => <option key={c.value} value={c.value}>{c.value}</option>)}
                </select>
              </Field>
              <Field label="PIC Panasonic">
                <select value={form.pic_panasonic} onChange={(e) => setForm((f) => ({ ...f, pic_panasonic: e.target.value }))}>
                  <option value="">{form.city ? (form.pic_panasonic || "Select PIC") : "Select PIC"}</option>
                  {form.pic_panasonic && <option value={form.pic_panasonic}>{form.pic_panasonic}</option>}
                </select>
              </Field>
            </>
          )}
        </div>

        {/* Row 2: Dealer | Year | Bulan   (Light Solution / Alpha Project: Year | Bulan) */}
        <div style={{ display: "grid", gridTemplateColumns: dealerOnly ? "repeat(2,1fr)" : "repeat(3,1fr)", gap: 14, marginBottom: 14 }}>
          {!dealerOnly && (
            <Field label="Dealer">
              <select value={form.dealer} onChange={(e) => setForm((f) => ({ ...f, dealer: e.target.value }))} disabled={!form.city}>
                <option value="">{form.city ? "Select dealer" : "Select city first"}</option>
                {dealers.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </Field>
          )}
          <Field label="Year">
            <select value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: Number(e.target.value) }))}>
              {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
          <Field label="Bulan">
            <select value={form.bulan} onChange={(e) => pickBulan(e.target.value)}>
              <option value="">Month</option>
              {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
        </div>

        {/* Row 3: Week | Tanggal Mulai | Tanggal Berakhir AUTO +6D
            — all three are auto-filled and locked for the "Month Awal"
            baseline, which has no week and no date range. */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 14, marginBottom: 14 }}>
          <Field label="Week">
            {isBaseline
              ? <input type="text" value={BASELINE} readOnly disabled style={lockedInp} />
              : (
                <select value={form.week} onChange={(e) => setForm((f) => ({ ...f, week: e.target.value }))}>
                  <option value="">Week</option>
                  {WEEKS.map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
              )}
          </Field>
          <Field label="Tanggal Mulai">
            {isBaseline
              ? <input type="text" value={BASELINE} readOnly disabled style={lockedInp} />
              : <input type="date" value={form.tanggal_mulai} onChange={(e) => pickStart(e.target.value)} />}
          </Field>
          <Field label={isBaseline ? "Tanggal Berakhir" : "Tanggal Berakhir (AUTO +6D)"}>
            {isBaseline
              ? <input type="text" value={BASELINE} readOnly disabled style={lockedInp} />
              : <input type="date" value={form.tanggal_berakhir} readOnly disabled style={lockedInp} />}
          </Field>
        </div>

        {/* Row 4: Tanggal Input (NOW) */}
        <div style={{ marginBottom: 20 }}>
          <Field label="Tanggal Input (NOW)">
            <input type="text" value={tanggal_input} readOnly disabled style={{ opacity: .7, cursor: "not-allowed", width: "33.3%", boxSizing: "border-box" }} />
          </Field>
        </div>

        {/* Store Performance */}
        <div style={{ marginBottom: 10, fontSize: 13, fontWeight: 700, color: "#cdd9f0" }}>Store Performance</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 14, padding: 16, border: "1px dashed rgba(201,162,39,.35)", borderRadius: 14, background: "rgba(15,32,64,.4)", marginBottom: 20 }}>
          {SLOTS.map((s) => (
            <div key={s.source}>
              <label style={{ fontSize: 12, color: "#cdd9f0", fontWeight: 600 }}>
                {s.label} <span style={{ color: "var(--muted)", fontWeight: 400, fontSize: 11 }}>({s.hint})</span>
              </label>
              <input type="file" accept={s.accept} className="file-gold" style={{ fontSize: 12, display: "block", marginTop: 6, width: "100%" }}
                onChange={(e) => setFiles((f) => ({ ...f, [s.source]: e.target.files?.[0] ?? null }))} />
              {files[s.source] && <p style={{ marginTop: 6, fontSize: 11, color: "var(--gold)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>✓ {files[s.source]!.name}</p>}
            </div>
          ))}
        </div>

        {/* Ads Performance — 3 parts */}
        <div style={{ marginBottom: 10, fontSize: 13, fontWeight: 700, color: "#cdd9f0" }}>Ads Performance</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 14, padding: 16, border: "1px dashed rgba(201,162,39,.35)", borderRadius: 14, background: "rgba(15,32,64,.4)", marginBottom: 20 }}>
          {AD_SLOTS.map((s) => (
            <div key={s.key}>
              <label style={{ fontSize: 12, color: "#cdd9f0", fontWeight: 600 }}>
                {s.label} <span style={{ color: "var(--muted)", fontWeight: 400, fontSize: 11 }}>({s.hint})</span>
              </label>
              <input type="file" accept={s.accept} className="file-gold" style={{ fontSize: 12, display: "block", marginTop: 6, width: "100%" }}
                onChange={(e) => setFiles((f) => ({ ...f, [s.key]: e.target.files?.[0] ?? null }))} />
              {files[s.key] && <p style={{ marginTop: 6, fontSize: 11, color: "var(--gold)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>✓ {files[s.key]!.name}</p>}
            </div>
          ))}
        </div>

        <div style={{ display: "flex", gap: 14, alignItems: "center", justifyContent: "center" }}>
          <button className="btn-gold" disabled={busy} onClick={submit} style={{ padding: "11px 60px", fontSize: 15 }}>
            {busy ? "Uploading…" : "Upload"}
          </button>
        </div>

        {log.length > 0 && (
          <div style={{ background: "rgba(7,13,26,.8)", border: "1px solid var(--line)", borderRadius: 12, padding: 16, fontFamily: "monospace", fontSize: 12, marginTop: 16 }}>
            {log.map((l, i) => <div key={i} style={{ color: l.startsWith("✓") ? "var(--gold)" : "#f87171", marginBottom: 4 }}>{l}</div>)}
          </div>
        )}
        {justUploaded && !busy && (
          <div style={{ marginTop: 14, display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
            <WeeklyReportButton store={justUploaded.store} week={justUploaded.week} />
            <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{justUploaded.store}{justUploaded.week ? ` · week of ${justUploaded.week}` : ""}</span>
          </div>
        )}
      </div>

      {/* ───── Earning + Demographic: own cards ───── */}
      {!isPageHidden(workspaceId, "/finance") && (
        <FinOpsUploadCards supabase={supabase} clientId={clientId} cities={cities} dealerOnly={dealerOnly} onDone={() => loadUploads(clientId)} />
      )}

      {/* ───── Monthly client report (Finish all report), previous month only ───── */}
      {clientId && <MonthlyReportPanel uploads={uploads} erpUrl={waGroups.erpUrl} ym={monthlyYm} onYm={setMonthlyYm} />}

      {/* ───── Upload Log ───── */}
      <div className="panel" style={{ marginTop: 18 }}>
        <div style={{ marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>Upload Log</h3>
          <div className="hint">Every upload is recorded. Delete an entry to remove its table &amp; data (use this if a file uploaded wrong).</div>
        </div>

        {/* Filter bar — Year / Month / Week / City / Dealer, kept on one row */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr) auto auto", gap: 10, marginBottom: 14, alignItems: "end" }}>
          <Field label="Year"><select value={flt.year}   onChange={(e) => setFlt((f) => ({ ...f, year: e.target.value }))}><option value="">All Years</option>{fYears.map((y) => <option key={y} value={y}>{y}</option>)}</select></Field>
          <Field label="Month"><select value={flt.month}  onChange={(e) => setFlt((f) => ({ ...f, month: e.target.value }))}><option value="">All Months</option>{fMonths.map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
          <Field label="Week"><select value={flt.week}   onChange={(e) => setFlt((f) => ({ ...f, week: e.target.value }))}><option value="">All Weeks</option>{fWeeks.map((w) => <option key={w} value={w}>{w}</option>)}</select></Field>
          <Field label="City"><select value={flt.city}   onChange={(e) => setFlt((f) => ({ ...f, city: e.target.value, dealer: "" }))}><option value="">All Cities</option>{fCities.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
          <Field label="Dealer"><select value={flt.dealer} onChange={(e) => setFlt((f) => ({ ...f, dealer: e.target.value }))}><option value="">All Dealers</option>{dealerOpts.map((d) => <option key={d} value={d}>{d}</option>)}</select></Field>
          <button className="btn-ghost" onClick={() => setFlt({ year: "", month: "", week: "", city: "", dealer: "", source: "" })} style={{ height: 38, alignSelf: "end" }}>Reset</button>
          <span style={{ alignSelf: "end", fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", paddingBottom: 8 }}>{shownBatches.length} rows</span>
        </div>

        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Time Upload</th><th>Month</th><th>Week</th><th>Admin</th><th>File</th>
                <th>Tipe</th><th>City</th><th>Dealer</th><th>Client group</th><th></th>
              </tr>
            </thead>
            <tbody>
              {shownBatches.map((b) => (
                <tr key={b.key}>
                  <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>{fmtWhen(b.latest)}</td>
                  <td><MonthCell b={b} /></td>
                  <td>{b.cov ? <Multi items={b.cov.weeks} /> : b.week}</td>
                  <td>{b.admin}</td>
                  <td style={{ fontSize: 11, color: "var(--muted)", maxWidth: 200 }}>
                    {BADGES.map((s) => {
                      const u = b.bySource[s.key];
                      if (!u) return null;
                      return (
                        <div key={s.key} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={u.filename || ""}>
                          {u.filename || "—"}
                        </div>
                      );
                    })}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                      {BADGES.map((s) => {
                        if (!b.bySource[s.key]) return null; // only what was uploaded: no grey placeholders
                        const color = s.color;
                        return (
                          <span key={s.key} style={{
                            fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999,
                            background: color + "22", color,
                            border: `1px solid ${color + "44"}`,
                          }}>
                            {s.label}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td>{b.city}</td>
                  <td style={{ fontWeight: 600 }}>
                    {b.cov
                      ? (b.cov.rows === 0
                          ? <span style={{ fontWeight: 400, fontSize: 11, color: "#f87171" }} title="Audit row with no surviving data — leftover from a re-import">⚠ empty (0 rows)</span>
                          : <Multi items={b.cov.stores} />)
                      : b.dealer}
                  </td>
                  <td>
                    {!b.cov && b.dealer !== "—" && b.month !== BASELINE && b.month !== "—" && waGroups.available && (() => {
                      const g = waGroups.groups[b.dealer];
                      return g?.group
                        ? <div style={{ fontSize: 11.5, color: "#4ade80", marginBottom: 5, maxWidth: 190 }} title={g.client ? `Client: ${g.client}` : undefined}>● {g.group}</div>
                        : <div style={{ fontSize: 11.5, color: "#fbbf24", marginBottom: 5, maxWidth: 190 }}>No WhatsApp group linked{" "}
                            <a href={g?.erpUrl || waGroups.erpUrl || "#"} target="_blank" rel="noopener noreferrer" style={{ color: "#fbbf24", textDecoration: "underline", whiteSpace: "nowrap" }}>Link in ERP ↗</a></div>;
                    })()}
                    {!b.cov && b.dealer !== "—" && b.month !== BASELINE && b.month !== "—" && (
                      <WeeklyReportButton compact store={b.dealer} week={reportWeek({ tanggal: Object.values(b.bySource).map((u) => u?.meta?.tanggal).find(Boolean), year: b.year, month: b.month, week: b.week })} />
                    )}
                    {!b.cov && b.dealer !== "—" && b.month !== BASELINE && b.month !== "—" && (() => {
                      const ym = monthOfBatch(b.year, b.month);
                      return ym ? <div><a href={"#" + MONTHLY_PANEL_ID} onClick={() => setMonthlyYm(ym)} style={{ display: "inline-block", marginTop: 6, fontSize: 11.5, color: "var(--gold)", textDecoration: "underline" }}>Monthly report →</a></div> : null;
                    })()}
                  </td>
                  <td><button onClick={() => delBatch(b)} style={delBtnStyle}>Delete</button></td>
                </tr>
              ))}
              {shownBatches.length === 0 && (
                <tr><td colSpan={10} style={{ color: "var(--muted)", textAlign: "center", padding: 20 }}>
                  {uploads.length ? "No uploads match these filters" : "No uploads yet"}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

const delBtnStyle: React.CSSProperties = { background: "rgba(255,80,80,.12)", border: "1px solid rgba(255,90,90,.3)", color: "#ff9a9a", borderRadius: 7, padding: "4px 10px", cursor: "pointer", fontSize: 12 };
const lockedInp: React.CSSProperties = { opacity: .7, cursor: "not-allowed" };

const awalPill: React.CSSProperties = {
  fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999,
  background: "rgba(201,162,39,.18)", color: "var(--gold)", border: "1px solid rgba(201,162,39,.4)",
};

// A bulk import spans many months/weeks/dealers — show the first couple and
// a "+N" rather than a wall of text; full list on hover.
function Multi({ items }: { items: string[] }) {
  if (!items.length) return <span style={{ color: "var(--muted)" }}>—</span>;
  const head = items.slice(0, 2).join(", ");
  return (
    <span title={items.join(", ")} style={{ fontSize: 12 }}>
      {head}{items.length > 2 && <span style={{ color: "var(--muted)" }}> +{items.length - 2}</span>}
    </span>
  );
}

// Baseline ("Month Awal") is called out with a pill wherever it appears —
// including inside a bulk import that also covers ordinary months.
function MonthCell({ b }: { b: Batch }) {
  if (!b.cov) {
    return b.month === "Month Awal" ? <span style={awalPill}>🏁 {b.month}</span> : <>{b.month}</>;
  }
  const awal = b.cov.months.filter((m) => /awal/i.test(m));
  const rest = b.cov.months.filter((m) => !/awal/i.test(m));
  return (
    <span title={b.cov.months.join(", ")} style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
      {awal.length > 0 && <span style={awalPill}>🏁 Month Awal</span>}
      {rest.length > 0 && <Multi items={rest} />}
      {b.cov.months.length === 0 && <span style={{ color: "var(--muted)" }}>—</span>}
    </span>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="fld" style={{ minWidth: 0 }}>
      <label>{label}</label>
      {children}
    </div>
  );
}
