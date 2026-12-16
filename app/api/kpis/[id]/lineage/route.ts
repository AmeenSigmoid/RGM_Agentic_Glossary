import { upstreamLineage } from "@/lib/glossary";
import type { LineageView } from "@/lib/types";
import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole("viewer");
    const { id } = await params;
    const v = new URL(req.url).searchParams.get("view") ?? "ALL";
    const view: LineageView = v === "VF" || v === "PROMAX" ? v : "ALL";
    const { idx } = await getIndex(marketParam(req));
    const graph = upstreamLineage(idx, id, view);
    return Response.json({ view, ...graph }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
