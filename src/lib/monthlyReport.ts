import { reportWeek } from "@/lib/erpWeekly";

// "Finish all report" (the monthly client report): which month is offered and when a store is ready for it.
//   - Weeks run Monday to Sunday and belong to the month of their MONDAY.
//   - A week is complete when all 5 files are there: Performa, SPOS, Ads, GMV Auto, Group Ads.
//   - Only the PREVIOUS month is ever offered (never the current one); it needs at least 4 complete weeks, also in a month with 5 weeks.

export const WEEKS_NEEDED = 4;
export const FILE_KEYS = ["perf", "spos", "ads", "gmvmax", "group"] as const;
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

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

// the Mondays (YYYY-MM-DD) of the weeks that complete the 5 files, for one store and one month
export function completeWeeks(uploads: UploadLite[], store: string, target: TargetMonth): string[] {
  const byMonday = new Map<string, Set<string>>();
  for (const u of uploads) {
    if (u.meta?.store_name !== store) continue;
    const monday = reportWeek({ tanggal: u.meta?.tanggal, year: u.meta?.year, month: u.meta?.bulan, week: u.meta?.week });
    if (!monday || monday.slice(0, 7) !== target.ym) continue;           // the month of the Monday decides
    const set = byMonday.get(monday) ?? new Set<string>();
    set.add(fileKey(u));
    byMonday.set(monday, set);
  }
  return [...byMonday.entries()].filter(([, s]) => FILE_KEYS.every((k) => s.has(k))).map(([d]) => d).sort();
}

// the stores that have any upload in that month (by the Monday of the upload), with how many weeks are complete
export function storesOfMonth(uploads: UploadLite[], target: TargetMonth): { store: string; weeks: number }[] {
  const names = new Set<string>();
  for (const u of uploads) {
    const s = u.meta?.store_name;
    if (!s || s === "—") continue;
    const monday = reportWeek({ tanggal: u.meta?.tanggal, year: u.meta?.year, month: u.meta?.bulan, week: u.meta?.week });
    if (monday && monday.slice(0, 7) === target.ym) names.add(s);
  }
  return [...names].sort((a, b) => a.localeCompare(b)).map((store) => ({ store, weeks: completeWeeks(uploads, store, target).length }));
}
