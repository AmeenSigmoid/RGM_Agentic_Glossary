"use client";
import { AlertTriangle, ArrowRight, FileSpreadsheet, GitBranch, Star } from "lucide-react";
import Link from "next/link";
import { MarketSelect, useMarket } from "@/components/MarketContext";
import { SourceRef } from "@/components/EvidenceModal";
import { Badge, Card, Empty, Spinner, Stat, StatusBadge } from "@/components/ui";
import { useApi } from "@/components/useApi";
import { CATEGORIES, STATUS_LABEL } from "@/lib/glossary";
import type { Conflict, DocumentRow, EvidenceRef, Retailer } from "@/lib/types";

interface Overview {
  counts: Record<string, number>;
  byCategory: Record<string, number>;
  byStatus: Record<string, number>;
  featured: Array<{ id: string; label: string; display_name: string; category: string; status: string }>;
  conflicts: Conflict[];
  retailers: Retailer[];
  documents: DocumentRow[];
  generated_at: string | null;
}

export default function OverviewPage() {
  const { market, meta } = useMarket();
  const { data: o, error: err } = useApi<Overview>(`/api/overview?market=${market}`);
  const maxCat = Math.max(1, ...Object.values(o?.byCategory ?? {}));
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">RGM Agentic Glossary</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-300">
            What each KPI means, how it is calculated, which source data feeds it through VF and PROMAX, and which STTM row says so.
          </p>
        </div>
        <MarketSelect />
      </div>
      {err && <p className="text-sm text-red-300">{err}</p>}
      {!o && !err && <Spinner />}
      {o && o.counts.total === 0 && (
        <Empty title="No STTM documents have been processed for this market yet.">
          <Link className="text-accent hover:underline" href="/add-data">Upload documents in Add Data</Link>
        </Empty>
      )}
      {o && o.counts.total > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Business KPIs" value={o.counts.kpis} hint={`${o.counts.measures} supporting measures · ${o.counts.technical} technical fields`} />
            <Stat label="Lineage links" value={o.counts.lineage_edges.toLocaleString()} hint={`VF ${o.counts.lineage_vf.toLocaleString()} · PROMAX ${o.counts.lineage_promax.toLocaleString()}`} tone="green" />
            <Stat label="Business rules" value={o.counts.rules} hint={`${o.counts.retailer_rules} retailer-specific · ${o.counts.activity_treatments} activity treatments`} tone="blue" />
            <Stat label="Conflicts flagged" value={o.counts.conflicts} hint="Kept side by side, never overwritten" tone={o.counts.conflicts ? "red" : "green"} />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Card title={<span className="flex items-center gap-2"><Star className="h-4 w-4 text-warn" />Key KPIs</span>} actions={<Link href="/explorer" className="text-xs text-accent hover:underline">Open explorer →</Link>}>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {o.featured.map((f) => (
                  <Link key={f.id} href={`/explorer?kpi=${f.id}`} className="group rounded-xl border border-navy-700 bg-navy-900/60 p-3 transition hover:border-accent">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium group-hover:text-white">{f.label}</p>
                      <ArrowRight className="h-4 w-4 text-ink-500 group-hover:text-accent" />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-400">{f.display_name} · {f.category}</p>
                    <div className="mt-2"><StatusBadge status={f.status} /></div>
                  </Link>
                ))}
              </div>
            </Card>
            <div className="space-y-4">
              <Card title="Coverage by category">
                <div className="space-y-2">
                  {[...CATEGORIES, ...Object.keys(o.byCategory).filter((c) => !(CATEGORIES as readonly string[]).includes(c))]
                    .filter((c) => o.byCategory[c])
                    .map((c) => (
                      <Link key={c} href="/explorer" className="block">
                        <div className="flex justify-between text-xs"><span className="text-ink-300">{c}</span><span className="tabular-nums text-ink-400">{o.byCategory[c]}</span></div>
                        <div className="mt-1 h-1.5 rounded-full bg-navy-800"><div className="h-1.5 rounded-full bg-gradient-to-r from-accent to-success" style={{ width: `${(o.byCategory[c] / maxCat) * 100}%` }} /></div>
                      </Link>
                    ))}
                </div>
              </Card>
              <Card title="Verification status">
                <div className="flex flex-wrap gap-2">
                  {Object.entries(o.byStatus).map(([s, n]) => (
                    <span key={s} className="flex items-center gap-1.5 text-xs"><StatusBadge status={s} /><span className="tabular-nums text-ink-300">{n}</span></span>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-ink-500">“{STATUS_LABEL.pending}” means the STTM has no definition, so none is shown.</p>
              </Card>
            </div>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={<span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-danger" />Conflicts to review</span>}>
              {o.conflicts.length === 0 ? <p className="text-sm text-ink-400">No conflicts detected.</p> : (
                <ul className="space-y-3">
                  {o.conflicts.map((c) => (
                    <li key={c.id} className="rounded-xl border border-navy-700 p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={c.severity === "high" ? "red" : "amber"}>{c.kind.replace(/_/g, " ")}</Badge>
                        <span className="font-medium">{c.subject}</span>
                      </div>
                      <p className="mt-1 text-xs text-ink-300">{c.description}</p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {c.items.slice(0, 4).map((it, i) => <SourceRef key={i} source={it as EvidenceRef} compact />)}
                        {c.kpi_id && <Link href={`/explorer?kpi=${c.kpi_id}`} className="text-xs text-accent hover:underline">Open KPI →</Link>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <div className="space-y-4">
              <Card title={<span className="flex items-center gap-2"><GitBranch className="h-4 w-4" />Two source paths</span>}>
                <div className="grid gap-2 sm:grid-cols-2">
                  {[
                    { s: "VF", name: "Visual Fabric", color: "border-vf/50", steps: ["VF source", "VF transformations", "Silver layer", "Gold layer", "Business KPI"] },
                    { s: "PROMAX", name: "PROMAX", color: "border-promax/50", steps: ["PROMAX source", "PROMAX transformations", "Silver layer", "Gold layer", "Business KPI"] },
                  ].map((p) => (
                    <div key={p.s} className={`rounded-xl border ${p.color} p-3`}>
                      <p className="text-sm font-semibold">{p.name}</p>
                      <ol className="mt-2 space-y-1 text-xs text-ink-300">
                        {p.steps.map((s, i) => <li key={s}>{i + 1}. {s}</li>)}
                      </ol>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-ink-400">Both paths can feed the same KPI; their transformation logic is stored and drawn separately.</p>
              </Card>
              <Card title={<span className="flex items-center gap-2"><FileSpreadsheet className="h-4 w-4" />Source documents</span>} actions={<Link href="/documents" className="text-xs text-accent hover:underline">Library →</Link>}>
                <ul className="space-y-1 text-sm">
                  {o.documents.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{d.file_name}</span>
                      <Badge tone={d.source_system === "VF" ? "vf" : d.source_system === "PROMAX" ? "promax" : "muted"}>{d.source_system}</Badge>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-ink-400">Retailers found in the STTM: {o.retailers.map((r) => r.name).join(", ") || "none"}</p>
                {meta?.generatedAt || o.generated_at ? <p className="mt-1 text-[11px] text-ink-500">Last extraction: {new Date((o.generated_at ?? meta?.generatedAt)!).toLocaleString()}</p> : null}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
