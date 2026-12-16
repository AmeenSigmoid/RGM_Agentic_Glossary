import { aiProvider, authEnabled, env, supabaseEnabled, workerTriggerEnabled } from "@/lib/server/env";
import { getSession, errorResponse } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { COUNTRIES } from "@/lib/constants";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Sign in required." }, { status: 401 });
    const { idx, source } = await getIndex(marketParam(req));
    const marketsWithData = new Set(idx.ds.kpis.map((k) => k.market_id));
    return Response.json(
      {
        markets: COUNTRIES.map((c) => ({ ...c, hasData: marketsWithData.has(c.id) })),
        dataSource: source,
        generatedAt: idx.ds.generated_at ?? null,
        user: { email: session.email, role: session.role, mode: session.mode },
        integrations: {
          supabase: supabaseEnabled(),
          auth: authEnabled(),
          ai: aiProvider(),
          worker: workerTriggerEnabled(),
          maxUploadMb: env.maxUploadMb,
        },
      },
      noStore,
    );
  } catch (e) {
    return errorResponse(e);
  }
}
