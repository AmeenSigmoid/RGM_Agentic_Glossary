import { overview } from "@/lib/glossary";
import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request) {
  try {
    await requireRole("viewer");
    const market = marketParam(req);
    const { idx, source } = await getIndex(market);
    return Response.json({ ...overview(idx, market), dataSource: source }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
