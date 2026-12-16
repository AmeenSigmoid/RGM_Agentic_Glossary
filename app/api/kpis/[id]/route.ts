import { dependencyTree, kpiDetail } from "@/lib/glossary";
import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole("viewer");
    const { id } = await params;
    const { idx } = await getIndex(marketParam(req));
    const detail = kpiDetail(idx, id);
    if (!detail) return Response.json({ error: "KPI not found." }, { status: 404 });
    return Response.json({ ...detail, dependencyTree: dependencyTree(idx, id, 6) }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
