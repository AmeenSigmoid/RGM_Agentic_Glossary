import { z } from "zod";
import { retrieve } from "@/lib/retrieval";
import { answerQuestion } from "@/lib/server/ai";
import { errorResponse, HttpError, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { COUNTRIES } from "@/lib/constants";

const Body = z.object({
  question: z.string().trim().min(3).max(1000),
  market: z.string().refine((m) => COUNTRIES.some((c) => c.id === m)).default("AU"),
});

export async function POST(req: Request) {
  try {
    await requireRole("viewer");
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) throw new HttpError(400, "Ask a question of 3 to 1000 characters.");
    const { question, market } = parsed.data;
    const { idx } = await getIndex(market);
    const facts = retrieve(idx.ds, question, market, 14, undefined, idx);
    try {
      return Response.json(await answerQuestion(question, facts));
    } catch (e) {
      console.error("AI provider error", e);
      const fallback = await answerQuestion(question, facts, true);
      return Response.json({ ...fallback, error: "The AI provider returned an error, so the matching source records are shown instead." });
    }
  } catch (e) {
    return errorResponse(e);
  }
}
