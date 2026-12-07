import type { createClient } from "@/lib/supabase/server";
import { completeWeeks, WEEKS_NEEDED, type TargetMonth, type UploadLite } from "@/lib/monthlyReport";

type Db = Awaited<ReturnType<typeof createClient>>;

// every upload of one store (the Upload page's own rows), paged past PostgREST's 1000-row cap
export async function storeUploads(supabase: Db, store: string): Promise<UploadLite[] | null> {
  const out: UploadLite[] = [];
  for (let from = 0; from < 10_000; from += 1000) {
    const { data, error } = await supabase.from("uploads").select("source, meta").eq("meta->>store_name", store).order("created_at", { ascending: false }).range(from, from + 999);
    if (error) return null;
    const page = (data as UploadLite[]) || [];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

// is this store ready for "Finish all report" in that month? (the same rule the button shows)
export async function weeksReady(supabase: Db, store: string, target: TargetMonth): Promise<{ ok: boolean; weeks: number } | null> {
  const ups = await storeUploads(supabase, store);
  if (!ups) return null;
  const weeks = completeWeeks(ups, store, target).length;
  return { ok: weeks >= WEEKS_NEEDED, weeks };
}
