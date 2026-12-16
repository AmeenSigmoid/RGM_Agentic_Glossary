"""Extraction tests on synthetic workbooks with the real STTM layouts."""
import json

import openpyxl

from rgm_extract.build import build_dataset
from rgm_extract.parse import classify, detect_source_system, load_grids, parse_any
from rgm_extract.pipeline import parse_inputs, write_outputs
from rgm_extract.utils import concept_key, find_dates, prettify, stable_id

PENDING = "Definition pending source validation."


# ------------------------------------------------------------------ helpers
def test_stable_id_is_deterministic_and_matches_typescript_contract():
    assert stable_id("kpi", "AU", "K_ROI") == stable_id("kpi", "AU", "K_ROI")
    assert stable_id("kpi", "AU", "K_ROI") != stable_id("kpi", "UK", "K_ROI")
    assert len(stable_id("x")) == 20


def test_concept_key_normalises_currency_and_percent():
    assert concept_key("TOTAL_CIW_LC") == concept_key("TOTAL_CIW_USD") == "TOTAL_CIW"
    assert concept_key("Volume Uplift %").endswith("_PCT")


def test_prettify_keeps_kpi_abbreviations():
    assert prettify("K_ROI") == "K-ROI"
    assert prettify("C_ROS") == "C-ROS"


def test_dates_never_guess_a_year():
    assert find_dates("post 31 Aug'25") == [("31 Aug'25", "2025-08-31")]
    assert find_dates("5th Oct 10 =F18") == []


def test_source_system_detection():
    assert detect_source_system("STTM_AU_PROMAX 2.xlsx") == "PROMAX"
    assert detect_source_system("STTM_AU_VF.xlsx") == "VF"
    assert detect_source_system("VF Activity Treatment.xlsx") == "VF"
    assert detect_source_system("notes.xlsx") == "UNKNOWN"


# ------------------------------------------------------------------ parsing
def test_sheets_are_classified_by_headers_not_positions(inputs):
    kinds = {g.name: classify(g) for g in load_grids(inputs[0])}
    assert kinds["Silver layer STTM"] == "silver_sttm"
    assert kinds["Silver - gold STTM"] == "gold_sttm"
    assert kinds["Glossary"] == "glossary"
    assert kinds["AU_Transformation Steps-NEW"] == "transformation_steps"
    assert kinds["VF Activity Treatment"] == "activity_treatment"


def test_header_detection_survives_moved_columns(tmp_path):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Shifted"
    ws.insert_rows(1, 5)
    ws["D7"], ws["E7"] = "Activity Name", "Treatment"
    ws["D8"], ws["E8"] = "99 - Shifted activity", "TERMS"
    path = tmp_path / "VF Activity Treatment.xlsx"
    wb.save(path)
    doc = parse_any(str(path))
    assert [(a.activity_name, a.treatment) for a in doc.activity_rows] == [("99 - Shifted activity", "TERMS")]


def test_raw_rows_are_preserved_as_evidence(docs):
    vf = docs[0]
    rows = {(e.worksheet, e.row_number) for e in vf.evidence}
    assert ("Silver layer STTM", 11) in rows  # K_ROI row
    assert all(e.document_version_id == vf.document_version_id for e in vf.evidence)


def test_hidden_and_old_sheets_are_flagged(docs):
    sheets = {s.name: s for s in docs[0].sheets}
    assert sheets["AU_Transformation Steps-OLD"].deprecated
    assert sheets["AU_Transformation Steps-OLD"].hidden
    assert not sheets["AU_Transformation Steps-NEW"].deprecated


# ------------------------------------------------------------------ KPIs & formulas
def test_formulas_are_kept_verbatim_per_source_system(dataset, kpis):
    kroi = kpis["K_ROI"]["id"]
    tech = {(f["source_system"], f["layer"], f["technical_formula"]) for f in dataset["kpi_formulas"] if f["kpi_id"] == kroi}
    expr = "MFR GROSS PROFIT INCR / (TOTAL_CIW_LC-TOTAL_BASE_CIW_LC)"
    assert ("VF", "silver", expr) in tech
    assert ("PROMAX", "silver", expr) in tech


def test_every_sttm_field_is_discoverable(dataset, kpis):
    from fixtures import GOLD_ROWS, SILVER_ROWS

    for col, *_ in SILVER_ROWS + GOLD_ROWS:
        assert concept_key(col) in kpis, col


