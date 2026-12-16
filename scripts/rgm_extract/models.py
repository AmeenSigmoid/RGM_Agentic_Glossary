"""Pydantic models for the STTM extraction engine.

Every structured record keeps a pointer back to the exact document, worksheet
and row it came from (``evidence_id``), so the UI and the AI assistant can
always cite their source.
"""
from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

SourceSystem = Literal["VF", "PROMAX", "GLOBAL", "UNKNOWN"]
Layer = Literal["source", "transformation", "silver", "gold", "kpi", "glossary"]


class Evidence(BaseModel):
    """One raw, non-empty worksheet row, preserved verbatim."""

    id: str
    document_id: str
    document_version_id: str
    document_name: str
    worksheet: str
    row_number: int
    sheet_hidden: bool = False
    sheet_kind: str = "unknown"
    cells: dict[str, Any] = Field(default_factory=dict)  # {"B": "K_ROI", ...}
    excerpt: str = ""
    interpreted: bool = False


class SheetSummary(BaseModel):
    name: str
    kind: str
    hidden: bool
    deprecated: bool
    max_row: int
    max_column: int
    rows_non_empty: int = 0
    rows_interpreted: int = 0
    header_row: Optional[int] = None
    notes: list[str] = Field(default_factory=list)


class ColumnMapping(BaseModel):
    """A row from a silver / gold STTM sheet (target column definition)."""

    id: str
    document_id: str
    source_system: SourceSystem
    layer: Literal["silver", "gold"]
    worksheet: str
    row_number: int
    evidence_id: str
    target_column: str
    data_type: Optional[str] = None
    mapping_value: Optional[str] = None  # e.g. "Calculated", "Promo NTS", "KENVUE_GROSS_PROFIT_LC"
    comment: Optional[str] = None  # usually holds the formula for calculated fields
    extra_notes: dict[str, str] = Field(default_factory=dict)
    flags: dict[str, str] = Field(default_factory=dict)
    deprecated_sheet: bool = False


class IntermediateField(BaseModel):
    """A business field from an 'Intermediate STTM' sheet (Final Field <- Source Field)."""

    id: str
    document_id: str
    source_system: SourceSystem
    worksheet: str
    row_number: int
    evidence_id: str
    block: str  # "Planned" / "Actuals"
    grain: str  # "promo" / "week" / "unknown"
    field_label: str
    source_expression: Optional[str] = None
    comment: Optional[str] = None
    annotation: Optional[str] = None
    deprecated_sheet: bool = False
    hidden_sheet: bool = False


class GlossaryEntry(BaseModel):
    id: str
    document_id: str
    worksheet: str
    row_number: int
    evidence_id: str
    target_column: str
    data_type: Optional[str] = None
    definition: Optional[str] = None
    source_values: dict[str, str] = Field(default_factory=dict)  # {"Visual Fabric (Source)": "..."}


class TransformationStep(BaseModel):
    id: str
    document_id: str
    source_system: SourceSystem
    worksheet: str
    row_number: int
    column: str
    evidence_id: str
    step_label: str
    context: str  # e.g. "Details - Coles"
    retailer_scope: list[str] = Field(default_factory=list)
    text: str
    notes: list[str] = Field(default_factory=list)
    deprecated_sheet: bool = False
    hidden_sheet: bool = False


class LookupRow(BaseModel):
    id: str
    document_id: str
    worksheet: str
    row_number: int
    evidence_id: str
    key_column: str
    value_column: str
    key: str
    value: str


class StarSchemaMapping(BaseModel):
    id: str
    document_id: str
    worksheet: str
    row_number: int
    evidence_id: str
    source_table: str
    source_column: str
    target_column: Optional[str] = None


class ActivityTreatment(BaseModel):
    id: str
    document_id: str
    market_id: str
    source_system: SourceSystem
    worksheet: str
    row_number: int
    evidence_id: str
    activity_name: str
    treatment: str
    conflict: bool = False
    conflict_note: Optional[str] = None


class ParsedDocument(BaseModel):
    """Everything extracted from one file version, before cross-document build."""

    document_id: str
    document_version_id: str
    file_name: str
    sha256: str
    market_id: str
    source_system: SourceSystem
    document_type: str = "STTM"
    sheets: list[SheetSummary] = Field(default_factory=list)
    evidence: list[Evidence] = Field(default_factory=list)
    column_mappings: list[ColumnMapping] = Field(default_factory=list)
    intermediate_fields: list[IntermediateField] = Field(default_factory=list)
    glossary_entries: list[GlossaryEntry] = Field(default_factory=list)
    transformation_steps: list[TransformationStep] = Field(default_factory=list)
    lookups: list[LookupRow] = Field(default_factory=list)
    star_schema: list[StarSchemaMapping] = Field(default_factory=list)
    activity_rows: list[ActivityTreatment] = Field(default_factory=list)
    primary_source_tables: list[dict[str, Any]] = Field(default_factory=list)
    header_notes: list[dict[str, Any]] = Field(default_factory=list)
    text_lines: list[dict[str, Any]] = Field(default_factory=list)  # for PDF/DOCX
    errors: list[str] = Field(default_factory=list)
