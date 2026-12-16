"use client";
import clsx from "clsx";
import { AlertTriangle, BookOpen, Calculator, Code2, GitBranch, Layers, ListChecks, ShieldCheck, Store } from "lucide-react";
import { useMemo, useState } from "react";
import { PENDING_TEXT, primaryFormula, STATUS_LABEL, type DependencyNode, type KpiDetail } from "@/lib/glossary";
import type { BusinessRule, KpiFormula } from "@/lib/types";
import { SourceRef } from "../EvidenceModal";
import { useMarket } from "../MarketContext";
import { Badge, Card, Empty, Spinner, StatusBadge, SystemBadge, Tabs } from "../ui";
import { useApi } from "../useApi";
import type { EvidenceRef } from "@/lib/types";
import { DependencyTree } from "./DependencyTree";
import { LineageGraph } from "./LineageGraph";

type Detail = KpiDetail & { dependencyTree: DependencyNode | null };

const STATUS_HELP: Record<string, string> = {
  source_extracted: "The calculation or mapping was extracted directly from the AU STTM workbooks. Each formula links to the exact row.",
  conflict: "The sources disagree. Every version is kept below with its source row; nothing was overwritten.",
  glossary_only: "Only the global glossary defines this field; the AU STTM layers do not calculate it.",
  pending: PENDING_TEXT,
  superseded_only: "This field only appears in a sheet marked OLD, so it is shown for reference only.",
  verified: "A business owner has verified this definition.",
};

export function KpiDetailView({ kpiId, onOpenKpi }: { kpiId: string; onOpenKpi: (id: string) => void }) {
  const { market } = useMarket();
  const { data: d, error: err } = useApi<Detail>(`/api/kpis/${kpiId}?market=${market}`);
  const [view, setView] = useState<"business" | "technical">("business");

  if (err) return <Card><p className="text-sm text-red-300">{err}</p></Card>;
  if (!d) return <Card><Spinner label="Loading definition…" /></Card>;
  const k = d.kpi;
  const seen = new Set([k.display_name, k.key].map((n) => n.toLowerCase().replace(/[^a-z0-9]/g, "")));
  const otherNames = [k.featured_label, ...k.aliases].filter((n): n is string => {
    if (!n) return false;
    const norm = n.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (seen.has(norm)) return false;
    seen.add(norm);
    return true;
  });
  return (
    <div className="space-y-4">
      <Card className="!p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="blue">{k.category}</Badge>
              <Badge tone="muted">{k.element_kind === "kpi" ? "Business KPI" : k.element_kind === "measure" ? "Supporting measure" : "Technical field"}</Badge>
              {k.source_systems.map((s) => <SystemBadge key={s} system={s} />)}
              {k.differs_by_source && <Badge tone="amber">Logic differs between VF and PROMAX</Badge>}
            </div>
            <h1 className="mt-2 text-2xl font-semibold">{k.display_name}</h1>
            <p className="mt-1 font-mono text-xs text-ink-400">{k.key}</p>
            {otherNames.length > 0 && (
              <p className="mt-2 text-xs text-ink-400">Also found as: {otherNames.slice(0, 8).join(" · ")}</p>
            )}
          </div>
          <div className="flex flex-col items-end gap-2">
            <StatusBadge status={k.verification_status} />
            <Tabs
              value={view}
              onChange={setView}
              options={[
                { value: "business", label: "Business view" },
                { value: "technical", label: "Technical view" },
              ]}
            />
          </div>
        </div>
      </Card>
      {d.conflicts.length > 0 && <ConflictCard d={d} />}
      {view === "business" ? <BusinessView d={d} onOpenKpi={onOpenKpi} /> : <TechnicalView d={d} onOpenKpi={onOpenKpi} />}
    </div>
  );
}

