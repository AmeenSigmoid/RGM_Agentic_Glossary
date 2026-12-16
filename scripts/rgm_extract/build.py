"""Cross-document build: turn parsed workbooks into the glossary dataset
(KPIs, formulas, dependencies, lineage, business rules, activity treatments,
conflicts and an extraction report).

The output is a dict of table-name -> list of rows that matches the Supabase
schema one-to-one, so the same JSON can be served locally or loaded into the
database.
"""
from __future__ import annotations

import json
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Optional

from .formula import ConceptIndex, business_rewrite, is_single_identifier, parse_formula, verbalise
from .models import ColumnMapping, IntermediateField, ParsedDocument
from .utils import (
    compact,
    concept_key,
    currency_of,
    dedupe,
    find_dates,
    find_tables,
    first_line,
    is_placeholder,
    phrase,
    prettify,
    stable_id,
)

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CONFIG_DIR = os.path.join(ROOT, "config")
PENDING = "Definition pending source validation."

CATEGORY_RULES: list[tuple[str, str]] = [
    ("Returns", r"(^|_)(ROI|ROS|NTS_ROI|ROI_NSV)(_|$)|EFFECTIVENESS"),
    ("Pricing", r"CONSUMER_DISCOUNT|PRICE"),
    ("Profitability", r"GROSS_PROFIT|(^|_)I?GP(_|$)|COGS|MARGIN|MARKUP|RM_IMPACT|GP_IMPACT"),
    ("Promotional Investment", r"SPEND|INVESTMENT|(^|_)BME(_|$)|FWB|MEDIA|LUMP_SUM|INC_EVENT|DEFERRED|SCAN_FUNDING|REDEMPTION|DISCOUNT_DETAIL|TERMS|LONG_TERM"),
    ("Customer Economics", r"CIW|DISCOUNT|CANNIBALI"),
    ("Volume", r"UNITS|QTY|QUANTITY|UPLIFT|LIFT|VOLUME"),
    ("Sales", r"SALES|(^|_)I?NTS(_|$)|(^|_)GTS(_|$)|(^|_)RSV(_|$)|REVENUE|(^|_)I?VC(_|$)|RETAIL_VALUE"),
]
MEASURE_TYPES = {"double", "decimal", "float"}
MEASURE_WORDS = re.compile(
    r"(?i)units|price|rsv|gts|nts|ciw|cogs|profit|spend|sales|roi|ros|margin|rate|deal|funding|uplift|lift|"
    r"discount|terms|investment|qty|quantity|impact|markup|cannibali|redemption|value"
)
NON_MEASURE = re.compile(r"(?i)(^|_)(id|pk|code|name|date|flag|status|type|key|number|year|month|week)(_|$)")

RULE_TOPICS: list[tuple[str, str]] = [
    ("Base CIW rate", r"base[_ ]?ciw|ciw rate"),
    ("Tax treatment", r"\btax"),
    ("COGS", r"\bcogs\b"),
    ("Commission", r"commission"),
    ("Deferred deals", r"deferred"),
    ("Promotion overlap", r"overlap"),
    ("Activity / promo treatment", r"treatment|\bmerge\b|exclude|primary promotion|secondary promo"),
    ("Retailer margin", r"margin"),
    ("Discount calculation", r"discount"),
    ("Investment treatment", r"spend|investment|terms|redemption|\bciw\b"),
    ("GTS adjustment", r"0\.96|\b4%|\bgts\b"),
    ("List price", r"list price"),
    ("Planned quantity", r"planned\s*(qty|quantity)|apportion"),
    ("Baseline", r"baseline"),
    ("Promotion status", r"status"),
    ("Customer filter", r"cust_no|sales_grp_desc|customer\s*="),
    ("POS actuals", r"\bpos\b"),
    ("Data quality filter", r"remove|filter|exclude"),
]


def _load_config() -> tuple[dict, dict]:
    with open(os.path.join(CONFIG_DIR, "markets.json")) as fh:
        markets = json.load(fh)
    with open(os.path.join(CONFIG_DIR, "featured_kpis.json")) as fh:
        featured = json.load(fh)
    return markets, featured


def categorise(key: str, is_measure: bool) -> str:
    if not is_measure:
        return "Technical Fields"
    for cat, rx in CATEGORY_RULES:
        if re.search(rx, key):
            return cat
    return "Other Measures"


def topics_for(text: str) -> list[str]:
    t = text.lower()
    return [name for name, rx in RULE_TOPICS if re.search(rx, t)]


VALUE_RE = re.compile(r"(?<![\w.])(\d+(?:\.\d+)?\s?%|0\.\d+|±\s?\d+\s?days?|≥\s?\d+%)", re.I)


def values_in(text: str) -> list[str]:
    return dedupe(v.replace(" ", "") for v in VALUE_RE.findall(text))


# =========================================================================== builder


