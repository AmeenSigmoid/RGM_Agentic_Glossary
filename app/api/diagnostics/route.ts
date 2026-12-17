import { aiProvider, authEnabled, supabaseEnabled, workerTriggerEnabled } from "@/lib/server/env";
import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex, tableCounts } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

/** Admin check-up: what the server can see in the database, without any secrets. */
export async function GET(req: Request) {
  try {
    const session = await requireRole("editor");
    const market = marketParam(req);
    const result: Record<string, unknown> = {
      market,
      you: { email: session.email, role: session.role },
      configured: { supabase: supabaseEnabled(), signIn: authEnabled(), ai: aiProvider(), workerTrigger: workerTriggerEnabled() },
    };
    try {
      result.rowsInDatabase = await tableCounts(market);
    } catch (e) {
      result.rowsInDatabase = `error: ${e instanceof Error ? e.message : String(e)}`;
    }
    try {
      const { idx, source } = await getIndex(market);
      result.appSees = { source, kpisAndFields: idx.ds.kpis.length, loadedAt: idx.ds.generated_at };
    } catch (e) {
      result.appSees = `error: ${e instanceof Error ? e.message : String(e)}`;
    }
    return Response.json(result, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
