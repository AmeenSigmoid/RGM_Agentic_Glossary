import "server-only";
import OpenAI, { AzureOpenAI } from "openai";
import { formatCitation, type Fact } from "@/lib/retrieval";
import { aiProvider, env } from "./env";

export interface AskAnswer {
  answer: string;
  mode: "llm" | "extractive";
  provider: string | null;
  citations: Array<{ n: number; title: string; citation: Fact["citation"]; kind: string; kpi_id?: string }>;
}

const SYSTEM_PROMPT = `You are the RGM Agentic Glossary assistant for revenue growth management teams.
Answer ONLY from the numbered SOURCE FACTS provided. They were extracted from the STTM workbooks.
Rules:
- Cite every factual statement with its fact number in square brackets, e.g. [3]. Cite the exact technical expression when giving a formula.
- Never invent, complete or "fix" a formula, rate or rule. If the facts do not contain the answer, say "This is not documented in the uploaded sources." and suggest what to look for.
- If facts conflict, say so and show both versions with their citations. Facts marked superseded come from sheets marked OLD.
- Keep VF (Visual Fabric) and PROMAX logic separate when they differ.
- Use plain business English first, then the technical detail. Use short paragraphs or bullet lists. No more than about 250 words.`;

function factBlock(facts: Fact[]): string {
  return facts
    .map((f, i) => `[${i + 1}] ${f.title}\n${f.text}\nSource: ${formatCitation(f.citation)}`)
    .join("\n\n");
}

function extractive(question: string, facts: Fact[]): string {
  if (!facts.length) return "This is not documented in the uploaded sources. Try a KPI name (e.g. K-ROI), a column name or a retailer.";
  const lines = facts.slice(0, 8).map((f, i) => `**[${i + 1}] ${f.title}**\n${f.text}`);
  return (
    "An AI model is not connected yet, so here are the source records that best match your question, quoted exactly:\n\n" +
    lines.join("\n\n")
  );
}

export async function answerQuestion(question: string, facts: Fact[], forceExtractive = false): Promise<AskAnswer> {
  const citations = facts.map((f, i) => ({ n: i + 1, title: f.title, citation: f.citation, kind: f.kind, kpi_id: f.kpi_id }));
  const provider = aiProvider();
  if (!provider || !facts.length || forceExtractive) {
    return { answer: extractive(question, facts), mode: "extractive", provider: null, citations };
  }
  const client =
    provider === "azure"
      ? new AzureOpenAI({ endpoint: env.azureEndpoint, apiKey: env.azureKey, apiVersion: env.azureApiVersion, deployment: env.azureDeployment })
      : new OpenAI({ apiKey: env.openaiKey });
  const model = provider === "azure" ? env.azureDeployment : env.openaiModel;
  const res = await client.chat.completions.create({
    model,
    temperature: 0,
    max_tokens: 700,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `SOURCE FACTS:\n${factBlock(facts)}\n\nQUESTION: ${question}` },
    ],
  });
  const answer = res.choices[0]?.message?.content?.trim() || "This is not documented in the uploaded sources.";
  return { answer, mode: "llm", provider, citations };
}
