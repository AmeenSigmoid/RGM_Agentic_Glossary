"""Workbook parsing: read every worksheet, classify its layout from its headers,
and extract structured records while preserving every raw row as evidence.

No fixed column positions are assumed: each parser locates its columns by
looking for header labels ("Silver layer columns", "Final Fields", "Activity
Name", ...) in the first rows of the sheet.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Any, Optional

from .models import (
    ActivityTreatment,
    ColumnMapping,
    Evidence,
    GlossaryEntry,
    IntermediateField,
    LookupRow,
    ParsedDocument,
    SheetSummary,
    StarSchemaMapping,
    TransformationStep,
)
from .utils import cell_text, col_letter, compact, find_tables, first_line, sha256_file, stable_id

HEADER_SCAN_ROWS = 8
IDENT_RE = re.compile(r"^,?[A-Za-z%][A-Za-z0-9_%]*$")
STEP_RE = re.compile(r"^\s*step\s*[\d.]+[\w*]*\s*$", re.I)


# --------------------------------------------------------------------------- grid


@dataclass
class Grid:
    name: str
    hidden: bool
    max_row: int
    max_col: int
    cells: dict[int, dict[int, Any]] = field(default_factory=dict)

    def get(self, r: int, c: int) -> str:
        return cell_text(self.cells.get(r, {}).get(c))

    def row(self, r: int) -> dict[int, str]:
        return {c: cell_text(v) for c, v in sorted(self.cells.get(r, {}).items()) if cell_text(v) != ""}

    def rows(self):
        for r in sorted(self.cells):
            vals = self.row(r)
            if vals:
                yield r, vals


def load_grids(path: str) -> list[Grid]:
    ext = os.path.splitext(path)[1].lower()
    if ext in (".xlsx", ".xlsm"):
        import openpyxl

        wb = openpyxl.load_workbook(path, data_only=False, read_only=False)
        grids = []
        for ws in wb.worksheets:
            g = Grid(ws.title, ws.sheet_state != "visible", ws.max_row or 0, ws.max_column or 0)
            for row in ws.iter_rows():
                for c in row:
                    if c.value is not None and cell_text(c.value) != "":
                        g.cells.setdefault(c.row, {})[c.column] = c.value
            grids.append(g)
        return grids
    if ext == ".xls":
        import pandas as pd

        sheets = pd.read_excel(path, sheet_name=None, header=None, dtype=object)
        grids = []
        for name, df in sheets.items():
            g = Grid(str(name), False, df.shape[0], df.shape[1])
            for ri, row in enumerate(df.itertuples(index=False), start=1):
                for ci, v in enumerate(row, start=1):
                    if v is not None and not (isinstance(v, float) and v != v) and cell_text(v) != "":
                        g.cells.setdefault(ri, {})[ci] = v
            grids.append(g)
        return grids
    raise ValueError(f"Unsupported spreadsheet type: {ext}")


# --------------------------------------------------------------------------- helpers


def detect_source_system(file_name: str) -> str:
    n = file_name.upper()
    if "PROMAX" in n:
        return "PROMAX"
    if re.search(r"(^|[^A-Z])VF([^A-Z]|$)", n) or "VISUAL FABRIC" in n or "ACTIVITY TREATMENT" in n:
        return "VF"
    return "UNKNOWN"


def is_deprecated(sheet_name: str) -> bool:
    return re.search(r"(?i)(^|[^a-z])old([^a-z]|$)", sheet_name) is not None


def find_cells(grid: Grid, pattern: str, max_row: int = HEADER_SCAN_ROWS) -> list[tuple[int, int, str]]:
    rx = re.compile(pattern, re.I)
    out = []
    for r in range(1, max_row + 1):
        for c, v in grid.row(r).items():
            if rx.search(v):
                out.append((r, c, v))
    return out


def classify(grid: Grid) -> str:
    name = grid.name.lower()
    head = " || ".join(" | ".join(grid.row(r).values()) for r in range(1, HEADER_SCAN_ROWS + 1)).lower()
    if find_cells(grid, r"^activity\s*name$") and find_cells(grid, r"^treatment$"):
        return "activity_treatment"
    if "silver layer columns" in head:
        return "silver_sttm"
    if "gold layer columns" in head:
        return "gold_sttm"
    if "final fields" in head and "source fields" in head:
        return "intermediate_sttm"
    for r in range(1, HEADER_SCAN_ROWS + 1):
        vals = {v.strip().lower() for v in grid.row(r).values()}
        if "planned" in vals and ("actuals" in vals or "actual" in vals) and "comments" in vals:
            return "intermediate_sttm"
    if "target column" in head and "definition" in head:
        return "glossary"
    if "sample" in name and grid.max_col > 20:
        return "sample_table"
    if find_cells(grid, r"existing column name in gold", max_row=grid.max_row):
        return "star_schema"
    step_cells = [1 for _, vals in grid.rows() for v in vals.values() if STEP_RE.match(v)]
    if len(step_cells) >= 3:
        return "transformation_steps"
    r1 = list(grid.row(1).values())
    if len(r1) == 2 and all(re.match(r"^[A-Z][A-Z0-9_ ]+$", v) for v in r1):
        return "lookup"
    return "notes"


# --------------------------------------------------------------------------- parser


class WorkbookParser:
    def __init__(self, path: str, market_id: str = "AU", source_system: Optional[str] = None,
                 document_type: str = "STTM", file_name: Optional[str] = None):
        self.path = path
        self.file_name = file_name or os.path.basename(path)
        self.market_id = market_id
        self.sha = sha256_file(path)
        self.source_system = source_system or detect_source_system(self.file_name)
        self.document_id = stable_id("doc", market_id, self.file_name)
        self.version_id = stable_id("ver", self.document_id, self.sha)
        self.doc = ParsedDocument(
            document_id=self.document_id,
            document_version_id=self.version_id,
            file_name=self.file_name,
            sha256=self.sha,
            market_id=market_id,
            source_system=self.source_system,  # type: ignore[arg-type]
            document_type=document_type,
        )
        self._evidence: dict[tuple[str, int], Evidence] = {}

    # -- evidence ------------------------------------------------------------
    def _add_evidence(self, grid: Grid, kind: str, r: int, vals: dict[int, str]) -> Evidence:
        cells = {col_letter(c): v for c, v in vals.items()}
        ev = Evidence(
            id=stable_id("ev", self.version_id, grid.name, r),
            document_id=self.document_id,
            document_version_id=self.version_id,
            document_name=self.file_name,
            worksheet=grid.name,
            row_number=r,
            sheet_hidden=grid.hidden,
            sheet_kind=kind,
            cells=cells,
            excerpt=compact(" | ".join(f"{k}: {v}" for k, v in cells.items()), 600),
        )
        self._evidence[(grid.name, r)] = ev
        self.doc.evidence.append(ev)
        return ev

    def ev(self, grid: Grid, r: int) -> Evidence:
        e = self._evidence[(grid.name, r)]
        e.interpreted = True
        return e

    # -- main ----------------------------------------------------------------
    def parse(self) -> ParsedDocument:
        for grid in load_grids(self.path):
            kind = classify(grid)
            summary = SheetSummary(
                name=grid.name, kind=kind, hidden=grid.hidden, deprecated=is_deprecated(grid.name),
                max_row=grid.max_row, max_column=grid.max_col,
            )
            if kind == "sample_table":
                # Sample data rows are example records, not mappings: keep the header row only.
                first = next(grid.rows(), None)
                if first:
                    self._add_evidence(grid, kind, first[0], first[1]).interpreted = True
                    summary.header_row = first[0]
                summary.rows_non_empty = sum(1 for _ in grid.rows())
                summary.rows_interpreted = 1 if first else 0
                summary.notes.append(
                    f"Sample data sheet: header row kept ({len(first[1]) if first else 0} columns); "
                    f"{summary.rows_non_empty - 1} sample data rows not imported."
                )
                self.doc.sheets.append(summary)
                continue
            for r, vals in grid.rows():
                self._add_evidence(grid, kind, r, vals)
                summary.rows_non_empty += 1
            self._scan_source_tables(grid)
            try:
                getattr(self, f"_parse_{kind}")(grid, summary)
            except Exception as exc:  # keep going; raw rows are preserved
                msg = f"{grid.name}: {type(exc).__name__}: {exc}"
                self.doc.errors.append(msg)
                summary.notes.append("Parser error: " + msg)
            summary.rows_interpreted = sum(
                1 for e in self.doc.evidence if e.worksheet == grid.name and e.interpreted
            )
            self.doc.sheets.append(summary)
        return self.doc

    def _scan_source_tables(self, grid: Grid) -> None:
        for r, vals in grid.rows():
            for c, v in vals.items():
                for pat, label in ((r"(?is)data\s+from\s+(\S+)", "Data from"),
                                   (r"(?is)\b([A-Z]+)\s+DATA\s*=\s*(\S+)", "DATA=")):
                    for m in re.finditer(pat, v):
                        table = m.group(m.lastindex or 1).strip().rstrip(".,")
                        if "." not in table:
                            continue
                        system = self.source_system
                        if label == "DATA=" and m.group(1).upper() in ("VF", "PROMAX"):
                            system = m.group(1).upper()
                        self.doc.primary_source_tables.append({
                            "source_system": system, "table": table, "worksheet": grid.name,
                            "row_number": r, "evidence_id": self._evidence[(grid.name, r)].id,
                        })

    # -- silver / gold ---------------------------------------------------------
    def _parse_layer(self, grid: Grid, summary: SheetSummary, layer: str) -> None:
        tgt = find_cells(grid, rf"^{layer} layer columns$")
        if not tgt:
            summary.notes.append("Target column header not found")
            return
        hr, tc, _ = tgt[0]
        header_rows = {hr}
        type_c = next((c for r, c, _ in find_cells(grid, r"^data\s*type$") if r <= hr + 1), None)
        comment_c = next((c for r, c, _ in find_cells(grid, r"^comments?$") if r <= hr + 2), None)
        flag_cells = [(r, c, v) for r, c, v in find_cells(grid, r"can be") if r <= hr + 2]
        for r, c, _ in find_cells(grid, r"^comments?$"):
            if r <= hr + 2:
                header_rows.add(r)
        for r, _, _ in flag_cells:
            header_rows.add(r)
        mapping_c = (type_c + 1) if type_c else tc + 2
        # header rows directly under the title that hold the mapping-column note
        for r in range(hr + 1, hr + 3):
            v = grid.get(r, mapping_c)
            if v and (r in header_rows or "note" in v.lower() or v.lower().startswith(("silver", "australia"))):
                header_rows.add(r)
                note = v
                if len(note) > 20:
                    self.doc.header_notes.append({
                        "worksheet": grid.name, "row_number": r, "layer": layer, "text": note,
                        "evidence_id": self.ev(grid, r).id, "source_system": self.source_system,
                    })
        for r in header_rows:
            if (grid.name, r) in self._evidence:
                self.ev(grid, r)
        start = max(header_rows) + 1
        summary.header_row = hr
        headers = {}
        for r in sorted(header_rows):
            for c, v in grid.row(r).items():
                headers.setdefault(c, v)
        seen: dict[str, int] = {}
        for r, vals in grid.rows():
            if r < start:
                continue
            target = vals.get(tc, "").strip()
            if not target:
                continue
            ev = self.ev(grid, r)
            extra = {}
            flags = {}
            for c, v in vals.items():
                if c in (tc, type_c, mapping_c, comment_c):
                    continue
                label = headers.get(c, col_letter(c))
                if any(fc == c for _, fc, _ in flag_cells):
                    flags[label] = v
                else:
                    extra[label if label != col_letter(c) else f"Column {label}"] = v
            occurrence = seen.get(target, 0)
            seen[target] = occurrence + 1
            self.doc.column_mappings.append(ColumnMapping(
                id=stable_id("map", self.version_id, grid.name, r),
                document_id=self.document_id,
                source_system=self.source_system,  # type: ignore[arg-type]
                layer=layer,  # type: ignore[arg-type]
                worksheet=grid.name,
                row_number=r,
                evidence_id=ev.id,
                target_column=target,
                data_type=vals.get(type_c) if type_c else None,
                mapping_value=vals.get(mapping_c),
                comment=vals.get(comment_c) if comment_c else None,
                extra_notes=extra,
                flags=flags,
                deprecated_sheet=summary.deprecated,
            ))

    def _parse_silver_sttm(self, grid: Grid, summary: SheetSummary) -> None:
        self._parse_layer(grid, summary, "silver")

    def _parse_gold_sttm(self, grid: Grid, summary: SheetSummary) -> None:
        self._parse_layer(grid, summary, "gold")

    # -- intermediate ------------------------------------------------------------
    def _parse_intermediate_sttm(self, grid: Grid, summary: SheetSummary) -> None:
        finals = find_cells(grid, r"^final fields$")
        sources = find_cells(grid, r"^source fields$")
        if not finals:
            # Older layout: a block header row "Planned | Comments | Actuals | Comments";
            # final field in the block column, source expression in the next column.
            blk = [x for x in find_cells(grid, r"^(planned|actuals?)$")]
            if not blk:
                return
            finals = blk
            sources = [(r, c + 1, "") for r, c, _ in blk]
            hr = blk[0][0]
            summary.notes.append("Layout without 'Final Fields' header: block columns used as final fields.")
            self._parse_intermediate_blocks(grid, summary, hr, finals, sources, header_in_block=True)
            return
        hr = finals[0][0]
        self._parse_intermediate_blocks(grid, summary, hr, finals, sources, header_in_block=False)

    def _parse_intermediate_blocks(self, grid, summary, hr, finals, sources, header_in_block):
        summary.header_row = hr
        grain = "week" if "week" in grid.name.lower() else "promo" if "promo" in grid.name.lower() else "unknown"
        blocks = []
        final_cols = sorted(c for _, c, _ in finals)
        for i, fc in enumerate(final_cols):
            sc = min((c for _, c, _ in sources if c > fc), default=fc + 1)
            next_fc = final_cols[i + 1] if i + 1 < len(final_cols) else 10**6
            cc = sc + 1 if sc + 1 < next_fc else None
            label = grid.get(hr, fc).strip() if header_in_block else ""
            for r in ([] if label else range(hr - 1, 0, -1)):
                v = grid.get(r, fc)
                if v:
                    label = v.strip()
                    break
            ann_c = fc - 1 if fc - 1 >= 1 and (fc - 1) not in [cc] and (i == 0 or fc - 1 > (blocks[-1][2] or 0)) else None
            blocks.append((fc, sc, cc, label.title() or f"Block {i + 1}", ann_c))
        for r in range(1, hr + 1):
            if (grid.name, r) in self._evidence:
                self.ev(grid, r)
        for r, vals in grid.rows():
            if r <= hr:
                continue
            used = False
            for fc, sc, cc, label, ann_c in blocks:
                field_label = vals.get(fc, "").strip()
                if not field_label:
                    continue
                if len(field_label) > 60 and not vals.get(sc):
                    self.doc.header_notes.append({
                        "worksheet": grid.name, "row_number": r, "layer": "transformation",
                        "text": field_label, "evidence_id": self.ev(grid, r).id,
                        "source_system": self.source_system, "block": label,
                    })
                    used = True
                    continue
                used = True
                ev = self.ev(grid, r)
                self.doc.intermediate_fields.append(IntermediateField(
                    id=stable_id("int", self.version_id, grid.name, r, fc),
                    document_id=self.document_id,
                    source_system=self.source_system,  # type: ignore[arg-type]
                    worksheet=grid.name,
                    row_number=r,
                    evidence_id=ev.id,
                    block=label,
                    grain=grain,
                    field_label=field_label,
                    source_expression=vals.get(sc) or None,
                    comment=(vals.get(cc) or None) if cc else None,
                    annotation=(vals.get(ann_c) or None) if ann_c else None,
                    deprecated_sheet=summary.deprecated,
                    hidden_sheet=grid.hidden,
                ))
            if not used:
                v = " ".join(vals.values())
                if len(v) > 25:
                    self.doc.header_notes.append({
                        "worksheet": grid.name, "row_number": r, "layer": "transformation", "text": v,
                        "evidence_id": self.ev(grid, r).id, "source_system": self.source_system,
                    })

    # -- glossary ----------------------------------------------------------------
    def _parse_glossary(self, grid: Grid, summary: SheetSummary) -> None:
        hdr = find_cells(grid, r"^target column$")
        if not hdr:
            return
        hr, tc, _ = hdr[0]
        summary.header_row = hr
        headers = grid.row(hr)
        def_c = next((c for c, v in headers.items() if v.lower() == "definition"), None)
        type_c = next((c for c, v in headers.items() if v.lower() == "data type"), None)
        src_cols = {c: v for c, v in headers.items() if c not in (tc, def_c, type_c)}
        for r in range(1, hr + 1):
            if (grid.name, r) in self._evidence:
                self.ev(grid, r)
        for r, vals in grid.rows():
            if r <= hr:
                continue
            target = vals.get(tc, "").strip()
            ev = self.ev(grid, r)
            if not target or target.lower() in ("dummy", "placeholder"):
                continue
            self.doc.glossary_entries.append(GlossaryEntry(
                id=stable_id("glo", self.version_id, grid.name, r),
                document_id=self.document_id,
                worksheet=grid.name,
                row_number=r,
                evidence_id=ev.id,
                target_column=target,
                data_type=vals.get(type_c) if type_c else None,
                definition=vals.get(def_c) if def_c else None,
                source_values={label: vals[c] for c, label in src_cols.items() if vals.get(c)},
            ))

    # -- transformation steps ---------------------------------------------------------
    def _context_for(self, grid: Grid, text_col: int, row: int) -> str:
        for r in range(row - 1, 0, -1):
            v = grid.get(r, text_col)
            if v.lower().startswith("details"):
                return v
        return ""

    @staticmethod
    def _retailers_from_context(context: str) -> list[str]:
        m = re.match(r"(?i)details\s*-\s*(.*)$", context.strip())
        if not m:
            return []
        rest = re.sub(r"(?i)^\s*(vf|promax)\s*:\s*", "", m.group(1))
        return [p.strip() for p in re.split(r"\+|,|&|\band\b", rest) if p.strip()]

    def _system_for_context(self, context: str) -> str:
        m = re.match(r"(?i)details\s*-\s*(vf|promax)\s*:", context.strip())
        return m.group(1).upper() if m else self.source_system

    def _parse_transformation_steps(self, grid: Grid, summary: SheetSummary) -> None:
        step_cols = sorted({c for _, vals in grid.rows() for c, v in vals.items() if STEP_RE.match(v)})
        for r, vals in grid.rows():
            for c, v in vals.items():
                is_step = STEP_RE.match(v) is not None
                is_note = (not is_step and c in step_cols and len(v) > 40)
                if not (is_step or is_note):
                    continue
                text_c = c + 1
                text = vals.get(text_c, "") if is_step else v
                next_step = min((sc for sc in step_cols if sc > c), default=10**6)
                notes = [vals[x] for x in sorted(vals) if text_c < x < next_step and vals[x]]
                if is_step and not text and not notes:
                    self.ev(grid, r)
                    continue
                context = self._context_for(grid, text_c, r)
                retailers = self._retailers_from_context(context)
                ev = self.ev(grid, r)
                self.doc.transformation_steps.append(TransformationStep(
                    id=stable_id("step", self.version_id, grid.name, r, c),
                    document_id=self.document_id,
                    source_system=self._system_for_context(context),  # type: ignore[arg-type]
                    worksheet=grid.name,
                    row_number=r,
                    column=col_letter(c),
                    evidence_id=ev.id,
                    step_label=v.strip() if is_step else "Note",
                    context=context,
                    retailer_scope=retailers,
                    text=text,
                    notes=notes,
                    deprecated_sheet=summary.deprecated,
                    hidden_sheet=grid.hidden,
                ))
        # header / context rows
        for r, vals in grid.rows():
            if any(v.lower().startswith(("details", "data from")) for v in vals.values()):
                self.ev(grid, r)
            elif not any(STEP_RE.match(v) for v in vals.values()) and len(" ".join(vals.values())) > 25:
                if not self._evidence[(grid.name, r)].interpreted:
                    self.doc.header_notes.append({
                        "worksheet": grid.name, "row_number": r, "layer": "transformation",
                        "text": " ".join(vals.values()), "evidence_id": self.ev(grid, r).id,
                        "source_system": self.source_system,
                    })

    # -- lookup ------------------------------------------------------------------
    def _parse_lookup(self, grid: Grid, summary: SheetSummary) -> None:
        hdr = grid.row(1)
        (kc, kname), (vc, vname) = list(hdr.items())[:2]
        summary.header_row = 1
        self.ev(grid, 1)
        for r, vals in grid.rows():
            if r == 1 or not vals.get(kc):
                continue
            ev = self.ev(grid, r)
            self.doc.lookups.append(LookupRow(
                id=stable_id("lk", self.version_id, grid.name, r), document_id=self.document_id,
                worksheet=grid.name, row_number=r, evidence_id=ev.id, key_column=kname,
                value_column=vname, key=vals.get(kc, ""), value=vals.get(vc, ""),
            ))

    # -- star schema -------------------------------------------------------------
    def _parse_star_schema(self, grid: Grid, summary: SheetSummary) -> None:
        def table_like(v: str) -> bool:
            return bool(re.match(r"^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){2,}$", v.strip()))

        cols = sorted({c for _, vals in grid.rows() for c in vals})
        for c in cols:
            table = None
            for r in range(1, grid.max_row + 1):
                v = grid.get(r, c).strip()
                if not v:
                    continue
                if table_like(v):
                    table = v
                    self.ev(grid, r)
                    continue
                if v.lower().startswith("existing column name"):
                    self.ev(grid, r)
                    continue
                if table and IDENT_RE.match(v):
                    right = grid.get(r, c + 1).strip()
                    tgt = right if right and IDENT_RE.match(right) and not table_like(right) else None
                    ev = self.ev(grid, r)
                    self.doc.star_schema.append(StarSchemaMapping(
                        id=stable_id("star", self.version_id, grid.name, r, c), document_id=self.document_id,
                        worksheet=grid.name, row_number=r, evidence_id=ev.id, source_table=table,
                        source_column=v.lstrip(","), target_column=tgt,
                    ))
                else:
                    table = None

    # -- activity treatment ---------------------------------------------------------
    def _parse_activity_treatment(self, grid: Grid, summary: SheetSummary) -> None:
        a = find_cells(grid, r"^activity\s*name$")[0]
        t = [x for x in find_cells(grid, r"^treatment$") if x[0] == a[0]]
        if not t:
            return
        hr, ac, _ = a
        tc = t[0][1]
        summary.header_row = hr
        self.ev(grid, hr)
        ignored = [v for c, v in grid.row(hr).items() if c not in (ac, tc)]
        if ignored:
            summary.notes.append(f"Ignored header columns: {ignored}")
        for r, vals in grid.rows():
            if r <= hr:
                continue
            name_raw = self._raw(grid, r, ac)
            treat_raw = self._raw(grid, r, tc)
            if not name_raw:
                continue
            ev = self.ev(grid, r)
            self.doc.activity_rows.append(ActivityTreatment(
                id=stable_id("act", self.version_id, grid.name, r), document_id=self.document_id,
                market_id=self.market_id, source_system=self.source_system,  # type: ignore[arg-type]
                worksheet=grid.name, row_number=r, evidence_id=ev.id,
                activity_name=name_raw, treatment=treat_raw or "",
            ))

    @staticmethod
    def _raw(grid: Grid, r: int, c: int) -> str:
        v = grid.cells.get(r, {}).get(c)
        return "" if v is None else str(v).strip()

    # -- fallbacks -------------------------------------------------------------
    def _parse_notes(self, grid: Grid, summary: SheetSummary) -> None:
        for r, vals in grid.rows():
            text = " ".join(vals.values())
            if len(text) > 25:
                self.doc.header_notes.append({
                    "worksheet": grid.name, "row_number": r, "layer": "notes", "text": text,
                    "evidence_id": self.ev(grid, r).id, "source_system": self.source_system,
                })


def parse_text_document(path: str, market_id: str, document_type: str, source_system: Optional[str] = None,
                        file_name: Optional[str] = None) -> ParsedDocument:
    """PDF / DOCX / images: store, extract text lines as evidence where possible.
    No structured mappings are inferred from free text."""
    file_name = file_name or os.path.basename(path)
    sha = sha256_file(path)
    doc_id = stable_id("doc", market_id, file_name)
    ver = stable_id("ver", doc_id, sha)
    doc = ParsedDocument(document_id=doc_id, document_version_id=ver, file_name=file_name, sha256=sha,
                         market_id=market_id, source_system=(source_system or detect_source_system(file_name)),  # type: ignore[arg-type]
                         document_type=document_type)
    ext = os.path.splitext(path)[1].lower()
    lines: list[tuple[str, int, str]] = []
    try:
        if ext == ".pdf":
            from pypdf import PdfReader

            for pi, page in enumerate(PdfReader(path).pages, start=1):
                for li, line in enumerate((page.extract_text() or "").splitlines(), start=1):
                    if line.strip():
                        lines.append((f"Page {pi}", li, line.strip()))
        elif ext == ".docx":
            import docx  # python-docx

            d = docx.Document(path)
            for li, p in enumerate(d.paragraphs, start=1):
                if p.text.strip():
                    lines.append(("Body", li, p.text.strip()))
            for ti, table in enumerate(d.tables, start=1):
                for ri, row in enumerate(table.rows, start=1):
                    txt = " | ".join(c.text.strip() for c in row.cells if c.text.strip())
                    if txt:
                        lines.append((f"Table {ti}", ri, txt))
        else:
            doc.errors.append(f"{ext} files are stored for reference; no text extraction is performed.")
    except Exception as exc:  # pragma: no cover - depends on optional libs
        doc.errors.append(f"Text extraction failed: {type(exc).__name__}: {exc}")
    sheets: dict[str, SheetSummary] = {}
    for section, ln, text in lines:
        s = sheets.setdefault(section, SheetSummary(name=section, kind="text", hidden=False, deprecated=False,
                                                    max_row=0, max_column=1))
        s.rows_non_empty += 1
        s.max_row = max(s.max_row, ln)
        doc.evidence.append(Evidence(
            id=stable_id("ev", ver, section, ln), document_id=doc_id, document_version_id=ver,
            document_name=file_name, worksheet=section, row_number=ln, sheet_kind="text",
            cells={"A": text}, excerpt=compact(text, 600),
        ))
    doc.sheets = list(sheets.values())
    return doc


SPREADSHEET_EXT = {".xlsx", ".xlsm", ".xls"}


def parse_any(path: str, market_id: str = "AU", document_type: str = "STTM",
              source_system: Optional[str] = None, file_name: Optional[str] = None) -> ParsedDocument:
    ext = os.path.splitext(file_name or path)[1].lower()
    if ext in SPREADSHEET_EXT:
        return WorkbookParser(path, market_id, source_system, document_type, file_name).parse()
    return parse_text_document(path, market_id, document_type, source_system, file_name)


__all__ = ["parse_any", "WorkbookParser", "classify", "load_grids", "detect_source_system", "first_line", "find_tables"]
