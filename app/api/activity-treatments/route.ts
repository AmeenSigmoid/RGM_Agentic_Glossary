import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request) {
  try {
    await requireRole("viewer");
    const market = marketParam(req);
    const { idx } = await getIndex(market);
    const steps = idx.ds.transformation_steps.filter(
      (s) => s.market_id === market && /treatment|merge|exclude|primary promotion/i.test(s.text),
    );
    return Response.json(
      { items: idx.ds.activity_treatments.filter((a) => a.market_id === market), usedInSteps: steps },
      noStore,
    );
  } catch (e) {
    return errorResponse(e);
  }
}
