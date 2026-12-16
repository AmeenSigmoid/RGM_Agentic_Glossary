// Pure functions over the glossary dataset. No I/O here, so everything is unit-testable
// and can run on the server (route handlers) or the client.

import type {
  BusinessRule,
  Dataset,
  Evidence,
  Kpi,
  KpiFormula,
  KpiSummary,
  LineageEdge,
  LineageNode,
  LineageView,
  TransformationStep,
} from "./types";

export const PENDING_TEXT = "Definition pending source validation.";

export const CATEGORIES = [
  "Sales",
  "Volume",
  "Profitability",
  "Returns",
  "Pricing",
  "Promotional Investment",
  "Customer Economics",
  "Technical Fields",
] as const;

export const STATUS_LABEL: Record<string, string> = {
  source_extracted: "Extracted from STTM",
  conflict: "Conflict flagged",
  glossary_only: "Glossary definition only",
  pending: "Pending source validation",
  superseded_only: "Only in superseded sheet",
  verified: "Verified",
};

export function emptyDataset(): Dataset {
  return {
    markets: [],
    retailers: [],
    documents: [],
    document_versions: [],
    kpis: [],
    kpi_definitions: [],
    kpi_formulas: [],
    data_elements: [],
    kpi_dependencies: [],
    lineage_nodes: [],
    lineage_edges: [],
    business_rules: [],
    activity_treatments: [],
    transformation_steps: [],
    document_evidence: [],
    conflicts: [],
    extraction_report: null,
    generated_at: null,
  };
}

// --------------------------------------------------------------------------- index

export interface GlossaryIndex {
  ds: Dataset;
  kpiById: Map<string, Kpi>;
  kpiByKey: Map<string, Kpi>;
  formulasByKpi: Map<string, KpiFormula[]>;
  nodesById: Map<string, LineageNode>;
  edgesTo: Map<string, LineageEdge[]>;
  edgesFrom: Map<string, LineageEdge[]>;
  evidenceById: Map<string, Evidence>;
  depsFrom: Map<string, Dataset["kpi_dependencies"]>;
  depsTo: Map<string, Dataset["kpi_dependencies"]>;
}

