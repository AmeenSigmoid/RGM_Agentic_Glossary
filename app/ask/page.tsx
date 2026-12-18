"use client";
import clsx from "clsx";
import { Bot, Send, User } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { MarketSelect, useMarket } from "@/components/MarketContext";
import { SourceRef } from "@/components/EvidenceModal";
import { api, Badge, Card } from "@/components/ui";
import type { EvidenceRef } from "@/lib/types";

const EXAMPLES = [
  "Explain K-ROI in Australia.",
  "Show all fields contributing to C-ROS.",
  "How is promotional investment calculated?",
  "What is the difference between VF and PROMAX?",
  "Which business rules apply to Woolworths?",
  "Show the source-to-target lineage for NTS.",
];

interface Answer {
  answer: string;
  mode: "llm" | "extractive";
  provider: string | null;
  citations: Array<{ n: number; title: string; citation: EvidenceRef; kind: string; kpi_id?: string }>;
  error?: string;
}

interface Msg {
  role: "user" | "assistant";
  text: string;
  answer?: Answer;
}

function renderAnswer(text: string) {
  // minimal markdown: **bold**, bullet lines, [n] citation markers
  return text.split("\n").map((line, i) => {
    const bullet = /^\s*[-*•]\s+/.test(line);
    const content = line.replace(/^\s*[-*•]\s+/, "");
    const parts = content.split(/(\*\*[^*]+\*\*|\[\d+\])/g).map((p, j) =>
      p.startsWith("**") ? <strong key={j}>{p.slice(2, -2)}</strong> : /^\[\d+\]$/.test(p) ? <sup key={j} className="mx-0.5 rounded bg-accent/25 px-1 text-[10px] text-blue-800">{p.slice(1, -1)}</sup> : <span key={j}>{p}</span>,
    );
    return bullet ? <li key={i} className="ml-5 list-disc">{parts}</li> : <p key={i} className={line.trim() ? "" : "h-2"}>{parts}</p>;
  });
}

export default function AskPage() {
  const { market, meta } = useMarket();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setMsgs((m) => [...m, { role: "user", text: question }]);
    setQ("");
    setBusy(true);
    try {
      const a = await api<Answer>("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, market }) });
      setMsgs((m) => [...m, { role: "assistant", text: a.answer, answer: a }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", text: e instanceof Error ? e.message : "Something went wrong." }]);
    } finally {
      setBusy(false);
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  };
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Ask AI</h1>
          <p className="mt-1 text-sm text-ink-300">Answers come only from the extracted STTM records and cite the document, worksheet and row.</p>
        </div>
        <MarketSelect />
      </div>
      {meta && !meta.integrations.ai && (
        <div className="rounded-xl border border-warn/40 bg-warn/10 p-3 text-xs text-amber-900">
          No AI model is connected yet (set OPENAI_API_KEY or the Azure OpenAI variables on the server). Until then, Ask AI shows the matching source records word for word instead of writing an answer.
        </div>
      )}
      <Card className="min-h-[420px]">
        {msgs.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm text-ink-400">Try one of these:</p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((e) => (
                <button key={e} onClick={() => ask(e)} className="rounded-full border border-navy-600 px-3 py-1.5 text-sm text-ink-300 hover:border-accent hover:text-accent">{e}</button>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-5">
          {msgs.map((m, i) => (
            <div key={i} className="flex gap-3">
              <div className={clsx("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", m.role === "user" ? "bg-navy-700" : "bg-gradient-to-br from-accent to-success")}>
                {m.role === "user" ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4 text-white" />}
              </div>
              <div className="min-w-0 flex-1 space-y-2 text-sm leading-relaxed">
                {m.role === "user" ? <p className="font-medium">{m.text}</p> : <div className="space-y-1">{renderAnswer(m.text)}</div>}
                {m.answer && (
                  <div className="space-y-1 border-t border-navy-700 pt-2">
                    <div className="flex items-center gap-2 text-[11px] text-ink-400">
                      <Badge tone={m.answer.mode === "llm" ? "green" : "amber"}>{m.answer.mode === "llm" ? `Grounded answer · ${m.answer.provider === "azure" ? "Azure OpenAI" : "OpenAI"}` : "Source records (no AI)"}</Badge>
                      {m.answer.error && <span className="text-amber-700">{m.answer.error}</span>}
                    </div>
                    {m.answer.citations.slice(0, m.answer.mode === "llm" ? 14 : 8).map((c) => (
                      <div key={c.n} className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded bg-accent/25 px-1 text-[10px] text-blue-800">{c.n}</span>
                        <span className="text-ink-300">{c.title}</span>
                        <SourceRef source={c.citation} compact />
                        {c.kpi_id && <Link href={`/explorer?kpi=${c.kpi_id}`} className="text-accent hover:underline">open</Link>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && <p className="text-sm text-ink-400">Searching the STTM records…</p>}
          <div ref={endRef} />
        </div>
      </Card>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about a KPI, a formula, a retailer rule or a lineage path…" className="flex-1 rounded-xl border border-navy-600 bg-navy-900 px-4 py-3 text-sm placeholder:text-ink-500 focus:border-accent focus:outline-none" maxLength={1000} />
        <button type="submit" disabled={busy || q.trim().length < 3} className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 text-sm font-medium text-white disabled:bg-navy-700"><Send className="h-4 w-4" />Ask</button>
      </form>
    </div>
  );
}
