import { reportWeek } from "@/lib/erpWeekly";

// "Finish all report" (the monthly client report): which month is offered and when a store is ready for it.
//   - Weeks run Monday to Sunday and belong to the month of their MONDAY.
//   - A week is complete when all 5 files are there: Performa, SPOS, Ads, GMV Auto, Group Ads. Some stores need only Performa, SPOS and Ads (below).
//   - Only the PREVIOUS month is ever offered (never the current one); it needs at least 4 complete weeks, also in a month with 5 weeks.

export const WEEKS_NEEDED = 4;
export const FILE_KEYS = ["perf", "spos", "ads", "gmvmax", "group"] as const;
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

// Stores whose weeks are complete with 3 files: only these exports can be obtained for them (store names exactly as uploaded)
const THREE_FILE_STORES = ["Sumber Multi - Cinere", "Multi - Tangerang", "One Stop - Sunter"];
export function requiredFiles(store: string): readonly string[] {
  return THREE_FILE_STORES.includes(store) ? ["perf", "spos", "ads"] : FILE_KEYS;
}

export type UploadLite = {
  source: string;
  meta: { store_name?: string; bulan?: string; week?: string; year?: number; kind?: string; ads_level?: string; tanggal?: string } | null;
};

// one of the 5 file kinds (the "ads" source fans out into Ads / GMV Auto / Group Ads), or the source itself for the other uploads
export function fileKey(u: UploadLite): string {
  if (u.source === "retur") return "retur_" + (u.meta?.kind || "return");
  if (u.source !== "ads") return u.source;
  if (u.meta?.kind === "ads_group") return u.meta?.ads_level === "incubation" ? "gmvmax" : "group";
  return "ads";
}

export type TargetMonth = { year: number; monthIndex: number; name: string; ym: string };

// the month before the one that today (Jakarta time) is in
export function previousMonth(now: Date = new Date()): TargetMonth {
  const j = new Date(now.getTime() + 7 * 3600_000);
  let y = j.getUTCFullYear(), m = j.getUTCMonth() - 1;
  if (m < 0) { m = 11; y -= 1; }
  return { year: y, monthIndex: m, name: MONTHS[m], ym: `${y}-${String(m + 1).padStart(2, "0")}` };
}

// "2026-11" -> the month, or null when it is not a real month
export function parseYm(ym: unknown): TargetMonth | null {
  const m = /^(\d{4})-(\d{2})$/.exec(typeof ym === "string" ? ym : "");
  if (!m) return null;
  const y = Number(m[1]), i = Number(m[2]) - 1;
  if (i < 0 || i > 11 || y < 2000) return null;
  return { year: y, monthIndex: i, name: MONTHS[i], ym: `${m[1]}-${m[2]}` };
}

export const FILE_LABELS: Record<string, string> = { perf: "Performa", spos: "SPOS", ads: "Ads", gmvmax: "GMV Auto", group: "Group Ads" };

// a month can be finished once it is over: the previous month or any earlier one, never the current or a future month
export function isFinished(t: TargetMonth, now: Date = new Date()): boolean {
  const p = previousMonth(now);
  return t.year * 12 + t.monthIndex <= p.year * 12 + p.monthIndex;
}

// every Monday (YYYY-MM-DD) of the month: the weeks that belong to it
export function mondaysOf(t: TargetMonth): string[] {
  const out: string[] = [];
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(t.year, t.monthIndex, d));
    if (dt.getUTCMonth() !== t.monthIndex) break;
    if (dt.getUTCDay() === 1) out.push(dt.toISOString().slice(0, 10));
  }
  return out;
}

export type WeekDetail = { monday: string; have: string[]; missing: string[]; need: number; complete: boolean };
// per Monday of the month: which files this store has and which required ones are missing (a week nobody uploaded misses all of them)
export function weekDetail(uploads: UploadLite[], store: string, target: TargetMonth): WeekDetail[] {
  const byMonday = new Map<string, Set<string>>();
  for (const u of uploads) {
    if (u.meta?.store_name !== store) continue;
    const monday = reportWeek({ tanggal: u.meta?.tanggal, year: u.meta?.year, month: u.meta?.bulan, week: u.meta?.week });
    if (!monday || monday.slice(0, 7) !== target.ym) continue;           // the month of the Monday decides
    const set = byMonday.get(monday) ?? new Set<string>();
    set.add(fileKey(u));
    byMonday.set(monday, set);
  }
  const mondays = [...new Set([...mondaysOf(target), ...byMonday.keys()])].sort();
  return mondays.map((monday) => {
    const got = byMonday.get(monday) ?? new Set<string>();
    const need = requiredFiles(store);
    const missing = need.filter((k) => !got.has(k));
    return { monday, have: FILE_KEYS.filter((k) => got.has(k)), missing, need: need.length, complete: missing.length === 0 };
  });
}

// the Mondays of the complete weeks (all required files), for one store and one month
export function completeWeeks(uploads: UploadLite[], store: string, target: TargetMonth): string[] {
  return weekDetail(uploads, store, target).filter((w) => w.complete).map((w) => w.monday);
}

// the stores that have any upload in that month (by the Monday of the upload), with their weeks
export function storesOfMonth(uploads: UploadLite[], target: TargetMonth): { store: string; weeks: number; detail: WeekDetail[] }[] {
  const names = new Set<string>();
  for (const u of uploads) {
    const s = u.meta?.store_name;
    if (!s || s === "—") continue;
    const monday = reportWeek({ tanggal: u.meta?.tanggal, year: u.meta?.year, month: u.meta?.bulan, week: u.meta?.week });
    if (monday && monday.slice(0, 7) === target.ym) names.add(s);
  }
  return [...names].sort((a, b) => a.localeCompare(b)).map((store) => {
    const detail = weekDetail(uploads, store, target);
    return { store, weeks: detail.filter((w) => w.complete).length, detail };
  });
}

// the months to pick from: from the first month with an upload up to the previous month (newest first); the current month is never offered
export function monthOptions(uploads: UploadLite[], now: Date = new Date()): TargetMonth[] {
  const last = previousMonth(now);
  let first = last.year * 12 + last.monthIndex;
  for (const u of uploads) {
    const monday = reportWeek({ tanggal: u.meta?.tanggal, year: u.meta?.year, month: u.meta?.bulan, week: u.meta?.week });
    const t = monday ? parseYm(monday.slice(0, 7)) : null;
    if (t) first = Math.min(first, t.year * 12 + t.monthIndex);
  }
  const out: TargetMonth[] = [];
  for (let k = last.year * 12 + last.monthIndex; k >= first; k--) out.push(parseYm(`${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`)!);
  return out;
}
