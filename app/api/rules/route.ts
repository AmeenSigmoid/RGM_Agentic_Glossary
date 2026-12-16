import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request) {
  try {
    await requireRole("viewer");
    const market = marketParam(req);
    const { idx } = await getIndex(market);
    return Response.json(
      {
        retailers: idx.ds.retailers.filter((r) => r.market_id === market),
        rules: idx.ds.business_rules.filter((r) => r.market_id === market),
        conflicts: idx.ds.conflicts.filter((c) => c.market_id === market && c.kind === "business_rule"),
      },
      noStore,
    );
  } catch (e) {
    return errorResponse(e);
  }
}