function ConflictCard({ d }: { d: Detail }) {
  return (
    <section className="rounded-2xl border border-danger/40 bg-danger/10 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-red-200">
        <AlertTriangle className="h-4 w-4" /> Conflicting definitions flagged
      </p>
      <ul className="mt-2 space-y-2 text-sm">
        {d.conflicts.map((c) => (
          <li key={c.id}>
            <p className="text-red-100/90">{c.description}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {c.items.map((it, i) => (
                <SourceRef key={i} source={it as EvidenceRef} />
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------------------------ business

function FormulaChips({ f, d, onOpenKpi }: { f: KpiFormula; d: Detail; onOpenKpi: (id: string) => void }) {
  const comps = f.components.filter((c) => c.kind === "concept" && c.kpi_id);
  if (!comps.length) return null;
  return (
    <div className="mt-3 space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">Components</p>
      {comps.map((c) => {
        const info = d.componentInfo[c.kpi_id!];
        return (
          <div key={c.kpi_id} className="flex flex-col gap-0.5 rounded-lg border border-navy-700 bg-navy-900/60 p-2 sm:flex-row sm:items-start sm:gap-3">
            <button onClick={() => onOpenKpi(c.kpi_id!)} className="shrink-0 text-left text-sm font-medium text-accent hover:underline sm:w-56">
              {info?.display_name ?? c.display_name ?? c.text}
              {c.approximate && <span className="ml-1 text-[10px] text-amber-300">(name matched approximately)</span>}
            </button>
            <span className="text-xs text-ink-300">{info?.definition ?? PENDING_TEXT}</span>
          </div>
        );
      })}
    </div>
  );
}

function BusinessFormula({ system, d, onOpenKpi }: { system: string; d: Detail; onOpenKpi: (id: string) => void }) {
  const f = primaryFormula(d.formulas, system);
  if (!f) return null;
  return (
    <div className="rounded-xl border border-navy-700 bg-navy-900/50 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <SystemBadge system={system} />
        <Badge tone="muted">{f.layer} layer</Badge>
        {f.block && <Badge tone="muted">{f.block}</Badge>}
      </div>
      <p className="text-lg font-medium text-ink-100">
        <span className="text-ink-400">{d.kpi.display_name} = </span>
        {f.business_formula ?? f.technical_formula}
      </p>
      {f.note && <p className="mt-1 text-xs text-ink-400">Note from STTM: {f.note}</p>}
      <div className="mt-2"><SourceRef source={f} /></div>
      <FormulaChips f={f} d={d} onOpenKpi={onOpenKpi} />
    </div>
  );
}

function RetailerRules({ rules }: { rules: BusinessRule[] }) {
  const specific = rules.filter((r) => r.retailer_name !== "All retailers");
  const general = rules.filter((r) => r.retailer_name === "All retailers").slice(0, 8);
  const groups = new Map<string, BusinessRule[]>();
  for (const r of specific) groups.set(r.retailer_name, [...(groups.get(r.retailer_name) ?? []), r]);
  if (!rules.length) return <p className="text-sm text-ink-400">No business rules in the STTM mention this field.</p>;
  return (
    <div className="space-y-4">
      {[...groups.entries()].map(([retailer, rs]) => (
        <div key={retailer}>
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><Store className="h-4 w-4 text-success" />{retailer}</p>
          <RuleTable rules={rs} />
        </div>
      ))}
      {general.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-semibold text-ink-300">Rules that apply to all retailers</p>
          <RuleTable rules={general} />
        </div>
      )}
      {specific.length === 0 && <p className="text-xs text-ink-400">The STTM does not document a retailer-specific difference for this field.</p>}
    </div>
  );
}

export function RuleTable({ rules }: { rules: BusinessRule[] }) {
  return (
    <div className="scroll-thin overflow-x-auto rounded-xl border border-navy-700">
      <table className="w-full text-left text-xs">
        <thead className="bg-navy-800 text-ink-400">
          <tr>
            <th className="px-3 py-2">Rule</th>
            <th className="px-3 py-2">Value</th>
            <th className="px-3 py-2">Rule text (STTM)</th>
            <th className="px-3 py-2">Effective</th>
            <th className="px-3 py-2">Source</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id} className={clsx("border-t border-navy-800 align-top", r.status === "superseded" && "opacity-60")}>
              <td className="px-3 py-2">
                <p className="font-medium text-ink-100">{r.topic}</p>
                <p className="text-ink-400">{r.rule_name}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <SystemBadge system={r.source_system} />
                  {r.status === "superseded" && <Badge tone="amber">Superseded (OLD sheet)</Badge>}
                  {r.conflict_group && <Badge tone="red" title={r.conflict_note ?? ""}>Conflict</Badge>}
                </div>
              </td>
              <td className="px-3 py-2 font-mono text-green-300">{r.rule_value ?? "—"}</td>
              <td className="formula max-w-[28rem] px-3 py-2 text-ink-300">{r.formula.length > 420 ? r.formula.slice(0, 420) + "…" : r.formula}</td>
              <td className="px-3 py-2 text-ink-300">{r.effective_date ?? r.effective_date_text ?? "—"}</td>
              <td className="px-3 py-2"><SourceRef source={r} compact /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BusinessView({ d, onOpenKpi }: { d: Detail; onOpenKpi: (id: string) => void }) {
  const systems = ["VF", "PROMAX"].filter((s) => primaryFormula(d.formulas, s));
  const glossaryFormula = d.formulas.find((f) => f.formula_type === "glossary_formula");
  return (
    <div className="grid gap-4 2xl:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <Card title={<span className="flex items-center gap-2"><BookOpen className="h-4 w-4" />Level 1 · What it means</span>}>
          <p className={clsx("text-base leading-relaxed", d.plainDefinition.text === PENDING_TEXT && "text-amber-200")}>{d.plainDefinition.text}</p>
          {d.plainDefinition.source && <p className="mt-2 text-xs text-ink-400">Source: {d.plainDefinition.source}</p>}
          {d.plainDefinition.evidence_id && (
            <div className="mt-2">
              <SourceRef source={[...d.businessDefinitions, ...d.formulas].find((x) => x.evidence_id === d.plainDefinition.evidence_id) ?? {}} />
            </div>
          )}
          {d.notes.length > 0 && (
            <div className="mt-4 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">Notes in the STTM</p>
              {dedupeNotes(d.notes).map((n) => (
                <div key={n.id} className="flex flex-wrap items-start gap-2 text-sm">
                  <span className="text-ink-300">{n.text}</span>
                  <SourceRef source={n} compact />
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title={<span className="flex items-center gap-2"><Calculator className="h-4 w-4" />Level 2 · How it is calculated</span>}>
          {systems.length === 0 && !glossaryFormula && <p className="text-amber-200">{PENDING_TEXT}</p>}
          <div className="space-y-3">
            {systems.map((s) => (
              <BusinessFormula key={s} system={s} d={d} onOpenKpi={onOpenKpi} />
            ))}
            {systems.length === 0 && glossaryFormula && (
              <div className="rounded-xl border border-navy-700 p-4">
                <Badge tone="muted">Global glossary only — not in the AU STTM layers</Badge>
                <p className="mt-2 text-lg">{glossaryFormula.business_formula}</p>
                <div className="mt-2"><SourceRef source={glossaryFormula} /></div>
              </div>
            )}
          </div>
          {systems.length === 2 && d.kpi.differs_by_source && (
            <p className="mt-3 text-xs text-amber-200">VF and PROMAX calculate this differently. The two formulas are shown separately and are never merged.</p>
          )}
        </Card>
        <Card title={<span className="flex items-center gap-2"><Store className="h-4 w-4" />Retailer-specific rules</span>}>
          <RetailerRules rules={d.rules} />
        </Card>
      </div>
      <div className="space-y-4">
        <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" />Verification status</span>}>
          <StatusBadge status={d.kpi.verification_status} />
          <p className="mt-2 text-sm text-ink-300">{STATUS_HELP[d.kpi.verification_status] ?? STATUS_LABEL[d.kpi.verification_status]}</p>
          {d.kpi.status_note && <p className="mt-2 text-xs text-ink-400">{d.kpi.status_note}</p>}
          {d.kpi.featured_label && (
            <p className="mt-2 text-xs text-ink-400">
              “{d.kpi.featured_label}” is a business name from the project brief mapped to this STTM field. Confirm the mapping with the business owner.
            </p>
          )}
        </Card>
        <Card title={<span className="flex items-center gap-2"><GitBranch className="h-4 w-4" />Depends on</span>}>
          <DependencyTree tree={d.dependencyTree} onOpen={onOpenKpi} />
        </Card>
        <Card title="Used by">
          {d.usedBy.length === 0 ? (
            <p className="text-sm text-ink-400">No other KPI uses this field in its formula.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {d.usedBy.map((u) => (
                <button key={u.id} onClick={() => onOpenKpi(u.id)} className="rounded-full border border-navy-600 px-2.5 py-1 text-xs hover:border-accent hover:text-white">
                  {u.display_name}
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function dedupeNotes<T extends { text: string; source_system: string }>(notes: T[]): T[] {
  const seen = new Set<string>();
  return notes.filter((n) => {
    const k = n.text.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ------------------------------------------------------------------------------------ technical

const TYPE_LABEL: Record<string, string> = {
  calculation: "Calculation",
  derivation: "Derivation",
  direct_mapping: "Direct mapping",
  source_field: "Source field",
  constant: "Constant",
  currency_conversion: "Currency conversion",
  dimension_mapping: "Dimension lookup",
  glossary_formula: "Global glossary formula",
  glossary_source_field: "Global glossary source field",
};

function TechnicalView({ d, onOpenKpi }: { d: Detail; onOpenKpi: (id: string) => void }) {
  const [showSuperseded, setShowSuperseded] = useState(false);
  const formulas = useMemo(() => d.formulas.filter((f) => showSuperseded || !f.deprecated), [d.formulas, showSuperseded]);
  const bySystem = useMemo(() => {
    const m = new Map<string, KpiFormula[]>();
    for (const f of formulas) m.set(f.source_system, [...(m.get(f.source_system) ?? []), f]);
    return [...m.entries()].sort((a, b) => ["VF", "PROMAX", "GLOBAL"].indexOf(a[0]) - ["VF", "PROMAX", "GLOBAL"].indexOf(b[0]));
  }, [formulas]);
  const supersededCount = d.formulas.filter((f) => f.deprecated).length;
  return (
    <div className="space-y-4">
      <Card
        title={<span className="flex items-center gap-2"><Code2 className="h-4 w-4" />Level 3 · Exact technical expressions from the STTM</span>}
        actions={supersededCount > 0 && (
          <label className="flex items-center gap-2 text-xs text-ink-400">
            <input type="checkbox" checked={showSuperseded} onChange={(e) => setShowSuperseded(e.target.checked)} /> Show {supersededCount} from superseded sheets
          </label>
        )}
      >
        {formulas.length === 0 && <p className="text-amber-200">{PENDING_TEXT}</p>}
        <div className="space-y-4">
          {bySystem.map(([sys, fs]) => (
            <div key={sys}>
              <div className="mb-2"><SystemBadge system={sys} /></div>
              <div className="scroll-thin overflow-x-auto rounded-xl border border-navy-700">
                <table className="w-full text-left text-xs">
                  <thead className="bg-navy-800 text-ink-400">
                    <tr>
                      <th className="px-3 py-2">Layer</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Technical expression (verbatim)</th>
                      <th className="px-3 py-2">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fs.map((f) => (
                      <tr key={f.id} className={clsx("border-t border-navy-800 align-top", f.deprecated && "opacity-60")}>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {f.layer}
                          {f.variant && <span className="ml-1 text-ink-500">{f.variant}</span>}
                          {f.block && <p className="text-ink-500">{f.block}</p>}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {TYPE_LABEL[f.formula_type] ?? f.formula_type}
                          {f.deprecated && <p><Badge tone="amber">Superseded</Badge></p>}
                          {f.conflict_group && <p><Badge tone="red">Conflict</Badge></p>}
                        </td>
                        <td className="px-3 py-2">
                          <code className="formula text-[12px] text-sky-100">{f.technical_formula}</code>
                          {f.note && <p className="mt-1 text-ink-400">{f.note}</p>}
                          {f.unresolved.length > 0 && f.layer !== "glossary" && (
                            <p className="mt-1 text-amber-300">Not matched to a known field: {f.unresolved.join(", ")}</p>
                          )}
                          {f.components.some((c) => c.kind === "source_column") && (
                            <p className="mt-1 text-ink-400">
                              Source columns: {f.components.filter((c) => c.kind === "source_column").map((c) => c.text).join(", ")}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2"><SourceRef source={f} compact /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card title={<span className="flex items-center gap-2"><GitBranch className="h-4 w-4" />Interactive lineage</span>}>
        <LineageGraph kpiId={d.kpi.id} onOpenKpi={onOpenKpi} />
      </Card>
      <Card title={<span className="flex items-center gap-2"><Layers className="h-4 w-4" />Supporting data elements</span>}>
        {d.dataElements.length === 0 ? (
          <Empty title="No physical column documented for this field." />
        ) : (
          <div className="scroll-thin max-h-[360px] overflow-auto rounded-xl border border-navy-700">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-navy-800 text-ink-400">
                <tr>
                  <th className="px-3 py-2">System</th>
                  <th className="px-3 py-2">Layer</th>
                  <th className="px-3 py-2">Column</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">STTM mapping</th>
                  <th className="px-3 py-2">Comment</th>
                  <th className="px-3 py-2">Source</th>
                </tr>
              </thead>
              <tbody>
                {d.dataElements.map((e) => (
                  <tr key={e.id} className={clsx("border-t border-navy-800 align-top", e.deprecated && "opacity-60")}>
                    <td className="px-3 py-2"><SystemBadge system={e.source_system} /></td>
                    <td className="px-3 py-2">{e.layer}</td>
                    <td className="px-3 py-2 font-mono">{e.column_name}{e.table_name && <p className="text-ink-500">{e.table_name}</p>}</td>
                    <td className="px-3 py-2">{e.data_type ?? "—"}</td>
                    <td className="formula px-3 py-2">{e.mapping_value ?? "—"}</td>
                    <td className="formula max-w-[22rem] px-3 py-2 text-ink-300">{e.comment ?? "—"}</td>
                    <td className="px-3 py-2"><SourceRef source={e} compact /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title={<span className="flex items-center gap-2"><ListChecks className="h-4 w-4" />Transformation steps that mention this field</span>}>
        {d.steps.length === 0 ? (
          <p className="text-sm text-ink-400">No transformation step text mentions this field by name.</p>
        ) : (
          <div className="space-y-2">
            {d.steps.slice(0, 20).map((s) => (
              <details key={s.id} className={clsx("rounded-xl border border-navy-700 p-3", s.deprecated && "opacity-60")}>
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                  <SystemBadge system={s.source_system} />
                  <span className="font-medium">{s.step_label}</span>
                  <span className="text-ink-300">{s.title}</span>
                  {s.context && <Badge tone="muted">{s.context}</Badge>}
                  {s.deprecated && <Badge tone="amber">Superseded</Badge>}
                </summary>
                <pre className="formula mt-2 text-xs text-ink-300">{s.text}</pre>
                {s.notes.length > 0 && <p className="mt-2 text-xs text-ink-400">Notes: {s.notes.join(" · ")}</p>}
                <div className="mt-2"><SourceRef source={s} /></div>
              </details>
            ))}
          </div>
        )}
      </Card>
      <Card title="Source document evidence">
        <div className="space-y-1.5">
          {d.evidence.slice(0, 40).map((e) => (
            <div key={e.id} className="flex flex-wrap items-start gap-2 text-xs">
              <SourceRef source={{ evidence_id: e.id, document_name: e.document_name, worksheet: e.worksheet, row_number: e.row_number }} />
              <span className="text-ink-400">{e.excerpt.slice(0, 180)}</span>
            </div>
          ))}
          {d.evidence.length === 0 && <p className="text-sm text-ink-400">No source rows.</p>}
        </div>
      </Card>
    </div>
  );
}
