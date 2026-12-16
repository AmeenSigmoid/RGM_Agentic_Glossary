// Grounded retrieval for "Ask AI". Every fact carries the document / worksheet / row it
// came from, and the model is only ever given these facts.

import { buildIndex, GlossaryIndex, normalise, PENDING_TEXT } from "./glossary";
import type { Dataset, EvidenceRef } from "./types";

export interface Fact {
  id: string;
  kind: "definition" | "formula" | "rule" | "activity" | "step" | "conflict" | "lineage" | "field";
  kpi_id?: string;
  title: string;
  text: string;
  citation: EvidenceRef;
  boost?: number;
}

const ABBR: Record<string, string> = {
  nts: "net trade sales",
  gts: "gross trade sales",
  rsv: "retail sales value",
  gp: "gross profit",
  igp: "incremental gross profit",
  ints: "incremental net trade sales",
  ciw: "customer investment",
  roi: "return on investment",
  kroi: "k roi",
  croi: "c roi",
  kros: "k ros",
  cros: "c ros",
  cogs: "cost of goods sold",
};

function cite(r: EvidenceRef): EvidenceRef {
  return { evidence_id: r.evidence_id, document_name: r.document_name, worksheet: r.worksheet, row_number: r.row_number };
}

export function buildFacts(ds: Dataset, marketId: string): Fact[] {
  const facts: Fact[] = [];
  const kpis = new Map(ds.kpis.filter((k) => k.market_id === marketId).map((k) => [k.id, k]));
  for (const d of ds.kpi_definitions) {
    const k = kpis.get(d.kpi_id);
    if (!k) continue;
    facts.push({
      id: d.id,
      kind: "definition",
      kpi_id: k.id,
      title: `${k.display_name} (${k.key}) — ${d.level === "business" ? "definition" : "note"}`,
      text: `${d.text} [source: ${d.source_label}]`,
      citation: cite(d),
    });
  }
  for (const f of ds.kpi_formulas) {
    const k = kpis.get(f.kpi_id);
    if (!k || f.formula_type === "currency_conversion") continue;
    const where = `${f.source_system}${f.layer ? `, ${f.layer} layer` : ""}${f.block ? `, ${f.block}` : ""}${f.variant ? `, ${f.variant}` : ""}${f.deprecated ? ", superseded sheet" : ""}`;
    facts.push({
      id: f.id,
      kind: "formula",
      kpi_id: k.id,
      title: `${k.display_name} (${k.key}) — ${f.formula_type.replace(/_/g, " ")} [${where}]`,
      text:
        `Technical expression (exact STTM text): ${f.technical_formula}` +
        (f.business_formula ? ` | Business form: ${f.business_formula}` : "") +
        (f.note ? ` | Note: ${f.note}` : "") +
        (f.components.length
          ? ` | Uses: ${f.components.map((c) => c.display_name ?? c.text).join(", ")}`
          : ""),
      citation: cite(f),
    });
  }
  for (const k of kpis.values()) {
    if (k.verification_status === "pending") {
      facts.push({
        id: `pending-${k.id}`,
        kind: "field",
        kpi_id: k.id,
        title: `${k.display_name} (${k.key})`,
        text: `${PENDING_TEXT} ${k.status_note ?? ""}`.trim(),
        citation: {},
      });
    }
  }
  for (const r of ds.business_rules.filter((x) => x.market_id === marketId)) {
    facts.push({
      id: r.id,
      kind: "rule",
      title: `Business rule — ${r.rule_name} (${r.retailer_name}, ${r.source_system}${r.status === "superseded" ? ", superseded" : ""})`,
      text:
        `${r.formula}` +
        (r.rule_value ? ` | Value: ${r.rule_value}` : "") +
        (r.effective_date_text ? ` | Effective: ${r.effective_date_text}` : "") +
        (r.conflict_note ? ` | CONFLICT: ${r.conflict_note}` : ""),
      citation: cite(r),
      boost: r.rule_kind === "retailer_rule" ? 1.5 : r.status === "superseded" ? 0.6 : 1,
    });
  }
  for (const a of ds.activity_treatments.filter((x) => x.market_id === marketId)) {
    facts.push({
      id: a.id,
      kind: "activity",
      title: `VF activity treatment — ${a.activity_name}`,
      text: `Activity "${a.activity_name}" is classified as ${a.treatment}.${a.conflict_note ? ` ${a.conflict_note}` : ""}${a.related_note ? ` ${a.related_note}` : ""}`,
      citation: cite(a),
    });
  }
  for (const s of ds.transformation_steps.filter((x) => x.market_id === marketId)) {
    facts.push({
      id: s.id,
      kind: "step",
      title: `${s.source_system} transformation ${s.step_label}${s.context ? ` (${s.context})` : ""}${s.deprecated ? " — superseded sheet" : ""}`,
      text: s.text.slice(0, 1200),
      citation: cite(s),
      boost: s.deprecated ? 0.5 : 1,
    });
  }
  for (const c of ds.conflicts.filter((x) => x.market_id === marketId)) {
    const first = (c.items[0] ?? {}) as EvidenceRef;
    facts.push({ id: c.id, kind: "conflict", kpi_id: c.kpi_id ?? undefined, title: `Conflict — ${c.subject}`, text: c.description, citation: cite(first) });
  }
  return facts;
}

