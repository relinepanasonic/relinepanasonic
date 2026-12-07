import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { renderBodPdf } from "@/lib/renderBodPdf";
import type { Scope } from "@/lib/bodReportPdf";
import type { Lang } from "@/lib/dashLang";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST /api/reports/bod — the Panasonic BOD deck, rendered from exactly the
// filter selection the caller has on screen.
//
// No extra role gate beyond "signed in": every figure comes from
// dashboard_summary / dashboard_baseline_vs_active, which are SECURITY
// DEFINER RPCs that already scope their result to the caller's role
// (pic_panasonic -> their city, sales -> their dealers, and so on). The
// PDF therefore contains exactly what that user can already see on the
// dashboard — it adds no new data exposure.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });

  const f = (await req.json()) as Partial<Scope> & { lang?: Lang };
  const r = await renderBodPdf(supabase, f);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });

  return new NextResponse(new Uint8Array(r.buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${r.filename}"`,
    },
  });
}