class DatasetBuilder:
    def __init__(self, docs: list[ParsedDocument], market_id: str = "AU",
                 previous_docs: Optional[list[ParsedDocument]] = None):
        self.docs = docs
        self.market_id = market_id
        self.prev = previous_docs or []
        self.markets_cfg, self.featured_cfg = _load_config()
        self.t: dict[str, list[dict[str, Any]]] = defaultdict(list)
        self.concepts: dict[str, dict[str, Any]] = {}
        self.index = ConceptIndex()
        self.label_map: dict[tuple[str, str], str] = {}  # (doc_id, label phrase) -> concept key
        self.conflicts: list[dict[str, Any]] = []
        self.duplicates: list[dict[str, Any]] = []
        self.unresolved: list[dict[str, Any]] = []
        self.ev_by_id = {e.id: e for d in docs for e in d.evidence}
        self._rule_ids: set[str] = set()
        self.doc_by_id = {d.document_id: d for d in docs}

    # ------------------------------------------------------------------ helpers
    def kpi_id(self, key: str) -> str:
        return stable_id("kpi", self.market_id, key)

    def ensure(self, key: str, origin: str) -> dict[str, Any]:
        c = self.concepts.get(key)
        if c is None:
            c = self.concepts[key] = {
                "key": key, "names": [], "labels": [], "glossary_names": [], "types": set(), "layers": set(),
                "systems": set(), "origins": set(), "deprecated_only": True, "elements": [],
            }
            self.index.add_key(key)
        c["origins"].add(origin)
        return c

    def evidence_ref(self, evidence_id: str) -> dict[str, Any]:
        e = self.ev_by_id.get(evidence_id)
        if not e:
            return {"evidence_id": evidence_id}
        return {"evidence_id": e.id, "document_name": e.document_name, "worksheet": e.worksheet,
                "row_number": e.row_number}

    # ------------------------------------------------------------------ build
    def build(self) -> dict[str, Any]:
        self._markets_and_docs()
        self._register_concepts()
        self._formulas_and_dependencies()
        self._definitions()
        self._lineage()
        self._steps()
        self._rules()
        self._activity_treatments()
        self._duplicates_and_conflicts()
        self._finalise_kpis()
        self._evidence()
        report = self._report()
        out = {k: v for k, v in self.t.items()}
        out["conflicts"] = self.conflicts
        out["extraction_report"] = report
        out["generated_at"] = datetime.now(timezone.utc).isoformat()
        return out

    # ------------------------------------------------------------------ markets / docs
    def _markets_and_docs(self) -> None:
        for m in self.markets_cfg["markets"]:
            self.t["markets"].append({"id": m["id"], "name": m["name"], "currency": m["currency"],
                                      "is_active": m["active"] or m["id"] == self.market_id})
        for d in self.docs:
            self.t["documents"].append({
                "id": d.document_id, "market_id": d.market_id, "file_name": d.file_name,
                "document_type": d.document_type, "source_system": d.source_system,
                "current_version_id": d.document_version_id,
            })
            counts = {
                "worksheets": len(d.sheets), "rows": len(d.evidence),
                "column_mappings": len(d.column_mappings), "intermediate_fields": len(d.intermediate_fields),
                "glossary_entries": len(d.glossary_entries), "transformation_steps": len(d.transformation_steps),
                "activity_treatments": len(d.activity_rows), "lookups": len(d.lookups),
                "star_schema": len(d.star_schema),
            }
            self.t["document_versions"].append({
                "id": d.document_version_id, "document_id": d.document_id, "sha256": d.sha256,
                "file_name": d.file_name, "status": "completed",
                "sheets": [s.model_dump() for s in d.sheets], "counts": counts, "errors": d.errors,
                "mappings_count": counts["column_mappings"] + counts["intermediate_fields"] + counts["star_schema"],
            })

    # ------------------------------------------------------------------ concepts
    def _register_concepts(self) -> None:
        # 1. silver / gold columns
        for d in self.docs:
            for m in d.column_mappings:
                key = concept_key(m.target_column)
                if not key:
                    continue
                c = self.ensure(key, m.layer)
                c["names"].append(m.target_column)
                if m.data_type:
                    c["types"].add(m.data_type.lower())
                c["layers"].add(m.layer)
                c["systems"].add(m.source_system)
                c["deprecated_only"] &= m.deprecated_sheet
        # 2. intermediate labels: alias to the silver column that maps from them (if exactly one)
        for d in self.docs:
            silver_by_label: dict[str, set[str]] = defaultdict(set)
            for m in d.column_mappings:
                if m.layer == "silver" and m.mapping_value and not is_placeholder(m.mapping_value):
                    silver_by_label[phrase(m.mapping_value)].add(concept_key(m.target_column))
            for f in sorted(d.intermediate_fields, key=lambda x: x.deprecated_sheet):
                p = phrase(f.field_label)
                if (d.document_id, p) in self.label_map:
                    key = self.label_map[(d.document_id, p)]
                    c = self.ensure(key, "intermediate")
                    c["labels"].append(f.field_label)
                    c["systems"].add(f.source_system)
                    c["deprecated_only"] &= f.deprecated_sheet
                    continue
                targets = silver_by_label.get(p, set())
                key = next(iter(targets)) if len(targets) == 1 else concept_key(f.field_label, keep_parens=True)
                if not key:
                    continue
                self.label_map[(d.document_id, p)] = key
                c = self.ensure(key, "intermediate")
                c["labels"].append(f.field_label)
                c["layers"].add("transformation")
                c["systems"].add(f.source_system)
                c["deprecated_only"] &= f.deprecated_sheet
                self.index.add_phrase(f.field_label, key, priority=3 if f.deprecated_sheet else 0)
        # 3. global glossary
        for d in self.docs:
            for g in d.glossary_entries:
                key = concept_key(g.target_column)
                if not key:
                    continue
                c = self.ensure(key, "glossary")
                c["glossary_names"].append(g.target_column)
                if g.data_type:
                    c["types"].add(g.data_type.lower())
                c["layers"].add("glossary")
                c["deprecated_only"] = False if "glossary" in c["origins"] and len(c["origins"]) == 1 else c["deprecated_only"]
                self.index.add_phrase(g.target_column, key)
        # 4. star-schema dimension attributes and sample-table headers
        for d in self.docs:
            for s in d.star_schema:
                for col in filter(None, [s.target_column, s.source_column]):
                    key = concept_key(col)
                    if key and key not in self.concepts:
                        c = self.ensure(key, "star_schema")
                        c["names"].append(col)
                        c["layers"].add("gold")
                        c["deprecated_only"] = False
                    break
            for e in d.evidence:
                if e.sheet_kind == "sample_table":
                    layer = "gold" if "gold" in e.worksheet.lower() else "silver"
                    for v in e.cells.values():
                        key = concept_key(str(v))
                        if key and key not in self.concepts:
                            c = self.ensure(key, "sample_table")
                            c["names"].append(str(v))
                            c["layers"].add(layer)
                            c["deprecated_only"] = False
        # 5. phrase index for display labels of column names
        for key, c in self.concepts.items():
            for n in c["names"]:
                self.index.add_phrase(n, key)

    # ------------------------------------------------------------------ display names
    def display_name(self, key: str) -> str:
        c = self.concepts[key]
        g = [n for n in c["glossary_names"] if "-" in n]
        if g:
            return g[0]
        labels = [l for l in c["labels"] if l.strip() and not re.fullmatch(r"[a-z_]+", l)]
        if labels:
            return Counter(labels).most_common(1)[0][0].strip()
        if c["glossary_names"]:
            return prettify(c["glossary_names"][0].rstrip("_"))
        name = c["names"][0] if c["names"] else key
        base = re.sub(r"_(LC|USD)$", "", name.strip(), flags=re.I)
        return prettify(base)

    # ------------------------------------------------------------------ formulas
    def _add_formula(self, key: str, *, system: str, layer: str, variant: Optional[str], block: Optional[str],
                     ftype: str, technical: str, evidence_id: str, identifiers_are_sources: bool,
                     deprecated: bool, hidden: bool = False, note: Optional[str] = None) -> dict[str, Any]:
        pf = parse_formula(technical, self.index, identifiers_are_sources, self_key=key)
        fid = stable_id("f", self.market_id, key, evidence_id, block or "", ftype)
        row = {
            "id": fid, "kpi_id": self.kpi_id(key), "source_system": system, "layer": layer, "variant": variant,
            "block": block, "formula_type": ftype, "technical_formula": technical,
            "business_formula": None, "reading": None,
            "components": [c.__dict__ for c in pf.components], "unresolved": pf.unresolved,
            "deprecated": deprecated, "hidden_sheet": hidden, "note": note, **self.evidence_ref(evidence_id),
        }
        self.t["kpi_formulas"].append(row)
        if pf.unresolved and ftype == "calculation" and layer in ("silver", "gold"):
            self.unresolved.append({"kpi_key": key, "formula": technical, "terms": pf.unresolved,
                                    **self.evidence_ref(evidence_id)})
        for comp in pf.components:
            if comp.kind == "concept" and comp.concept_key and comp.concept_key != key:
                self.t["kpi_dependencies"].append({
                    "id": stable_id("dep", fid, comp.concept_key),
                    "kpi_id": self.kpi_id(key), "depends_on_kpi_id": self.kpi_id(comp.concept_key),
                    "source_system": system, "layer": layer,
                    "relation": "currency_conversion" if ftype == "currency_conversion" else "formula",
                    "formula_id": fid, "approximate_match": comp.approximate, "deprecated": deprecated,
                    **self.evidence_ref(evidence_id),
                })
        return row

    def _formulas_and_dependencies(self) -> None:
        for d in self.docs:
            for m in d.column_mappings:
                key = concept_key(m.target_column)
                if not key:
                    continue
                variant = currency_of(m.target_column)
                mv, cm = (m.mapping_value or "").strip(), (m.comment or "").strip()
                self.t["data_elements"].append({
                    "id": stable_id("de", m.id), "kpi_id": self.kpi_id(key), "market_id": self.market_id,
                    "source_system": m.source_system, "layer": m.layer, "column_name": m.target_column,
                    "table_name": None, "data_type": m.data_type, "mapping_value": m.mapping_value,
                    "comment": m.comment, "notes": {**m.extra_notes, **m.flags}, "document_id": m.document_id,
                    "document_version_id": d.document_version_id, "deprecated": m.deprecated_sheet,
                    **self.evidence_ref(m.evidence_id),
                })
                common = dict(system=m.source_system, layer=m.layer, variant=variant, block=None,
                              evidence_id=m.evidence_id, deprecated=m.deprecated_sheet)
                if re.search(r"(?i)currency conversion", cm):
                    lc = re.sub(r"_USD$", "_LC", m.target_column)
                    self._add_formula(key, ftype="currency_conversion", technical=cm,
                                      identifiers_are_sources=False, note=f"USD value derived from {lc}", **common)
                elif mv.lower() in ("calculated", "derived") and not is_placeholder(cm):
                    ftype = "calculation" if re.search(r"[+\-*/÷()]|case when", cm, re.I) else "derivation"
                    self._add_formula(key, ftype=ftype, technical=cm, identifiers_are_sources=False, **common)
                elif re.search(r"(?i)^calculated$", mv) and not is_placeholder(mv) and re.search(r"[+\-*/÷]", mv):
                    self._add_formula(key, ftype="calculation", technical=mv, identifiers_are_sources=False, **common)
                elif mv and not is_placeholder(mv) and mv.lower() not in ("calculated", "derived"):
                    if re.search(r"[+\-*/÷]", mv) and not mv.startswith('"'):
                        self._add_formula(key, ftype="calculation", technical=mv, identifiers_are_sources=False, **common)
                    else:
                        ftype = "constant" if re.fullmatch(r"[\"'].*[\"']?|.*'$", mv) else "direct_mapping"
                        self._add_formula(key, ftype=ftype, technical=mv, identifiers_are_sources=False,
                                          note=None if is_placeholder(cm) else cm, **common)
            for f in d.intermediate_fields:
                key = self.label_map.get((d.document_id, phrase(f.field_label)))
                if not key or not f.source_expression:
                    continue
                expr = f.source_expression
                ftype = "source_field" if is_single_identifier(expr) else "calculation"
                self._add_formula(key, system=f.source_system, layer="transformation", variant=None,
                                  block=f.block, ftype=ftype, technical=expr, evidence_id=f.evidence_id,
                                  identifiers_are_sources=True, deprecated=f.deprecated_sheet,
                                  hidden=f.hidden_sheet, note=f.comment)
            for st in d.star_schema:
                col = st.target_column or st.source_column
                key = concept_key(col)
                if not key:
                    continue
                self.t["data_elements"].append({
                    "id": stable_id("de", st.id), "kpi_id": self.kpi_id(key), "market_id": self.market_id,
                    "source_system": d.source_system, "layer": "gold", "column_name": col,
                    "table_name": st.source_table, "data_type": None, "mapping_value": st.source_column,
                    "comment": "Star schema mapping", "notes": {}, "document_id": d.document_id,
                    "document_version_id": d.document_version_id, "deprecated": False,
                    **self.evidence_ref(st.evidence_id),
                })
                self._add_formula(key, system=d.source_system, layer="gold", variant=None, block=None,
                                  ftype="dimension_mapping", technical=f"{st.source_table}.{st.source_column}",
                                  evidence_id=st.evidence_id, identifiers_are_sources=True, deprecated=False,
                                  note=f"Star schema: {st.source_column} -> {col}")
            for g in d.glossary_entries:
                key = concept_key(g.target_column)
                for label, val in g.source_values.items():
                    if is_placeholder(val):
                        continue
                    ftype = "glossary_formula" if re.search(r"[+\-*/÷]|\bsum\s*\(", val, re.I) else "glossary_source_field"
                    self._add_formula(key, system="GLOBAL", layer="glossary", variant=None, block=label,
                                      ftype=ftype, technical=val, evidence_id=g.evidence_id,
                                      identifiers_are_sources=False, deprecated=False)
        # business-friendly rewrites now that every concept is known
        names = {k: self.display_name(k) for k in self.concepts}
        for f in self.t["kpi_formulas"]:
            from .formula import ParsedFormula, Component

            pf = ParsedFormula(text=f["technical_formula"], components=[Component(**c) for c in f["components"]])
            if f["formula_type"] in ("calculation", "glossary_formula", "derivation"):
                f["business_formula"] = business_rewrite(f["technical_formula"], pf, names)
                f["reading"] = "Calculated as " + verbalise(f["business_formula"]) + "."
            elif f["formula_type"] == "direct_mapping":
                tgt = next((c for c in f["components"] if c["kind"] == "concept"), None)
                label = names.get(tgt["concept_key"]) if tgt else f["technical_formula"]
                f["business_formula"] = f"Taken directly from {label}"
            elif f["formula_type"] == "source_field":
                f["business_formula"] = f"Read from source field {f['technical_formula']}"
            elif f["formula_type"] == "constant":
                f["business_formula"] = f"Fixed value {f['technical_formula']}"
            elif f["formula_type"] == "currency_conversion":
                f["business_formula"] = "Local-currency value converted to USD"
            elif f["formula_type"] == "dimension_mapping":
                f["business_formula"] = f"Dimension attribute looked up from {f['technical_formula']}"
            elif f["formula_type"] == "glossary_source_field":
                f["business_formula"] = f"Source field: {f['technical_formula']}"
            for c in f["components"]:
                if c.get("concept_key"):
                    c["display_name"] = names.get(c["concept_key"], c["concept_key"])
                    c["kpi_id"] = self.kpi_id(c["concept_key"])

    # ------------------------------------------------------------------ definitions
    def _definitions(self) -> None:
        for d in self.docs:
            for g in d.glossary_entries:
                if g.definition and not is_placeholder(g.definition) and g.definition.lower() != "placeholder":
                    key = concept_key(g.target_column)
                    self.t["kpi_definitions"].append({
                        "id": stable_id("def", g.id), "kpi_id": self.kpi_id(key), "level": "business",
                        "text": g.definition, "source_label": "Glossary (global promo fact table definition)",
                        "source_system": "GLOBAL", **self.evidence_ref(g.evidence_id),
                    })
            for m in d.column_mappings:
                key = concept_key(m.target_column)
                cm = (m.comment or "").strip()
                prose = cm and not is_placeholder(cm) and not re.search(r"[+\-*/÷]", cm) \
                    and not re.search(r"(?i)currency conversion", cm) and (m.mapping_value or "").lower() not in ("calculated",)
                notes = []
                if prose:
                    notes.append(cm)
                for label, val in {**m.extra_notes, **m.flags}.items():
                    notes.append(f"{label}: {val}")
                for n in notes:
                    self.t["kpi_definitions"].append({
                        "id": stable_id("note", m.id, n), "kpi_id": self.kpi_id(key), "level": "note",
                        "text": n, "source_label": f"{m.layer.title()} STTM note ({m.source_system})",
                        "source_system": m.source_system, **self.evidence_ref(m.evidence_id),
                    })
            for f in d.intermediate_fields:
                key = self.label_map.get((d.document_id, phrase(f.field_label)))
                if key and f.comment and not is_placeholder(f.comment):
                    self.t["kpi_definitions"].append({
                        "id": stable_id("note", f.id), "kpi_id": self.kpi_id(key), "level": "note",
                        "text": f.comment, "source_label": f"Intermediate STTM note ({f.source_system}, {f.block})",
                        "source_system": f.source_system, **self.evidence_ref(f.evidence_id),
                    })

    # ------------------------------------------------------------------ lineage
    def _node(self, node_id: str, **kw: Any) -> dict[str, Any]:
        existing = self._nodes.get(node_id)
        if existing:
            for dfn in kw.get("details", {}).get("definitions", []):
                existing["details"].setdefault("definitions", []).append(dfn)
            return existing
        row = {"id": node_id, "market_id": self.market_id, "details": {}, **kw}
        row.setdefault("details", {})
        self._nodes[node_id] = row
        return row

    def _edge(self, a: str, b: str, system: str, relation: str, transformation: Optional[str],
              evidence_id: Optional[str]) -> None:
        if a == b:
            return
        eid = stable_id("edge", a, b, system, relation)
        if eid in self._edges:
            return
        self._edges[eid] = {"id": eid, "market_id": self.market_id, "from_node_id": a, "to_node_id": b,
                            "source_system": system, "relation": relation, "transformation": transformation,
                            **(self.evidence_ref(evidence_id) if evidence_id else {})}

    def _gold_table(self) -> Optional[dict[str, Any]]:
        gold_cols = {m.target_column.upper() for d in self.docs for m in d.column_mappings if m.layer == "gold"}
        best = None
        for d in self.docs:
            by_table: dict[str, list] = defaultdict(list)
            for s in d.star_schema:
                by_table[s.source_table].append(s)
            for table, rows in by_table.items():
                cols = {r.source_column.upper() for r in rows}
                overlap = len(cols & gold_cols) / max(1, len(cols))
                if overlap > 0.6 and len(cols) > 20 and (best is None or overlap > best["overlap"]):
                    best = {"table": table, "overlap": overlap, **self.evidence_ref(rows[0].evidence_id)}
        return best

    def _source_table_for(self, d: ParsedDocument, system: str, text: str = "") -> tuple[str, Optional[str]]:
        tables = find_tables(text)
        if tables:
            return tables[0], "Named in the STTM comment"
        for p in d.primary_source_tables:
            if p["source_system"] == system:
                return p["table"], f"Primary {system} source table ({p['worksheet']} row {p['row_number']})"
        for dd in self.docs:
            for p in dd.primary_source_tables:
                if p["source_system"] == system:
                    return p["table"], f"Primary {system} source table ({dd.file_name}, {p['worksheet']} row {p['row_number']})"
        return "Source table not named in STTM", None

    def _lineage(self) -> None:
        self._nodes: dict[str, dict[str, Any]] = {}
        self._edges: dict[str, dict[str, Any]] = {}
        names = {k: self.display_name(k) for k in self.concepts}
        gold_table = self._gold_table()
        gold_table_name = gold_table["table"] if gold_table else "Gold layer (table not named in STTM)"
        silver_table_name = "Silver layer (table not named in STTM)"
        silver_node: dict[tuple[str, Optional[str]], str] = {}  # (concept, variant) -> node
        gold_node: dict[tuple[str, Optional[str]], str] = {}
        col_node: dict[tuple[str, str], str] = {}  # (layer, column upper) -> node

        # silver + gold nodes (shared between systems), with per-system definitions
        for d in self.docs:
            for m in d.column_mappings:
                key = concept_key(m.target_column)
                if not key:
                    continue
                nid = stable_id("ln", self.market_id, m.layer, m.target_column.upper())
                dfn = {"source_system": m.source_system, "mapping": m.mapping_value, "comment": m.comment,
                       "deprecated": m.deprecated_sheet, **self.evidence_ref(m.evidence_id)}
                self._node(nid, node_type=m.layer, layer=m.layer, source_system=None,
                           label=m.target_column, source_table=None, source_column=None,
                           target_table=gold_table_name if m.layer == "gold" else silver_table_name,
                           target_column=m.target_column, transformation=None, kpi_id=self.kpi_id(key),
                           evidence_id=m.evidence_id, details={"definitions": [dfn]})
                variant = currency_of(m.target_column)
                (gold_node if m.layer == "gold" else silver_node).setdefault((key, variant), nid)
                col_node[(m.layer, m.target_column.upper())] = nid

        # transformation (intermediate) nodes and source columns
        trn_by_label: dict[tuple[str, str, str, str], str] = {}  # (doc, sheet, block, label phrase)
        for d in self.docs:
            for f in d.intermediate_fields:
                if f.deprecated_sheet:
                    continue
                key = self.label_map.get((d.document_id, phrase(f.field_label)))
                nid = stable_id("ln", self.market_id, "trn", f.id)
                self._node(nid, node_type="transformation", layer="transformation", source_system=f.source_system,
                           label=f.field_label, source_table=None, source_column=None,
                           target_table=f"{f.worksheet} ({f.block})", target_column=f.field_label,
                           transformation=f.source_expression, kpi_id=self.kpi_id(key) if key else None,
                           evidence_id=f.evidence_id,
                           details={"block": f.block, "grain": f.grain, "comment": f.comment,
                                    "hidden_sheet": f.hidden_sheet, **self.evidence_ref(f.evidence_id)})
                trn_by_label[(d.document_id, f.worksheet, f.block, phrase(f.field_label))] = nid

        def find_trn(d: ParsedDocument, f: IntermediateField, label_phrase: str) -> Optional[str]:
            same = trn_by_label.get((d.document_id, f.worksheet, f.block, label_phrase))
            if same:
                return same
            # other intermediate sheets of the same document and block (promo-level before week-level)
            cands = [(k, v) for k, v in trn_by_label.items()
                     if k[0] == d.document_id and k[2] == f.block and k[3] == label_phrase and k[1] != f.worksheet]
            cands.sort(key=lambda kv: ("week" in kv[0][1].lower(), kv[0][1]))
            return cands[0][1] if cands else None

        for d in self.docs:
            for f in d.intermediate_fields:
                if f.deprecated_sheet or not f.source_expression:
                    continue
                nid = stable_id("ln", self.market_id, "trn", f.id)
                pf = parse_formula(f.source_expression, self.index, True)
                expr = f.source_expression.strip()
                if is_single_identifier(expr):
                    if expr.startswith(('"', "'")):
                        continue
                    other = find_trn(d, f, phrase(expr)) if "week" in f.worksheet.lower() else None
                    if other and other != nid:
                        self._edge(other, nid, f.source_system, "carried_forward", expr, f.evidence_id)
                        continue
                    table, why = self._source_table_for(d, f.source_system, f.comment or "")
                    sid = stable_id("ln", self.market_id, "src", f.source_system, table, expr.upper())
                    self._node(sid, node_type="source_column", layer="source", source_system=f.source_system,
                               label=expr, source_table=table, source_column=expr, target_table=None,
                               target_column=None, transformation=None, kpi_id=None, evidence_id=f.evidence_id,
                               details={"table_basis": why, **self.evidence_ref(f.evidence_id)})
                    self._edge(sid, nid, f.source_system, "source_field", expr, f.evidence_id)
                    continue
                for comp in pf.components:
                    if comp.kind == "source_column":
                        table, why = self._source_table_for(d, f.source_system, f.comment or "")
                        sid = stable_id("ln", self.market_id, "src", f.source_system, table, comp.text.upper())
                        self._node(sid, node_type="source_column", layer="source", source_system=f.source_system,
                                   label=comp.text, source_table=table, source_column=comp.text, target_table=None,
                                   target_column=None, transformation=None, kpi_id=None, evidence_id=f.evidence_id,
                                   details={"table_basis": why, **self.evidence_ref(f.evidence_id)})
                        self._edge(sid, nid, f.source_system, "source_field", expr, f.evidence_id)
                    elif comp.kind == "concept" and comp.concept_key:
                        # find the intermediate field that produces this concept
                        labels = [phrase(l) for l in self.concepts[comp.concept_key]["labels"]] + [phrase(comp.text)]
                        src = None
                        for lp in labels:
                            src = find_trn(d, f, lp)
                            if src:
                                break
                        if src and src != nid:
                            self._edge(src, nid, f.source_system, "calculation", expr, f.evidence_id)

        # intermediate -> silver, silver/gold calculations, silver -> gold
        for d in self.docs:
            trn_by_doc_label: dict[str, list[str]] = defaultdict(list)
            for (doc_id, sheet, block, lp), nid in trn_by_label.items():
                if doc_id == d.document_id:
                    trn_by_doc_label[lp].append(nid)
            for m in d.column_mappings:
                if m.deprecated_sheet:
                    continue
                key = concept_key(m.target_column)
                nid = col_node.get((m.layer, m.target_column.upper()))
                if not key or not nid:
                    continue
                mv, cm = (m.mapping_value or "").strip(), (m.comment or "").strip()
                variant = currency_of(m.target_column)
                sys_ = m.source_system
                if re.search(r"(?i)currency conversion", cm):
                    lc_col = re.sub(r"_USD$", "_LC", m.target_column.upper())
                    src = col_node.get((m.layer, lc_col))
                    if src:
                        self._edge(src, nid, sys_, "currency_conversion", cm, m.evidence_id)
                    continue
                if mv.lower() in ("calculated", "derived") or re.search(r"[+\-*/÷]", mv):
                    expr = cm if mv.lower() in ("calculated", "derived") else mv
                    if is_placeholder(expr):
                        continue
                    pf = parse_formula(expr, self.index, False, self_key=key)
                    for comp in pf.components:
                        if comp.kind != "concept" or not comp.concept_key:
                            continue
                        dk = comp.concept_key
                        cands = ([gold_node.get((dk, variant)), gold_node.get((dk, "LC")), gold_node.get((dk, None))]
                                 if m.layer == "gold" else [])
                        cands += [silver_node.get((dk, variant)), silver_node.get((dk, "LC")), silver_node.get((dk, None))]
                        src = next((c for c in cands if c), None)
                        if not src:
                            labels = [phrase(l) for l in self.concepts[dk]["labels"]]
                            src = next((trn_by_doc_label[lp][0] for lp in labels if trn_by_doc_label.get(lp)), None)
                        if src:
                            self._edge(src, nid, sys_, "calculation", expr, m.evidence_id)
                    tables = find_tables(expr)
                    if tables:
                        mcol = re.search(r"([A-Z][A-Z0-9_]+)\s+from\s", expr)
                        col = mcol.group(1) if mcol else "(column not named)"
                        sid = stable_id("ln", self.market_id, "src", sys_, tables[0], col)
                        self._node(sid, node_type="source_column", layer="source", source_system=sys_, label=col,
                                   source_table=tables[0], source_column=col, target_table=None, target_column=None,
                                   transformation=None, kpi_id=None, evidence_id=m.evidence_id,
                                   details={"table_basis": "Named in the STTM comment", **self.evidence_ref(m.evidence_id)})
                        self._edge(sid, nid, sys_, "lookup", expr, m.evidence_id)
                    continue
                if is_placeholder(mv):
                    continue
                if m.layer == "gold":
                    src = col_node.get(("silver", mv.upper()))
                    if src:
                        self._edge(src, nid, sys_, "direct_mapping", mv, m.evidence_id)
                        continue
                # silver mapped from an intermediate label
                trns = trn_by_doc_label.get(phrase(mv), [])
                if trns:
                    for t in trns:
                        self._edge(t, nid, sys_, "direct_mapping", mv, m.evidence_id)
                    continue
                if mv.startswith(('"', "'")) or mv.endswith("'"):
                    continue  # constant
                if re.fullmatch(r"[A-Z][A-Z0-9_]+", mv):
                    table, why = self._source_table_for(d, sys_, cm)
                    sid = stable_id("ln", self.market_id, "src", sys_, table, mv)
                    self._node(sid, node_type="source_column", layer="source", source_system=sys_, label=mv,
                               source_table=table, source_column=mv, target_table=None, target_column=None,
                               transformation=None, kpi_id=None, evidence_id=m.evidence_id,
                               details={"table_basis": why, **self.evidence_ref(m.evidence_id)})
                    self._edge(sid, nid, sys_, "direct_mapping", mv, m.evidence_id)

        # star schema: dimension tables -> gold dimension attributes
        for d in self.docs:
            for st in d.star_schema:
                col = st.target_column or st.source_column
                key = concept_key(col)
                if not key:
                    continue
                gid = col_node.get(("gold", col.upper()))
                if not gid:
                    gid = stable_id("ln", self.market_id, "gold", col.upper())
                    self._node(gid, node_type="gold", layer="gold", source_system=None, label=col,
                               source_table=None, source_column=None, target_table="Gold star schema (dimension)",
                               target_column=col, transformation=None, kpi_id=self.kpi_id(key),
                               evidence_id=st.evidence_id, details={"definitions": [
                                   {"source_system": d.source_system, "mapping": st.source_column,
                                    "comment": "Star schema mapping", **self.evidence_ref(st.evidence_id)}]})
                    col_node[("gold", col.upper())] = gid
                sid = stable_id("ln", self.market_id, "src", d.source_system, st.source_table, st.source_column.upper())
                self._node(sid, node_type="source_column", layer="source", source_system=d.source_system,
                           label=st.source_column, source_table=st.source_table, source_column=st.source_column,
                           target_table=None, target_column=None, transformation=None, kpi_id=None,
                           evidence_id=st.evidence_id, details={"table_basis": "Star schema mapping sheet",
                                                                **self.evidence_ref(st.evidence_id)})
                self._edge(sid, gid, d.source_system, "dimension_lookup", f"{st.source_table}.{st.source_column}",
                           st.evidence_id)

        # KPI nodes: attach the most downstream node(s) of each concept
        by_kpi: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
        for n in self._nodes.values():
            if n.get("kpi_id"):
                by_kpi[n["kpi_id"]][n["node_type"]].append(n["id"])
        key_by_id = {self.kpi_id(k): k for k in self.concepts}
        for kid, groups in by_kpi.items():
            key = key_by_id.get(kid)
            if not key:
                continue
            knode = stable_id("ln", self.market_id, "kpi", key)
            self._node(knode, node_type="kpi", layer="kpi", source_system=None, label=names[key],
                       source_table=None, source_column=None, target_table=None, target_column=None,
                       transformation=None, kpi_id=kid, evidence_id=None, details={})
            finals = groups.get("gold") or groups.get("silver") or groups.get("transformation") or []
            for nid in finals:
                incoming = [e for e in self._edges.values() if e["to_node_id"] == nid]
                systems = {e["source_system"] for e in incoming} or {"VF", "PROMAX"}
                for s in sorted(systems):
                    # cite the row that defines the final column for this system
                    ev = next((e.get("evidence_id") for e in incoming if e["source_system"] == s and e.get("evidence_id")),
                              None) or self._nodes[nid].get("evidence_id")
                    self._edge(nid, knode, s, "measures", None, ev)
        self.t["lineage_nodes"] = list(self._nodes.values())
        self.t["lineage_edges"] = list(self._edges.values())
        self.gold_table = gold_table

    # ------------------------------------------------------------------ transformation steps
    def _steps(self) -> None:
        for d in self.docs:
            for s in d.transformation_steps:
                self.t["transformation_steps"].append({
                    "id": s.id, "market_id": self.market_id, "source_system": s.source_system,
                    "step_label": s.step_label, "title": compact(first_line(s.text), 160), "text": s.text,
                    "notes": s.notes, "context": s.context, "retailer_scope": s.retailer_scope,
                    "deprecated": s.deprecated_sheet, "hidden_sheet": s.hidden_sheet, "column": s.column,
                    "search_text": phrase(s.text), **self.evidence_ref(s.evidence_id),
                })

    # ------------------------------------------------------------------ business rules
    def _retailer_aliases(self) -> dict[str, str]:
        cfg = self.markets_cfg.get("retailer_aliases", {}).get(self.market_id, {})
        out = {}
        for name, aliases in cfg.items():
            for a in aliases:
                out[a.lower()] = name
        return out

    def _retailers_in(self, text: str, aliases: dict[str, str]) -> list[str]:
        found = []
        for a, name in aliases.items():
            if re.search(rf"(?<![A-Za-z]){re.escape(a)}(?![A-Za-z])", text, re.I if len(a) > 2 else 0):
                found.append(name)
        return dedupe(found)

    def _rule(self, *, retailer: Optional[str], scope: list[str], name: str, topic: str, value: Optional[str],
              formula: str, system: str, evidence_id: str, status: str, kind: str,
              dates: Optional[list[tuple[str, Optional[str]]]] = None) -> dict[str, Any]:
        dates = dates if dates is not None else find_dates(formula)
        row = {
            "id": stable_id("rule", self.market_id, evidence_id, kind, retailer or "", name, value or "", formula[:200]),
            "market_id": self.market_id, "retailer_id": stable_id("ret", self.market_id, retailer) if retailer else None,
            "retailer_name": retailer or "All retailers", "retailer_scope": scope, "rule_name": name, "topic": topic,
            "rule_value": value, "formula": formula, "effective_date": next((iso for _, iso in dates if iso), None),
            "effective_date_text": "; ".join(raw for raw, _ in dates) or None, "source_system": system,
            "status": status, "rule_kind": kind, "conflict_group": None, "conflict_note": None,
            **self.evidence_ref(evidence_id),
        }
        if row["id"] in self._rule_ids:
            return row
        self._rule_ids.add(row["id"])
        self.t["business_rules"].append(row)
        return row

    def _rules(self) -> None:
        aliases = self._retailer_aliases()
        retailers_seen: dict[str, set[str]] = defaultdict(set)
        for d in self.docs:
            # transformation steps -> one rule per step + atomic retailer lines
            for s in d.transformation_steps:
                status = "superseded" if s.deprecated_sheet else "active"
                full = s.text + ("\n" + "\n".join(s.notes) if s.notes else "")
                scope = dedupe([aliases.get(r.lower(), r) for r in s.retailer_scope]) or self._retailers_in(full, aliases)
                for r in scope:
                    retailers_seen[r].add(s.evidence_id)
                tps = topics_for(full) or ["General transformation"]
                retailer = scope[0] if len(scope) == 1 else None
                self._rule(retailer=retailer, scope=scope, name=f"{s.step_label}: {compact(first_line(s.text), 90)}",
                           topic=tps[0], value=", ".join(values_in(s.text)) or None, formula=full,
                           system=s.source_system, evidence_id=s.evidence_id, status=status, kind="transformation_step")
                for line in s.text.splitlines():
                    rs = self._retailers_in(line, aliases)
                    if len(rs) != 1:
                        continue
                    vals = values_in(line)
                    colon = re.match(r"^\s*[-•]?\s*([A-Za-z ]+)\s*:\s*(.+)$", line)
                    if not vals and not colon:
                        continue
                    lt = topics_for(line) or topics_for(s.text) or ["General transformation"]
                    value = ", ".join(vals) if vals else colon.group(2).strip()
                    retailers_seen[rs[0]].add(s.evidence_id)
                    self._rule(retailer=rs[0], scope=rs, name=f"{lt[0]} ({rs[0]})", topic=lt[0], value=value,
                               formula=line.strip(), system=s.source_system, evidence_id=s.evidence_id,
                               status=status, kind="retailer_rule")
            # intermediate comments / constants
            for f in d.intermediate_fields:
                status = "superseded" if f.deprecated_sheet else "active"
                for text, kind in ((f.comment, "field_note"), (f.source_expression, "field_formula")):
                    if not text or is_placeholder(text):
                        continue
                    vals = [v for v in values_in(text)]
                    tps = topics_for(text + " " + f.field_label)
                    dates = find_dates(text)
                    if kind == "field_formula" and not (vals or re.search(r"(?i)tax", text)):
                        continue
                    if kind == "field_note" and not (vals or dates or re.search(r"(?i)\bonly\b|\bif\b|when", text)):
                        continue
                    scope = self._retailers_in(text, aliases)
                    self._rule(retailer=scope[0] if len(scope) == 1 else None, scope=scope,
                               name=f"{f.field_label} ({f.block}, {f.grain}-level)", topic=(tps or ["General transformation"])[0],
                               value=", ".join(vals) or None, formula=text, system=f.source_system,
                               evidence_id=f.evidence_id, status=status, kind=kind, dates=dates)
                if f.field_label.lower() == "customer" and f.comment:
                    for name in re.findall(r'"([^"]+)"', f.comment):
                        retailers_seen[aliases.get(name.lower(), name)].add(f.evidence_id)
            # header notes (gold filter, data-quality notes, effectiveness summary)
            for n in d.header_notes:
                text = n["text"]
                if len(text) < 30:
                    continue
                tps = topics_for(text) or ["General note"]
                sheet = n["worksheet"]
                name = "Gold layer filter" if n.get("layer") == "gold" else f"{sheet.strip()} note"
                self._rule(retailer=None, scope=self._retailers_in(text, aliases), name=name, topic=tps[0],
                           value=", ".join(values_in(text)) or None, formula=text, system=n.get("source_system", "UNKNOWN"),
                           evidence_id=n["evidence_id"], status="active", kind="note")
            # lookup tables -> classification rules
            for lk in d.lookups:
                self._rule(retailer=None, scope=[], name=f"{lk.key_column}: {lk.key.strip()} → {lk.value.strip()}",
                           topic="Promotion status", value=lk.value.strip(),
                           formula=f"{lk.key_column} '{lk.key.strip()}' maps to {lk.value_column} '{lk.value.strip()}'",
                           system=d.source_system, evidence_id=lk.evidence_id, status="active", kind="lookup", dates=[])
        for name, evs in retailers_seen.items():
            self.t["retailers"].append({"id": stable_id("ret", self.market_id, name), "market_id": self.market_id,
                                        "name": name, "evidence_count": len(evs),
                                        "aliases": [a for a, n in aliases.items() if n == name]})
        # conflicts: same retailer + topic, single values that differ
        groups: dict[tuple, list[dict]] = defaultdict(list)
        for r in self.t["business_rules"]:
            if r["rule_kind"] == "retailer_rule" and r["rule_value"] and "%" in r["rule_value"] and "," not in r["rule_value"]:
                groups[(r["market_id"], r["retailer_name"], r["topic"], r["source_system"])].append(r)
        for (mkt, ret, topic, sys_), rows in groups.items():
            vals = {r["rule_value"] for r in rows}
            if len(vals) > 1:
                gid = stable_id("conf", mkt, ret, topic, sys_)
                note = "; ".join(
                    f"{r['rule_value']} in {r['document_name']} / {r['worksheet']} row {r['row_number']}"
                    + (" (sheet marked OLD)" if r["status"] == "superseded" else "") for r in rows)
                for r in rows:
                    r["conflict_group"] = gid
                    r["conflict_note"] = f"Different values documented: {note}"
                self.conflicts.append({
                    "id": gid, "kind": "business_rule", "severity": "high", "market_id": mkt,
                    "subject": f"{topic} for {ret} ({sys_})",
                    "description": f"The STTM documents {len(vals)} different values: {note}. Both are kept; "
                                   "the value from a sheet marked OLD is shown as superseded.",
                    "items": [{"rule_id": r["id"], "value": r["rule_value"], **self.evidence_ref(r["evidence_id"])} for r in rows],
                })

    # ------------------------------------------------------------------ activity treatments
    def _activity_treatments(self) -> None:
        by_name: dict[str, list] = defaultdict(list)
        for d in self.docs:
            for a in d.activity_rows:
                by_name[a.activity_name].append(a)
        for name, rows in by_name.items():
            treatments = {r.treatment for r in rows}
            conflict = len(treatments) > 1
            for r in rows:
                self.t["activity_treatments"].append({
                    "id": r.id, "market_id": r.market_id, "activity_name": r.activity_name,
                    "treatment": r.treatment, "source_system": r.source_system, "conflict": conflict,
                    "conflict_note": f"Documented as {sorted(treatments)}" if conflict else None,
                    "related_note": None, **self.evidence_ref(r.evidence_id),
                })
            if conflict:
                self.conflicts.append({
                    "id": stable_id("conf", self.market_id, "act", name), "kind": "activity_treatment", "severity": "high",
                    "market_id": self.market_id, "subject": name,
                    "description": f"Activity '{name}' has different treatments: {sorted(treatments)}",
                    "items": [{"value": r.treatment, **self.evidence_ref(r.evidence_id)} for r in rows],
                })
            if len(rows) > 1 and not conflict:
                self.duplicates.append({"kind": "activity_treatment", "subject": name, "count": len(rows),
                                        "locations": [self.evidence_ref(r.evidence_id) for r in rows]})
        # related names (case / prefix / suffix variants) with different treatments: warn only
        def base(n: str) -> str:
            n = re.sub(r"^\d+\s*-\s*", "", n)
            n = re.sub(r"\(contracts\)", "", n, flags=re.I)
            return re.sub(r"\s+", " ", n).strip().lower()

        fam: dict[str, set[tuple[str, str]]] = defaultdict(set)
        for name, rows in by_name.items():
            for r in rows:
                fam[base(name)].add((name, r.treatment))
        for b, members in fam.items():
            names_ = {m[0] for m in members}
            treats = {m[1] for m in members}
            if len(names_) > 1 and len(treats) > 1:
                note = "; ".join(f"'{n}' = {t}" for n, t in sorted(members))
                for row in self.t["activity_treatments"]:
                    if row["activity_name"] in names_:
                        row["related_note"] = f"Similar activity names have different treatments: {note}"
                self.conflicts.append({
                    "id": stable_id("conf", self.market_id, "actfam", b), "kind": "activity_treatment_variant", "severity": "medium",
                    "market_id": self.market_id, "subject": b,
                    "description": f"Similar activity names carry different treatments (exact names preserved, no inference made): {note}",
                    "items": [{"value": t, "activity_name": n} for n, t in sorted(members)],
                })

    # ------------------------------------------------------------------ duplicates / conflicts
    def _duplicates_and_conflicts(self) -> None:
        # duplicate target columns within one sheet
        for d in self.docs:
            seen: dict[tuple[str, str], list[ColumnMapping]] = defaultdict(list)
            for m in d.column_mappings:
                seen[(m.worksheet, m.target_column.upper())].append(m)
            for (sheet, col), rows in seen.items():
                if len(rows) > 1:
                    self.duplicates.append({"kind": "duplicate_target_in_sheet", "subject": col, "count": len(rows),
                                            "locations": [self.evidence_ref(r.evidence_id) for r in rows]})
            seen_star: dict[tuple, list] = defaultdict(list)
            for s in d.star_schema:
                seen_star[(s.worksheet, s.source_table, s.source_column.upper())].append(s)
            for (sheet, table, col), rows in seen_star.items():
                if len(rows) > 1:
                    self.duplicates.append({"kind": "duplicate_star_schema_mapping", "subject": f"{table}.{col}",
                                            "count": len(rows), "locations": [self.evidence_ref(r.evidence_id) for r in rows]})
        # formula conflicts within the same system + layer + variant (+ block) across sheets/documents
        grp: dict[tuple, list[dict]] = defaultdict(list)
        for f in self.t["kpi_formulas"]:
            if f["formula_type"] not in ("calculation", "derivation", "direct_mapping", "glossary_formula"):
                continue
            if f["deprecated"]:
                continue
            grp[(f["kpi_id"], f["source_system"], f["layer"], f["variant"], f["block"],
                 f["worksheet"] if f["layer"] == "transformation" else "")].append(f)
        for k, rows in grp.items():
            norm = {re.sub(r"\s+", "", r["technical_formula"]).lower() for r in rows}
            if len(rows) > 1 and len(norm) == 1:
                self.duplicates.append({"kind": "duplicate_formula", "subject": rows[0]["technical_formula"][:120],
                                        "count": len(rows), "locations": [self.evidence_ref(r["evidence_id"]) for r in rows]})
            elif len(norm) > 1:
                cid = stable_id("conf", self.market_id, "formula", *[str(x) for x in k])
                for r in rows:
                    r["conflict_group"] = cid
                self.conflicts.append({
                    "id": cid, "kind": "formula", "severity": "high", "market_id": self.market_id, "kpi_id": k[0],
                    "subject": f"{rows[0]['technical_formula'][:60]} vs others",
                    "description": "The same field has different formulas within the same source system and layer.",
                    "items": [{"formula_id": r["id"], "value": r["technical_formula"], **self.evidence_ref(r["evidence_id"])} for r in rows],
                })
        # global glossary formula vs AU STTM calculation (compare referenced measures)
        by_kpi: dict[str, list[dict]] = defaultdict(list)
        for f in self.t["kpi_formulas"]:
            by_kpi[f["kpi_id"]].append(f)
        for kid, rows in by_kpi.items():
            glos = [r for r in rows if r["formula_type"] == "glossary_formula"]
            au = [r for r in rows if r["formula_type"] == "calculation" and r["layer"] in ("silver", "gold")
                  and not r["deprecated"] and r["variant"] in ("LC", None)]
            if not glos or not au:
                continue
            au_sets = {frozenset(c["concept_key"] for c in r["components"] if c.get("concept_key")) for r in au}
            seen_vals = set()
            for g in glos:
                gset = frozenset(c["concept_key"] for c in g["components"] if c.get("concept_key"))
                if not gset or gset in au_sets or g["technical_formula"] in seen_vals:
                    continue
                seen_vals.add(g["technical_formula"])
                cid = stable_id("conf", "glossary", kid, g["technical_formula"])
                g["conflict_group"] = cid
                for r in au:
                    r.setdefault("conflict_group", cid)
                self.conflicts.append({
                    "id": cid, "kind": "glossary_vs_sttm", "severity": "medium", "market_id": self.market_id,
                    "kpi_id": kid, "subject": f"Glossary ({g['block']}) vs AU STTM",
                    "description": (f"Global glossary formula '{g['technical_formula']}' references different measures than "
                                    f"the AU STTM formula '{au[0]['technical_formula']}'. Both are preserved."),
                    "items": [{"formula_id": g["id"], "value": g["technical_formula"], **self.evidence_ref(g["evidence_id"])}]
                             + [{"formula_id": r["id"], "value": r["technical_formula"], **self.evidence_ref(r["evidence_id"])} for r in au],
                })
        # source differences VF vs PROMAX (informational)
        diff = defaultdict(lambda: defaultdict(set))
        for f in self.t["kpi_formulas"]:
            if f["layer"] in ("silver", "gold") and not f["deprecated"] and f["source_system"] in ("VF", "PROMAX") \
                    and f["formula_type"] not in ("currency_conversion",):
                diff[(f["kpi_id"], f["layer"], f["variant"])][f["source_system"]].add(
                    re.sub(r"\s+", "", f["technical_formula"]).lower())
        self.source_differences = []
        for (kid, layer, variant), by_sys in diff.items():
            if len(by_sys) == 2 and by_sys["VF"] != by_sys["PROMAX"]:
                self.source_differences.append({"kpi_id": kid, "layer": layer, "variant": variant})

    # ------------------------------------------------------------------ kpis
    def _finalise_kpis(self) -> None:
        featured = {f["concept"]: f["label"] for f in self.featured_cfg["featured"] if f.get("concept")}
        abbreviations = self.featured_cfg.get("abbreviations", {})
        f_by_kpi = defaultdict(list)
        for f in self.t["kpi_formulas"]:
            f_by_kpi[f["kpi_id"]].append(f)
        d_by_kpi = defaultdict(list)
        for d in self.t["kpi_definitions"]:
            d_by_kpi[d["kpi_id"]].append(d)
        conflict_kpis = {c.get("kpi_id") for c in self.conflicts if c.get("kpi_id")}
        diff_kpis = {x["kpi_id"] for x in getattr(self, "source_differences", [])}
        gold_layer_keys = {concept_key(m.target_column) for d in self.docs for m in d.column_mappings if m.layer == "gold"}
        for key, c in self.concepts.items():
            kid = self.kpi_id(key)
            types = {t.lower() for t in c["types"]}
            is_measure = bool(types & MEASURE_TYPES) or (
                not types - {"int", ""} and bool(MEASURE_WORDS.search(key)) and not NON_MEASURE.search(key)
            ) or ("transformation" in c["layers"] and bool(MEASURE_WORDS.search(key)) and not NON_MEASURE.search(key))
            if types & {"string", "varchar", "date", "datetime", "timestamp", "bigint"} and not types & MEASURE_TYPES:
                is_measure = False
            if NON_MEASURE.search(key) and not types & MEASURE_TYPES:
                is_measure = False
            category = categorise(key, is_measure)
            formulas = f_by_kpi.get(kid, [])
            defs = d_by_kpi.get(kid, [])
            has_au_calc = any(f["layer"] in ("silver", "gold", "transformation") and not f["deprecated"]
                              and f["formula_type"] in ("calculation", "derivation", "direct_mapping", "source_field", "constant", "dimension_mapping", "currency_conversion")
                              for f in formulas)
            if kid in conflict_kpis:
                status = "conflict"
            elif has_au_calc:
                status = "source_extracted"
            elif any(f["layer"] == "glossary" for f in formulas) or any(d["level"] == "business" for d in defs):
                status = "glossary_only"
            elif c["deprecated_only"] and c["origins"] <= {"intermediate", "silver", "gold"}:
                status = "superseded_only"
            else:
                status = "pending"
            kind = "kpi" if is_measure and (key in gold_layer_keys or category == "Returns") else (
                "measure" if is_measure else "technical")
            names = dedupe(c["names"] + c["labels"] + c["glossary_names"])
            aliases = dedupe([n for n in names if n != self.display_name(key)] + ([featured[key]] if key in featured else []))
            abbr = [f"{a} = {v}" for a, v in abbreviations.items()
                    if re.search(rf"(?<![A-Za-z]){re.escape(a)}(?![A-Za-z])", " ".join(names + [key.replace('_', ' ')]), re.I)]
            self.t["kpis"].append({
                "id": kid, "market_id": self.market_id, "key": key, "display_name": self.display_name(key),
                "category": category, "element_kind": kind, "is_kpi": kind == "kpi",
                "featured_label": featured.get(key), "aliases": aliases, "abbreviations": abbr,
                "data_types": sorted(types), "layers": sorted(c["layers"]),
                "source_systems": sorted(s for s in c["systems"] if s in ("VF", "PROMAX")),
                "verification_status": status, "differs_by_source": kid in diff_kpis,
                "superseded_only": bool(c["deprecated_only"] and status == "superseded_only"),
                "formula_count": len(formulas),
                "search_text": " ".join(dedupe([key, self.display_name(key)] + names + aliases + abbr)).lower(),
            })
        # brief's illustrative names that have no STTM match: keep them visible as pending
        for f in self.featured_cfg["featured"]:
            if f.get("concept") and f["concept"] in self.concepts:
                continue
            key = concept_key(f["label"])
            if key in self.concepts:
                continue
            self.t["kpis"].append({
                "id": self.kpi_id(key), "market_id": self.market_id, "key": key, "display_name": f["label"],
                "category": categorise(key, True), "element_kind": "kpi", "is_kpi": True, "featured_label": f["label"],
                "aliases": [], "abbreviations": [], "data_types": [], "layers": [], "source_systems": [],
                "verification_status": "pending", "differs_by_source": False, "superseded_only": False,
                "formula_count": 0, "search_text": f["label"].lower(),
                "status_note": "Named in the project brief; no matching column was found in the STTM documents.",
            })

    # ------------------------------------------------------------------ evidence
    def _evidence(self) -> None:
        for d in self.docs:
            for e in d.evidence:
                self.t["document_evidence"].append(e.model_dump())

    # ------------------------------------------------------------------ report
    def _report(self) -> dict[str, Any]:
        kpis = self.t["kpis"]
        missing = [k for k in kpis if k["verification_status"] in ("pending", "superseded_only")]
        sheets = []
        for d in self.docs:
            for s in d.sheets:
                sheets.append({"document": d.file_name, **s.model_dump()})
        unresolved_rows = [
            {"document": e.document_name, "worksheet": e.worksheet, "row_number": e.row_number, "excerpt": e.excerpt}
            for d in self.docs for e in d.evidence if not e.interpreted
        ]
        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "market_id": self.market_id,
            "documents": [{"file_name": d.file_name, "source_system": d.source_system, "sha256": d.sha256,
                           "version_id": d.document_version_id, "errors": d.errors} for d in self.docs],
            "worksheets_processed": len(sheets),
            "rows_processed": sum(len(d.evidence) for d in self.docs),
            "counts": {
                "concepts_total": len(kpis),
                "kpis": sum(1 for k in kpis if k["element_kind"] == "kpi"),
                "supporting_measures": sum(1 for k in kpis if k["element_kind"] == "measure"),
                "technical_fields": sum(1 for k in kpis if k["element_kind"] == "technical"),
                "data_elements": len(self.t["data_elements"]),
                "formulas": len(self.t["kpi_formulas"]),
                "kpi_dependencies": len(self.t["kpi_dependencies"]),
                "lineage_nodes": len(self.t["lineage_nodes"]),
                "lineage_edges": len(self.t["lineage_edges"]),
                "lineage_edges_vf": sum(1 for e in self.t["lineage_edges"] if e["source_system"] == "VF"),
                "lineage_edges_promax": sum(1 for e in self.t["lineage_edges"] if e["source_system"] == "PROMAX"),
                "business_rules": len(self.t["business_rules"]),
                "retailer_specific_rules": sum(1 for r in self.t["business_rules"] if r["retailer_name"] != "All retailers"),
                "activity_treatments": len(self.t["activity_treatments"]),
                "transformation_steps": len(self.t["transformation_steps"]),
                "evidence_rows": len(self.t["document_evidence"]),
                "conflicts": len(self.conflicts),
                "duplicates": len(self.duplicates),
                "missing_definitions": len(missing),
                "unresolved_formula_references": len(self.unresolved),
                "uninterpreted_rows": len(unresolved_rows),
            },
            "gold_table": getattr(self, "gold_table", None),
            "worksheets": sheets,
            "conflicts": self.conflicts,
            "duplicates": self.duplicates,
            "missing_definitions": [{"key": k["key"], "display_name": k["display_name"], "status": k["verification_status"]}
                                    for k in missing],
            "unresolved_formula_references": self.unresolved,
            "uninterpreted_rows": unresolved_rows,
            "source_differences": [
                {**x, "display_name": next((k["display_name"] for k in kpis if k["id"] == x["kpi_id"]), x["kpi_id"])}
                for x in getattr(self, "source_differences", [])],
        }


def build_dataset(docs: list[ParsedDocument], market_id: str = "AU",
                  previous_docs: Optional[list[ParsedDocument]] = None) -> dict[str, Any]:
    return DatasetBuilder(docs, market_id, previous_docs).build()
