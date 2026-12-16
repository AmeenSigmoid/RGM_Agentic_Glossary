"""Pipeline helpers shared by the command-line scripts and the worker."""
from __future__ import annotations

import glob
import json
import os
from typing import Any, Iterable, Optional

from .build import build_dataset
from .models import ParsedDocument
from .parse import parse_any

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
INPUT_DIR = os.path.join(ROOT, "data", "input")
GENERATED_DIR = os.path.join(ROOT, "data", "generated")
SUPPORTED = (".xlsx", ".xlsm", ".xls", ".pdf", ".docx", ".png", ".jpg", ".jpeg")


def input_files(input_dir: str = INPUT_DIR) -> list[str]:
    files = []
    for path in sorted(glob.glob(os.path.join(input_dir, "*"))):
        name = os.path.basename(path)
        if name.startswith((".", "~$")) or not name.lower().endswith(SUPPORTED):
            continue
        files.append(path)
    return files


def parse_inputs(paths: Iterable[str], market_id: str = "AU") -> list[ParsedDocument]:
    return [parse_any(p, market_id=market_id) for p in paths]


def write_json(obj: Any, path: str, indent: Optional[int] = 1) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=indent, default=str, separators=None if indent else (",", ":"))
    os.replace(tmp, path)  # atomic: the web app never reads a half-written file


def read_json(path: str) -> Any:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def save_parsed(docs: list[ParsedDocument], out_dir: str = GENERATED_DIR) -> str:
    path = os.path.join(out_dir, "parsed_documents.json")
    write_json([d.model_dump() for d in docs], path)
    return path


def load_parsed(out_dir: str = GENERATED_DIR) -> list[ParsedDocument]:
    return [ParsedDocument(**d) for d in read_json(os.path.join(out_dir, "parsed_documents.json"))]


def run_all(input_dir: str = INPUT_DIR, out_dir: str = GENERATED_DIR, market_id: str = "AU") -> dict[str, Any]:
    docs = parse_inputs(input_files(input_dir), market_id)
    save_parsed(docs, out_dir)
    dataset = build_dataset(docs, market_id)
    write_outputs(dataset, out_dir)
    return dataset


def write_outputs(dataset: dict[str, Any], out_dir: str = GENERATED_DIR) -> None:
    write_json(dataset, os.path.join(out_dir, "glossary.json"), indent=None)
    write_json(dataset["extraction_report"], os.path.join(out_dir, "extraction_report.json"))
    with open(os.path.join(out_dir, "extraction_report.md"), "w", encoding="utf-8") as fh:
        fh.write(report_markdown(dataset["extraction_report"]))


def report_markdown(r: dict[str, Any]) -> str:
    c = r["counts"]
    lines = [
        "# STTM extraction report", "",
        f"Generated: {r['generated_at']}  ", f"Market: {r['market_id']}", "",
        "## Summary", "",
        "| Measure | Count |", "|---|---|",
        f"| Documents | {len(r['documents'])} |",
        f"| Worksheets processed | {r['worksheets_processed']} |",
        f"| Rows processed (non-empty) | {r['rows_processed']} |",
        f"| Business KPIs (gold-layer or return measures) | {c['kpis']} |",
        f"| Supporting measures | {c['supporting_measures']} |",
        f"| Technical fields | {c['technical_fields']} |",
        f"| Total discoverable KPIs and fields | {c['concepts_total']} |",
        f"| Data elements (column occurrences) | {c['data_elements']} |",
        f"| Formulas / mappings captured | {c['formulas']} |",
        f"| KPI dependencies | {c['kpi_dependencies']} |",
        f"| Lineage nodes | {c['lineage_nodes']} |",
        f"| Lineage edges (VF / PROMAX) | {c['lineage_edges']} ({c['lineage_edges_vf']} / {c['lineage_edges_promax']}) |",
        f"| Business rules | {c['business_rules']} (retailer-specific: {c['retailer_specific_rules']}) |",
        f"| Activity treatments | {c['activity_treatments']} |",
        f"| Transformation steps | {c['transformation_steps']} |",
        f"| Conflicts flagged | {c['conflicts']} |",
        f"| Duplicate mappings | {c['duplicates']} |",
        f"| Fields without a definition | {c['missing_definitions']} |",
        f"| Unresolved formula references | {c['unresolved_formula_references']} |",
        f"| Rows kept as raw evidence only | {c['uninterpreted_rows']} |",
        "", "## Worksheets", "", "| Document | Worksheet | Layout detected | Hidden | Marked old | Rows | Interpreted |",
        "|---|---|---|---|---|---|---|",
    ]
    for s in r["worksheets"]:
        lines.append(f"| {s['document']} | {s['name']} | {s['kind']} | {'yes' if s['hidden'] else ''} | "
                     f"{'yes' if s['deprecated'] else ''} | {s['rows_non_empty']} | {s['rows_interpreted']} |")
    lines += ["", "## Conflicting definitions", ""]
    for cf in r["conflicts"]:
        lines.append(f"- **{cf['kind']}** — {cf['subject']}: {cf['description']}".replace("\n", " "))
    if not r["conflicts"]:
        lines.append("None.")
    lines += ["", "## Fields without a definition in the STTM", ""]
    lines += [f"- {m['display_name']} (`{m['key']}`) — {m['status']}" for m in r["missing_definitions"]] or ["None."]
    lines += ["", "## Unresolved formula references", ""]
    lines += [f"- `{u['formula']}` ({u['document_name']} / {u['worksheet']} row {u['row_number']}): {', '.join(u['terms'])}"
              for u in r["unresolved_formula_references"]] or ["None."]
    lines += ["", "## Rows kept as raw evidence only (not interpreted)", ""]
    lines += [f"- {u['document']} / {u['worksheet']} row {u['row_number']}: {u['excerpt'][:160]}"
              for u in r["uninterpreted_rows"]] or ["None."]
    lines += ["", "## Duplicate mappings", ""]
    lines += [f"- {d['kind']}: {d['subject']} ×{d['count']}" for d in r["duplicates"]] or ["None."]
    return "\n".join(lines) + "\n"
