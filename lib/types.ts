// Shapes of the extracted glossary dataset. They mirror the Supabase tables
// one-to-one (see supabase/migrations) and the JSON written by scripts/build_lineage.py.

export type SourceSystem = "VF" | "PROMAX" | "GLOBAL" | "UNKNOWN";
export type LineageView = "VF" | "PROMAX" | "ALL";

export interface EvidenceRef {
  evidence_id?: string | null;
  document_name?: string | null;
  worksheet?: string | null;
  row_number?: number | null;
}

export interface Market {
  id: string;
  name: string;
  currency: string | null;
  is_active: boolean;
}

export interface Retailer {
  id: string;
  market_id: string;
  name: string;
  aliases: string[];
  evidence_count: number;
}

export interface DocumentRow {
  id: string;
  market_id: string;
  file_name: string;
  document_type: string;
  source_system: string;
  description?: string | null;
  current_version_id: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SheetSummary {
  name: string;
  kind: string;
  hidden: boolean;
  deprecated: boolean;
  max_row: number;
  max_column: number;
  rows_non_empty: number;
  rows_interpreted: number;
  header_row?: number | null;
  notes: string[];
}

export interface DocumentVersion {
  id: string;
  document_id: string;
  sha256: string;
  file_name: string;
  status: string;
  version_no?: number | null;
  sheets: SheetSummary[];
  counts: Record<string, number>;
  errors: string[];
  mappings_count: number;
  created_at?: string | null;
  storage_path?: string | null;
}

export interface Kpi {
  id: string;
  market_id: string;
  key: string;
  display_name: string;
  category: string;
  element_kind: "kpi" | "measure" | "technical";
  is_kpi: boolean;
  featured_label: string | null;
  aliases: string[];
  abbreviations: string[];
  data_types: string[];
  layers: string[];
  source_systems: string[];
  verification_status: "source_extracted" | "conflict" | "glossary_only" | "pending" | "superseded_only" | "verified";
  differs_by_source: boolean;
  superseded_only: boolean;
  formula_count: number;
  search_text: string;
  status_note?: string | null;
}

export interface KpiDefinition extends EvidenceRef {
  id: string;
  kpi_id: string;
  level: "business" | "note";
  text: string;
  source_label: string;
  source_system: string;
}

export interface FormulaComponent {
  text: string;
  kind: "concept" | "source_column" | "parameter" | "unresolved";
  concept_key?: string | null;
  approximate?: boolean;
  display_name?: string;
  kpi_id?: string;
}

export interface KpiFormula extends EvidenceRef {
  id: string;
  kpi_id: string;
  source_system: string;
  layer: string;
  variant: string | null;
  block: string | null;
  formula_type: string;
  technical_formula: string;
  business_formula: string | null;
  reading: string | null;
  components: FormulaComponent[];
  unresolved: string[];
  deprecated: boolean;
  hidden_sheet: boolean;
  note: string | null;
  conflict_group?: string | null;
}

export interface DataElement extends EvidenceRef {
  id: string;
  kpi_id: string;
  market_id: string;
  source_system: string;
  layer: string;
  column_name: string;
  table_name: string | null;
  data_type: string | null;
  mapping_value: string | null;
  comment: string | null;
  notes: Record<string, string>;
  document_id: string;
  deprecated: boolean;
}

export interface KpiDependency extends EvidenceRef {
  id: string;
  kpi_id: string;
  depends_on_kpi_id: string;
  source_system: string;
  layer: string;
  relation: string;
  formula_id: string;
  approximate_match: boolean;
  deprecated: boolean;
}

export interface LineageNode {
  id: string;
  market_id: string;
  node_type: "source_column" | "transformation" | "silver" | "gold" | "kpi";
  layer: string;
  source_system: string | null;
  label: string;
  source_table: string | null;
  source_column: string | null;
  target_table: string | null;
  target_column: string | null;
  transformation: string | null;
  kpi_id: string | null;
  evidence_id: string | null;
  details: Record<string, unknown> & { definitions?: Array<Record<string, unknown>> };
}

export interface LineageEdge extends EvidenceRef {
  id: string;
  market_id: string;
  from_node_id: string;
  to_node_id: string;
  source_system: string;
  relation: string;
  transformation: string | null;
}

export interface BusinessRule extends EvidenceRef {
  id: string;
  market_id: string;
  retailer_id: string | null;
  retailer_name: string;
  retailer_scope: string[];
  rule_name: string;
  topic: string;
  rule_value: string | null;
  formula: string;
  effective_date: string | null;
  effective_date_text: string | null;
  source_system: string;
  status: string;
  rule_kind: string;
  conflict_group: string | null;
  conflict_note: string | null;
}

export interface ActivityTreatment extends EvidenceRef {
  id: string;
  market_id: string;
  activity_name: string;
  treatment: string;
  source_system: string;
  conflict: boolean;
  conflict_note: string | null;
  related_note: string | null;
}

export interface TransformationStep extends EvidenceRef {
  id: string;
  market_id: string;
  source_system: string;
  step_label: string;
  title: string;
  text: string;
  notes: string[];
  context: string;
  retailer_scope: string[];
  deprecated: boolean;
  hidden_sheet: boolean;
  column: string;
  search_text: string;
}

export interface Evidence {
  id: string;
  document_id: string;
  document_version_id: string;
  document_name: string;
  worksheet: string;
  row_number: number;
  sheet_hidden: boolean;
  sheet_kind: string;
  cells: Record<string, unknown>;
  excerpt: string;
  interpreted: boolean;
}

export interface Conflict {
  id: string;
  kind: string;
  severity: string;
  market_id: string;
  kpi_id?: string | null;
  subject: string;
  description: string;
  items: Array<Record<string, unknown>>;
}

export interface ProcessingJob {
  id: string;
  document_id: string | null;
  document_version_id: string | null;
  market_id: string;
  file_name: string;
  document_type: string;
  description: string | null;
  status: "uploaded" | "processing" | "completed" | "failed";
  error: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface Dataset {
  markets: Market[];
  retailers: Retailer[];
  documents: DocumentRow[];
  document_versions: DocumentVersion[];
  kpis: Kpi[];
  kpi_definitions: KpiDefinition[];
  kpi_formulas: KpiFormula[];
  data_elements: DataElement[];
  kpi_dependencies: KpiDependency[];
  lineage_nodes: LineageNode[];
  lineage_edges: LineageEdge[];
  business_rules: BusinessRule[];
  activity_treatments: ActivityTreatment[];
  transformation_steps: TransformationStep[];
  document_evidence: Evidence[];
  conflicts: Conflict[];
  extraction_report?: Record<string, unknown> | null;
  generated_at?: string | null;
}

export interface KpiSummary {
  id: string;
  key: string;
  display_name: string;
  category: string;
  element_kind: Kpi["element_kind"];
  verification_status: Kpi["verification_status"];
  featured_label: string | null;
  source_systems: string[];
  layers: string[];
  aliases: string[];
  search: string;
  differs_by_source: boolean;
}
