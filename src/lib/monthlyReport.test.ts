import { describe, it, expect } from "vitest";
import { completeWeeks, fileKey, parseYm, previousMonth, storesOfMonth, type UploadLite } from "./monthlyReport";

const nov = parseYm("2026-11")!;
// the 5 files of one week, by the start date of the week
const week = (store: string, tanggal: string, skip: string[] = []): UploadLite[] => [
  { source: "perf", meta: { store_name: store, tanggal } }, { source: "spos", meta: { store_name: store, tanggal } },
  { source: "ads", meta: { store_name: store, tanggal, kind: "ads" } },
  { source: "ads", meta: { store_name: store, tanggal, kind: "ads_group", ads_level: "incubation" } },
  { source: "ads", meta: { store_name: store, tanggal, kind: "ads_group", ads_level: "x" } },
].filter((u) => !skip.includes(fileKey(u)));

describe("monthly report rules", () => {
  it("the previous month, in Jakarta time, also across New Year", () => {
    expect(previousMonth(new Date("2026-12-07T03:00:00Z")).ym).toBe("2026-11");
    expect(previousMonth(new Date("2027-01-02T10:00:00Z"))).toMatchObject({ ym: "2026-12", name: "Desember", year: 2026 });
    expect(previousMonth(new Date("2026-11-30T20:00:00Z")).ym).toBe("2026-11");     // 1 Dec 03:00 in Jakarta: already December there, so November is previous
    expect(previousMonth(new Date("2026-11-30T10:00:00Z")).ym).toBe("2026-10");     // 30 Nov 17:00 in Jakarta: still November
  });

  it("parses YYYY-MM only", () => {
    expect(parseYm("2026-11")).toMatchObject({ year: 2026, monthIndex: 10, name: "November" });
    for (const bad of ["2026-13", "2026-00", "26-11", "2026-1", "", null, 5]) expect(parseYm(bad)).toBeNull();
  });

  it("names the 5 file kinds", () => {
    expect(week("S", "2026-11-02").map(fileKey).sort()).toEqual(["ads", "gmvmax", "group", "perf", "spos"]);
  });

  it("a week needs all 5 files; the month of its Monday decides", () => {
    const ups = [
      ...week("S", "2026-11-02"), ...week("S", "2026-11-09"), ...week("S", "2026-11-16", ["group"]),   // 16 Nov misses Group Ads
      ...week("S", "2026-11-23"), ...week("S", "2026-11-30"),                                          // 30 Nov is a Monday of November
      ...week("S", "2026-10-26"),                                                                      // Monday in October: not November
      ...week("Other", "2026-11-02"),
    ];
    expect(completeWeeks(ups, "S", nov)).toEqual(["2026-11-02", "2026-11-09", "2026-11-23", "2026-11-30"]);
    expect(completeWeeks(ups, "Other", nov)).toEqual(["2026-11-02"]);
  });

  it("a week with only a label (no date) counts by its Monday: Week 1 = the first Monday", () => {
    const lab = (w: string): UploadLite[] => ["perf", "spos"].map((s) => ({ source: s, meta: { store_name: "S", bulan: "November", year: 2026, week: w } }));
    const ups = [...lab("Week 1"), ...[{ source: "ads", meta: { store_name: "S", bulan: "November", year: 2026, week: "Week 1", kind: "ads" } }] as UploadLite[]];
    expect(completeWeeks(ups, "S", nov)).toEqual([]);                                                // 3 of 5 files
    expect(storesOfMonth(ups, nov)).toEqual([{ store: "S", weeks: 0 }]);
  });

  it("lists the stores of the month, ignoring the baseline and bulk imports", () => {
    const ups: UploadLite[] = [...week("B", "2026-11-02"), ...week("A", "2026-11-09"), { source: "perf", meta: { store_name: "C", bulan: "Month Awal", year: 2026, week: "Week 1" } }, { source: "perf", meta: null }];
    expect(storesOfMonth(ups, nov).map((x) => x.store)).toEqual(["A", "B"]);
  });
});
