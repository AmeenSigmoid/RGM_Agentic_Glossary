"use client";
import clsx from "clsx";
import { Search, Star } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CATEGORIES, searchKpis } from "@/lib/glossary";
import type { KpiSummary } from "@/lib/types";
import { MarketSelect, useMarket } from "../MarketContext";
import { Card, Empty, Spinner, Tabs } from "../ui";
import { useApi } from "../useApi";
import { ActivityBrowser } from "./ActivityBrowser";
import { KpiDetailView } from "./KpiDetailView";
import { RulesBrowser } from "./RulesBrowser";

type Mode = "kpis" | "rules" | "activities";
type Kind = "all" | "kpi" | "measure" | "technical";

const STATUS_DOT: Record<string, string> = {
  source_extracted: "bg-success",
  verified: "bg-success",
  conflict: "bg-danger",
  glossary_only: "bg-accent",
  pending: "bg-warn",
  superseded_only: "bg-ink-500",
};

export function Explorer() {
  const { market } = useMarket();
  const router = useRouter();
  const params = useSearchParams();
  const { data: list, error: err } = useApi<{ items: KpiSummary[] }>(`/api/kpis?market=${market}`);
  const items = list?.items ?? null;
  const [q, setQ] = useState(params.get("q") ?? "");
  const [cats, setCats] = useState<string[]>([]);
  const [kind, setKind] = useState<Kind>("all");
  const mode = (params.get("mode") as Mode) || "kpis";
  const selected = params.get("kpi");


  const setParam = useCallback(
    (patch: Record<string, string | null>) => {
      const sp = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v == null) sp.delete(k);
        else sp.set(k, v);
      }
      router.push(`/explorer?${sp.toString()}`, { scroll: false });
    },
    [params, router],
  );
  const openKpi = useCallback((id: string) => setParam({ kpi: id, mode: "kpis" }), [setParam]);

  const results = useMemo(() => {
    if (!items) return [];
    const base = kind === "all" ? items : items.filter((i) => i.element_kind === kind);
    return searchKpis(base, q, cats);
  }, [items, q, cats, kind]);

  useEffect(() => {
    if (mode === "kpis" && !selected && results.length && !q) {
      const first = results.find((r) => r.featured_label) ?? results[0];
      setParam({ kpi: first.id });
    }
  }, [mode, selected, results, q, setParam]);

  const presentCats = useMemo(() => {
    const s = new Set((items ?? []).map((i) => i.category));
    return [...CATEGORIES.filter((c) => s.has(c)), ...[...s].filter((c) => !(CATEGORIES as readonly string[]).includes(c))];
  }, [items]);

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
      <aside className="space-y-3 lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)] lg:overflow-hidden">
        <Card className="flex h-full flex-col !p-4">
          <label className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">Market</label>
          <MarketSelect className="mt-1 w-full" />
          <Tabs
            className="mt-3 w-full"
            value={mode}
            onChange={(m) => setParam({ mode: m })}
            options={[
              { value: "kpis", label: "KPIs & fields" },
              { value: "rules", label: "Rules" },
              { value: "activities", label: "Activities" },
            ]}
          />
          {mode === "kpis" && (
            <>
              <div className="relative mt-3">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-500" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="KPI, column, term, abbreviation, system…"
                  className="w-full rounded-lg border border-navy-600 bg-navy-900 py-2 pl-9 pr-3 text-sm placeholder:text-ink-500 focus:border-accent focus:outline-none"
                  aria-label="Search KPIs and fields"
                />
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {presentCats.map((c) => {
                  const on = cats.includes(c);
                  return (
                    <button key={c} onClick={() => setCats(on ? cats.filter((x) => x !== c) : [...cats, c])} className={clsx("rounded-full border px-2.5 py-1 text-[11px] transition", on ? "border-accent bg-accent/20 text-white" : "border-navy-600 text-ink-300 hover:border-ink-400")}>
                      {c}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-1 text-[11px]">
                {(["all", "kpi", "measure", "technical"] as Kind[]).map((k) => (
                  <button key={k} onClick={() => setKind(k)} className={clsx("rounded-md px-2 py-1", kind === k ? "bg-navy-700 text-white" : "text-ink-400 hover:text-ink-100")}>
                    {k === "all" ? "All" : k === "kpi" ? "Business KPIs" : k === "measure" ? "Measures" : "Technical"}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-ink-500">{items ? `${results.length} of ${items.length} KPIs and fields` : ""}</p>
              <div className="scroll-thin mt-1 min-h-0 flex-1 overflow-y-auto pr-1">
                {err && <p className="text-sm text-red-300">{err}</p>}
                {!items && !err && <Spinner />}
                {items && items.length === 0 && <Empty title="No KPIs for this market yet.">Upload STTM documents in Add Data.</Empty>}
                <ul className="space-y-0.5">
                  {results.map((r) => (
                    <li key={r.id}>
                      <button onClick={() => openKpi(r.id)} className={clsx("w-full rounded-lg px-2.5 py-2 text-left transition", selected === r.id ? "bg-accent/15 ring-1 ring-accent/50" : "hover:bg-navy-800")}>
                        <div className="flex items-center gap-2">
                          <span className={clsx("h-1.5 w-1.5 shrink-0 rounded-full", STATUS_DOT[r.verification_status] ?? "bg-ink-500")} />
                          <span className="truncate text-sm font-medium">{r.display_name}</span>
                          {r.featured_label && <Star className="h-3 w-3 shrink-0 fill-warn text-warn" />}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 pl-3.5 text-[10px] text-ink-400">
                          <span className="truncate font-mono">{r.key}</span>
                          <span className="ml-auto shrink-0">{r.category}</span>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
          {mode !== "kpis" && (
            <p className="mt-4 text-sm text-ink-400">
              {mode === "rules"
                ? "Business rules extracted from the transformation steps, intermediate STTM comments and lookup tabs, with retailer scope and source rows."
                : "VF activity classifications (TERMS, MERGE, EXCLUDE, PRIMARY PROMOTION) exactly as written in the workbook."}
            </p>
          )}
        </Card>
      </aside>
      <div className="min-w-0">
        {mode === "rules" && <RulesBrowser />}
        {mode === "activities" && <ActivityBrowser />}
        {mode === "kpis" && (selected ? <KpiDetailView kpiId={selected} onOpenKpi={openKpi} /> : <Card><Empty title="Select a KPI or field on the left." /></Card>)}
      </div>
    </div>
  );
}