function group<T>(rows: T[], key: (r: T) => string | null | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (k == null) continue;
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

export function buildIndex(ds: Dataset): GlossaryIndex {
  return {
    ds,
    kpiById: new Map(ds.kpis.map((k) => [k.id, k])),
    kpiByKey: new Map(ds.kpis.map((k) => [k.key, k])),
    formulasByKpi: group(ds.kpi_formulas, (f) => f.kpi_id),
    nodesById: new Map(ds.lineage_nodes.map((n) => [n.id, n])),
    edgesTo: group(ds.lineage_edges, (e) => e.to_node_id),
    edgesFrom: group(ds.lineage_edges, (e) => e.from_node_id),
    evidenceById: new Map(ds.document_evidence.map((e) => [e.id, e])),
    depsFrom: group(ds.kpi_dependencies, (d) => d.kpi_id),
    depsTo: group(ds.kpi_dependencies, (d) => d.depends_on_kpi_id),
  };
}

// --------------------------------------------------------------------------- search

export function normalise(s: string): string {
  return s
    .toLowerCase()
    .replace(/[_\-]+/g, " ")
    .replace(/[^a-z0-9% ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function summarise(idx: GlossaryIndex, marketId: string): KpiSummary[] {
  const elementsByKpi = group(idx.ds.data_elements, (d) => d.kpi_id);
  return idx.ds.kpis
    .filter((k) => k.market_id === marketId)
    .map((k) => {
      const formulas = idx.formulasByKpi.get(k.id) ?? [];
      const extra = new Set<string>();
      for (const f of formulas) {
        for (const c of f.components) if (c.kind === "source_column") extra.add(c.text);
        if (f.formula_type === "source_field") extra.add(f.technical_formula);
        extra.add(f.source_system);
      }
      for (const d of elementsByKpi.get(k.id) ?? []) {
        extra.add(d.column_name);
        if (d.table_name) extra.add(d.table_name);
        if (d.mapping_value) extra.add(d.mapping_value);
      }
      const search = normalise(
        [k.search_text, k.display_name, k.key, k.category, ...k.aliases, ...k.abbreviations, ...extra].join(" "),
      );
      return {
        id: k.id,
        key: k.key,
        display_name: k.display_name,
        category: k.category,
        element_kind: k.element_kind,
        verification_status: k.verification_status,
        featured_label: k.featured_label,
        source_systems: k.source_systems,
        layers: k.layers,
        aliases: k.aliases.slice(0, 6),
        search,
        differs_by_source: k.differs_by_source,
      };
    });
}

/** Rank summaries for a query: exact name > prefix > all-terms contained. */
export function searchKpis(items: KpiSummary[], query: string, categories: string[] = []): KpiSummary[] {
  const q = normalise(query);
  const terms = q.split(" ").filter(Boolean);
  const catSet = new Set(categories);
  const scored: Array<[number, KpiSummary]> = [];
  for (const it of items) {
    if (catSet.size && !catSet.has(it.category)) continue;
    if (!terms.length) {
      scored.push([it.featured_label ? 3 : it.element_kind === "kpi" ? 2 : it.element_kind === "measure" ? 1 : 0, it]);
      continue;
    }
    if (!terms.every((t) => it.search.includes(t))) continue;
    const name = normalise(it.display_name);
    const key = normalise(it.key);
    const featured = normalise(it.featured_label ?? "");
    let score = 1;
    if (name === q || key === q || featured === q) score = 100;
    else if (name.startsWith(q) || key.startsWith(q) || featured.startsWith(q)) score = 50;
    else if (name.includes(q) || key.includes(q) || featured.includes(q)) score = 20;
    if (it.element_kind === "kpi") score += 2;
    scored.push([score, it]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].display_name.localeCompare(b[1].display_name));
  return scored.map(([, it]) => it);
}

// --------------------------------------------------------------------------- dependencies

export interface DependencyNode {
  kpi_id: string;
  display_name: string;
  key: string;
  category: string;
  systems: string[];
  relation: string;
  cycle: boolean;
  truncated: boolean;
  children: DependencyNode[];
}

/** Multi-level dependency tree. Cycles are cut and marked; depth is bounded. */
export function dependencyTree(idx: GlossaryIndex, kpiId: string, maxDepth = 6, view: LineageView = "ALL"): DependencyNode | null {
  const root = idx.kpiById.get(kpiId);
  if (!root) return null;
  const build = (id: string, path: Set<string>, depth: number, relation: string, systems: string[]): DependencyNode => {
    const k = idx.kpiById.get(id)!;
    const node: DependencyNode = {
      kpi_id: id,
      display_name: k?.display_name ?? id,
      key: k?.key ?? id,
      category: k?.category ?? "",
      systems,
      relation,
      cycle: false,
      truncated: false,
      children: [],
    };
    if (path.has(id)) {
      node.cycle = true;
      return node;
    }
    if (depth >= maxDepth) {
      node.truncated = (idx.depsFrom.get(id) ?? []).length > 0;
      return node;
    }
    const next = new Set(path).add(id);
    const byDep = new Map<string, { systems: Set<string>; relation: string }>();
    for (const d of idx.depsFrom.get(id) ?? []) {
      if (d.deprecated || d.layer === "glossary") continue;
      if (view !== "ALL" && d.source_system !== view) continue;
      if (!idx.kpiById.has(d.depends_on_kpi_id)) continue;
      const cur = byDep.get(d.depends_on_kpi_id) ?? { systems: new Set<string>(), relation: d.relation };
      cur.systems.add(d.source_system);
      if (d.relation !== "currency_conversion") cur.relation = d.relation;
      byDep.set(d.depends_on_kpi_id, cur);
    }
    node.children = [...byDep.entries()]
      .filter(([, v]) => v.relation !== "currency_conversion")
      .map(([dep, v]) => build(dep, next, depth + 1, v.relation, [...v.systems].sort()))
      .sort((a, b) => a.display_name.localeCompare(b.display_name));
    return node;
  };
  return build(kpiId, new Set(), 0, "root", root.source_systems);
}

export function usedBy(idx: GlossaryIndex, kpiId: string): Kpi[] {
  const ids = new Set(
    (idx.depsTo.get(kpiId) ?? []).filter((d) => !d.deprecated && d.layer !== "glossary").map((d) => d.kpi_id),
  );
  ids.delete(kpiId);
  return [...ids].map((id) => idx.kpiById.get(id)!).filter(Boolean).sort((a, b) => a.display_name.localeCompare(b.display_name));
}

// --------------------------------------------------------------------------- lineage

export interface LineageGraph {
  nodes: LineageNode[];
  edges: LineageEdge[];
  truncated: boolean;
}

/**
 * Upstream lineage for a KPI. Only edges of the selected source system are followed,
 * so VF and PROMAX transformation logic never get merged; "ALL" shows both paths side by side.
 */
export function upstreamLineage(idx: GlossaryIndex, kpiId: string, view: LineageView, maxNodes = 160): LineageGraph {
  const start = idx.ds.lineage_nodes.find((n) => n.node_type === "kpi" && n.kpi_id === kpiId);
  const empty: LineageGraph = { nodes: [], edges: [], truncated: false };
  if (!start) return empty;
  const nodes = new Map<string, LineageNode>([[start.id, start]]);
  const edges = new Map<string, LineageEdge>();
  const queue = [start.id];
  let truncated = false;
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of idx.edgesTo.get(id) ?? []) {
      if (view !== "ALL" && e.source_system !== view) continue;
      const src = idx.nodesById.get(e.from_node_id);
      if (!src) continue;
      // do not walk "through" another KPI's calculation chain beyond the gold/silver layers twice
      edges.set(e.id, e);
      if (!nodes.has(src.id)) {
        if (nodes.size >= maxNodes) {
          truncated = true;
          edges.delete(e.id);
          continue;
        }
        nodes.set(src.id, src);
        queue.push(src.id);
      }
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], truncated };
}

export const LAYER_ORDER = ["source", "transformation", "silver", "gold", "kpi"];

// --------------------------------------------------------------------------- KPI detail

export interface KpiDetail {
  kpi: Kpi;
  businessDefinitions: Dataset["kpi_definitions"];
  notes: Dataset["kpi_definitions"];
  formulas: KpiFormula[];
  dataElements: Dataset["data_elements"];
  dependsOn: Array<{ kpi: Kpi; systems: string[]; layers: string[] }>;
  usedBy: Kpi[];
  rules: BusinessRule[];
  steps: TransformationStep[];
  conflicts: Dataset["conflicts"];
  evidence: Evidence[];
  plainDefinition: { text: string; source: string | null; evidence_id: string | null };
  componentInfo: Record<string, { display_name: string; definition: string; status: string }>;
}

export function shortDefinition(idx: GlossaryIndex, kpiId: string): string {
  const def = idx.ds.kpi_definitions.find((d) => d.kpi_id === kpiId && d.level === "business");
  if (def) return def.text;
  const f = (idx.formulasByKpi.get(kpiId) ?? []).filter((x) => x.reading && !x.deprecated && x.layer !== "glossary").sort(formulaOrder)[0];
  if (f?.reading) return f.reading;
  const direct = (idx.formulasByKpi.get(kpiId) ?? []).filter((x) => x.business_formula && !x.deprecated).sort(formulaOrder)[0];
  return direct?.business_formula ?? PENDING_TEXT;
}

const STOP = new Set(["base", "promo", "total", "the", "and", "per", "unit", "lc", "usd", "of"]);

function termsFor(k: Kpi, formulas: KpiFormula[]): string[] {
  const terms = new Set<string>();
  for (const n of [k.display_name, ...k.aliases]) {
    const t = normalise(n);
    if (t.length >= 4 && !STOP.has(t)) terms.add(t);
  }
  for (const f of formulas) {
    if (f.formula_type === "source_field") terms.add(normalise(f.technical_formula));
    for (const c of f.components) if (c.kind === "source_column") terms.add(normalise(c.text));
  }
  return [...terms].filter((t) => t.length >= 4);
}

export function kpiDetail(idx: GlossaryIndex, kpiId: string): KpiDetail | null {
  const kpi = idx.kpiById.get(kpiId);
  if (!kpi) return null;
  const defs = idx.ds.kpi_definitions.filter((d) => d.kpi_id === kpiId);
  const formulas = (idx.formulasByKpi.get(kpiId) ?? []).slice().sort(formulaOrder);
  const deps = new Map<string, { systems: Set<string>; layers: Set<string> }>();
  for (const d of idx.depsFrom.get(kpiId) ?? []) {
    if (d.deprecated || d.relation === "currency_conversion") continue;
    const cur = deps.get(d.depends_on_kpi_id) ?? { systems: new Set(), layers: new Set() };
    cur.systems.add(d.source_system);
    cur.layers.add(d.layer);
    deps.set(d.depends_on_kpi_id, cur);
  }
  const terms = termsFor(kpi, formulas);
  const matches = (text: string) => {
    const t = normalise(text);
    return terms.some((term) => t.includes(term));
  };
  const rules = idx.ds.business_rules
    .filter((r) => r.market_id === kpi.market_id && r.rule_kind !== "lookup" && matches(`${r.rule_name} ${r.formula}`))
    .sort((a, b) => Number(a.status === "superseded") - Number(b.status === "superseded"));
  const steps = idx.ds.transformation_steps.filter((s) => s.market_id === kpi.market_id && matches(s.text));
  const conflictIds = new Set(formulas.map((f) => f.conflict_group).filter(Boolean));
  const conflicts = idx.ds.conflicts.filter((c) => c.kpi_id === kpiId || conflictIds.has(c.id));
  const evIds = new Set<string>();
  for (const f of formulas) if (f.evidence_id) evIds.add(f.evidence_id);
  for (const d of defs) if (d.evidence_id) evIds.add(d.evidence_id);
  const evidence = [...evIds].map((id) => idx.evidenceById.get(id)).filter((e): e is Evidence => Boolean(e));
  const business = defs.filter((d) => d.level === "business");
  const auCalc = formulas.find((f) => f.reading && !f.deprecated && ["silver", "gold", "transformation"].includes(f.layer));
  const plainDefinition = business[0]
    ? { text: business[0].text, source: business[0].source_label, evidence_id: business[0].evidence_id ?? null }
    : auCalc
      ? { text: auCalc.reading!, source: "Reading of the STTM formula (generated from the formula text, not a source definition)", evidence_id: auCalc.evidence_id ?? null }
      : { text: PENDING_TEXT, source: null, evidence_id: null };
  return {
    kpi,
    businessDefinitions: business,
    notes: defs.filter((d) => d.level === "note"),
    formulas,
    dataElements: idx.ds.data_elements.filter((d) => d.kpi_id === kpiId),
    dependsOn: [...deps.entries()]
      .map(([id, v]) => ({ kpi: idx.kpiById.get(id)!, systems: [...v.systems].sort(), layers: [...v.layers].sort() }))
      .filter((d) => d.kpi && d.kpi.id !== kpiId)
      .sort((a, b) => a.kpi.display_name.localeCompare(b.kpi.display_name)),
    usedBy: usedBy(idx, kpiId),
    rules,
    steps,
    conflicts,
    evidence,
    plainDefinition,
    componentInfo: Object.fromEntries(
      [...new Set(formulas.flatMap((f) => f.components.map((c) => c.kpi_id).filter((x): x is string => Boolean(x))))]
        .filter((id) => idx.kpiById.has(id))
        .map((id) => {
          const k = idx.kpiById.get(id)!;
          return [id, { display_name: k.display_name, definition: shortDefinition(idx, id), status: k.verification_status }];
        }),
    ),
  };
}

const LAYER_RANK: Record<string, number> = { gold: 0, silver: 1, transformation: 2, glossary: 3 };
const TYPE_RANK: Record<string, number> = {
  calculation: 0,
  derivation: 1,
  direct_mapping: 2,
  source_field: 3,
  constant: 4,
  dimension_mapping: 5,
  currency_conversion: 6,
  glossary_formula: 7,
  glossary_source_field: 8,
};

export function formulaOrder(a: KpiFormula, b: KpiFormula): number {
  return (
    Number(a.deprecated) - Number(b.deprecated) ||
    (TYPE_RANK[a.formula_type] ?? 9) - (TYPE_RANK[b.formula_type] ?? 9) ||
    (LAYER_RANK[a.layer] ?? 9) - (LAYER_RANK[b.layer] ?? 9) ||
    a.source_system.localeCompare(b.source_system) ||
    (a.variant ?? "").localeCompare(b.variant ?? "")
  );
}

/** Pick the formula shown as "the" business formula for a given source system. */
export function primaryFormula(formulas: KpiFormula[], system: string): KpiFormula | null {
  const usable = formulas.filter(
    (f) => f.source_system === system && !f.deprecated && f.formula_type !== "currency_conversion" && f.variant !== "USD",
  );
  const calc = usable.filter((f) => ["calculation", "derivation"].includes(f.formula_type));
  const pool = calc.length ? calc : usable;
  return pool.sort(formulaOrder)[0] ?? null;
}

// --------------------------------------------------------------------------- overview

export function overview(idx: GlossaryIndex, marketId: string) {
  const kpis = idx.ds.kpis.filter((k) => k.market_id === marketId);
  const byCategory: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const k of kpis) {
    byCategory[k.category] = (byCategory[k.category] ?? 0) + 1;
    byStatus[k.verification_status] = (byStatus[k.verification_status] ?? 0) + 1;
  }
  const edges = idx.ds.lineage_edges.filter((e) => e.market_id === marketId);
  return {
    market: marketId,
    generated_at: idx.ds.generated_at ?? null,
    counts: {
      total: kpis.length,
      kpis: kpis.filter((k) => k.element_kind === "kpi").length,
      measures: kpis.filter((k) => k.element_kind === "measure").length,
      technical: kpis.filter((k) => k.element_kind === "technical").length,
      formulas: idx.ds.kpi_formulas.length,
      lineage_edges: edges.length,
      lineage_vf: edges.filter((e) => e.source_system === "VF").length,
      lineage_promax: edges.filter((e) => e.source_system === "PROMAX").length,
      rules: idx.ds.business_rules.filter((r) => r.market_id === marketId).length,
      retailer_rules: idx.ds.business_rules.filter((r) => r.market_id === marketId && r.retailer_name !== "All retailers").length,
      activity_treatments: idx.ds.activity_treatments.filter((a) => a.market_id === marketId).length,
      documents: idx.ds.documents.filter((d) => d.market_id === marketId).length,
      conflicts: idx.ds.conflicts.filter((c) => c.market_id === marketId).length,
    },
    byCategory,
    byStatus,
    featured: kpis
      .filter((k) => k.featured_label)
      .map((k) => ({ id: k.id, label: k.featured_label!, display_name: k.display_name, category: k.category, status: k.verification_status })),
    conflicts: idx.ds.conflicts.filter((c) => c.market_id === marketId),
    retailers: idx.ds.retailers.filter((r) => r.market_id === marketId),
    documents: idx.ds.documents.filter((d) => d.market_id === marketId),
  };
}
