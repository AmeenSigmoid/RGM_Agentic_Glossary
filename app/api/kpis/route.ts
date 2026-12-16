import { searchKpis, summarise } from "@/lib/glossary";
import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request) {
  try {
    await requireRole("viewer");
    const market = marketParam(req);
    const params = new URL(req.url).searchParams;
    const q = (params.get("q") ?? "").slice(0, 200);
    const categories = params.getAll("category");
    const { idx } = await getIndex(market);
    let items = summarise(idx, market);
    if (q || categories.length) items = searchKpis(items, q, categories);
    return Response.json({ market, items }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