def test_featured_kpis_without_source_are_pending_not_invented(dataset, kpis):
    trade = kpis["TRADE_SPEND"]
    assert trade["verification_status"] == "pending"
    assert not [f for f in dataset["kpi_formulas"] if f["kpi_id"] == trade["id"]]


def test_dependencies_resolve_and_cycles_are_safe(dataset, kpis):
    deps = {(d["kpi_id"], d["depends_on_kpi_id"]) for d in dataset["kpi_dependencies"]}
    assert (kpis["K_ROI"]["id"], kpis["TOTAL_CIW"]["id"]) in deps
    assert (kpis["LOOP_A"]["id"], kpis["LOOP_B"]["id"]) in deps
    assert (kpis["LOOP_B"]["id"], kpis["LOOP_A"]["id"]) in deps


def test_lineage_paths_stay_separate_by_system(dataset):
    systems = {e["source_system"] for e in dataset["lineage_edges"]}
    assert {"VF", "PROMAX"} <= systems
    nodes = {n["id"]: n for n in dataset["lineage_nodes"]}
    for e in dataset["lineage_edges"]:
        assert e["from_node_id"] in nodes and e["to_node_id"] in nodes
        assert e["worksheet"] and e["row_number"]


# ------------------------------------------------------------------ rules & treatments
def test_retailer_rules_and_conflicts(dataset):
    rules = [r for r in dataset["business_rules"] if r["rule_kind"] == "retailer_rule"]
    ww = {(r["status"], r["rule_value"]) for r in rules if r["retailer_name"] == "Woolworths" and r["source_system"] == "VF"}
    assert ("active", "15.00%") in ww and ("superseded", "16.00%") in ww
    assert all(r["worksheet"] and r["row_number"] and r["document_name"] for r in rules)
    subjects = {c["subject"] for c in dataset["conflicts"]}
    assert "Base CIW rate for Woolworths (VF)" in subjects
    assert not any("Coles" in s for s in subjects)  # same value everywhere -> no conflict


def test_activity_treatments_keep_exact_names(dataset):
    names = {(a["activity_name"], a["treatment"]) for a in dataset["activity_treatments"]}
    assert ("40 - Test primary (Contracts)", "PRIMARY PROMOTION") in names
    assert {t for _, t in names} == {"TERMS", "MERGE", "EXCLUDE", "PRIMARY PROMOTION"}


def test_conflicting_activity_treatments_are_flagged(tmp_path):
    from fixtures import build_workbook

    a = build_workbook(str(tmp_path / "A_VF.xlsx"), activities=[("77 - Same name", "TERMS")])
    b = build_workbook(str(tmp_path / "B_VF.xlsx"), activities=[("77 - Same name", "EXCLUDE")])
    ds = build_dataset(parse_inputs([a, b]), "AU")
    assert any(c["kind"] == "activity_treatment" for c in ds["conflicts"])
    assert all(a["conflict"] for a in ds["activity_treatments"] if a["activity_name"] == "77 - Same name")


# ------------------------------------------------------------------ outputs
def test_ids_are_unique_and_references_resolve(dataset):
    for table, rows in dataset.items():
        if isinstance(rows, list) and rows and "id" in rows[0]:
            ids = [r["id"] for r in rows]
            assert len(ids) == len(set(ids)), table
    kpi_ids = {k["id"] for k in dataset["kpis"]}
    for t in ("kpi_formulas", "kpi_definitions", "data_elements", "kpi_dependencies"):
        assert all(r["kpi_id"] in kpi_ids for r in dataset[t]), t


def test_extraction_is_idempotent(inputs):
    a = build_dataset(parse_inputs(inputs), "AU")
    b = build_dataset(parse_inputs(inputs), "AU")
    for t in ("kpis", "kpi_formulas", "lineage_edges", "business_rules"):
        assert sorted(r["id"] for r in a[t]) == sorted(r["id"] for r in b[t])


def test_outputs_and_report_are_written(dataset, tmp_path):
    write_outputs(dataset, str(tmp_path))
    data = json.loads((tmp_path / "glossary.json").read_text())
    assert data["extraction_report"]["counts"]["kpis"] > 0
    assert "extraction report" in (tmp_path / "extraction_report.md").read_text()


