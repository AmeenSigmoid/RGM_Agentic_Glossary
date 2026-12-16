import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request) {
  try {
    await requireRole("viewer");
    const { idx } = await getIndex(marketParam(req));
    return Response.json({ report: idx.ds.extraction_report ?? null }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