function tokens(s: string): string[] {
  const base = normalise(s).split(" ").filter((t) => t.length > 1);
  const out: string[] = [];
  for (const t of base) {
    out.push(t);
    const exp = ABBR[t.replace(/-/g, "")];
    if (exp) out.push(...exp.split(" "));
  }
  return out;
}

const QUESTION_STOP = new Set([
  "what", "is", "the", "how", "does", "do", "show", "me", "all", "of", "in", "for", "a", "an", "to", "and", "explain",
  "which", "are", "apply", "applies", "between", "difference", "calculated", "fields", "field", "contributing", "source",
  "target", "lineage", "australia", "au", "about", "tell",
]);

/** Find KPIs explicitly named in the question (by display name, key or alias). */
export function mentionedKpis(idx: GlossaryIndex, question: string, marketId: string): string[] {
  const q = ` ${normalise(question)} `;
  const hits: Array<[number, string]> = [];
  for (const k of idx.ds.kpis) {
    if (k.market_id !== marketId) continue;
    const names = [k.display_name, k.key, k.featured_label ?? "", ...k.aliases].map(normalise).filter((n) => n.length >= 3);
    let best = 0;
    for (const n of names) if (q.includes(` ${n} `)) best = Math.max(best, n.length);
    if (best) hits.push([best, k.id]);
  }
  hits.sort((a, b) => b[0] - a[0]);
  // keep only the longest matches (avoid "NTS" swamping "Incremental NTS")
  const top = hits.length ? hits[0][0] : 0;
  return hits.filter(([len]) => len >= Math.min(top, 6)).slice(0, 4).map(([, id]) => id);
}

export function retrieve(ds: Dataset, question: string, marketId: string, limit = 14, facts?: Fact[], idx?: GlossaryIndex): Fact[] {
  const index = idx ?? buildIndex(ds);
  const all = facts ?? buildFacts(ds, marketId);
  const qTokens = tokens(question).filter((t) => !QUESTION_STOP.has(t));
  const named = new Set(mentionedKpis(index, question, marketId));
  const related = new Set<string>();
  for (const id of named) for (const d of index.depsFrom.get(id) ?? []) if (!d.deprecated) related.add(d.depends_on_kpi_id);
  const df = new Map<string, number>();
  const docs = all.map((f) => new Set(tokens(`${f.title} ${f.text}`)));
  for (const s of docs) for (const t of s) df.set(t, (df.get(t) ?? 0) + 1);
  const n = all.length || 1;
  const scored = all.map((f, i) => {
    let score = 0;
    for (const t of qTokens) if (docs[i].has(t)) score += Math.log(1 + n / (df.get(t) ?? 1));
    if (f.kpi_id && named.has(f.kpi_id)) score += 25 + (f.kind === "formula" ? 4 : 0) + (f.kind === "definition" ? 3 : 0);
    else if (f.kpi_id && related.has(f.kpi_id)) score += 6;
    if (/woolworths|coles/i.test(question) && f.kind === "rule" && new RegExp(question.match(/woolworths|coles/i)![0], "i").test(f.title)) score += 10;
    if (/activity|treatment|merge|exclude|terms/i.test(question) && f.kind === "activity") score += 4;
    if (/\bvf\b|promax/i.test(question) && (f.kind === "step" || f.kind === "formula")) score += 1;
    return [score * (f.boost ?? 1), f] as const;
  });
  return scored
    .filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit)
    .map(([, f]) => f);
}

export function formatCitation(c: EvidenceRef): string {
  if (!c.document_name) return "no source row";
  return `${c.document_name} › ${c.worksheet ?? "?"}${c.row_number ? ` › row ${c.row_number}` : ""}`;
}
