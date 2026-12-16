"""Synthetic STTM workbooks for tests.

The real client workbooks are not committed to the repository, so CI builds small
workbooks with the same layouts (header wording, column order, hidden/OLD sheets) and
made-up content. Values below are test data only."""
from __future__ import annotations

import os

import openpyxl

SILVER_ROWS = [
    # column, type, mapping, comment
    ("UNIVERSAL_CUSTOMER_PK", "string", "Derived", "To connect to dimensions"),
    ("CUSTOMER_ID", "string", "CUST_NO", "-"),
    ("TOTAL_CIW_LC", "double", "Calculated", "Promo CIW Total"),
    ("TOTAL_BASE_CIW_LC", "double", "Base CIW", "-"),
    ("PROMO_GROSS_PROFIT_LC", "double", "Promo GP", "-"),
    ("BASE_GROSS_PROFIT_LC", "double", "Base GP", "-"),
    ("MFR_GROSS_PROFIT_INCR_LC", "double", "Calculated", "PROMO_GROSS_PROFIT_LC - BASE_GROSS_PROFIT_LC"),
    ("K_ROI", "double", "Calculated", "MFR GROSS PROFIT INCR / (TOTAL_CIW_LC-TOTAL_BASE_CIW_LC)"),
    ("LOOP_A", "double", "Calculated", "LOOP_B + 1"),
    ("LOOP_B", "double", "Calculated", "LOOP_A + 1"),
]
GOLD_ROWS = [
    ("CUSTOMER_ID", "string", "CUSTOMER_ID", ""),
    ("K_ROI", "double", "K_ROI", ""),
    ("TOTAL_PROMO_SPEND_USD", "double", "TOTAL_PROMO_SPEND_USD", ""),
    ("MFR_GROSS_PROFIT_INCR_USD", "double", "Calculated", "Derived using the currency conversion"),
    ("K_ROS", "double", "Calculated", "MFR_GROSS_PROFIT_INCR_USD / TOTAL_PROMO_SPEND_USD"),
]


def _layer(ws, title: str, rows) -> None:
    ws["B2"], ws["C2"], ws["D2"] = title, "Data Type", "Australia"
    ws["D3"], ws["E3"] = "Australia", "Comments"
    for i, (col, typ, mapping, comment) in enumerate(rows, start=4):
        ws.cell(i, 2, col)
        ws.cell(i, 3, typ)
        ws.cell(i, 4, mapping)
        if comment:
            ws.cell(i, 5, comment)


def build_workbook(path: str, system: str = "VF", woolworths_base_ciw: str = "15.00%",
                   old_woolworths_base_ciw: str = "16.00%", activities=None) -> str:
    wb = openpyxl.Workbook()
    _layer(wb.active, "Silver layer columns", SILVER_ROWS)
    wb.active.title = "Silver layer STTM"
    _layer(wb.create_sheet("Silver - gold STTM"), "Gold layer columns", GOLD_ROWS)

    g = wb.create_sheet("Glossary")
    g["A1"] = "Promo Fact Table"
    for c, h in enumerate(["Target Column", "Data Type", "Visual Fabric (Source)", "TIPPS (Source)", "Definition"], 1):
        g.cell(2, c, h)
    g.append(["K_ROI", "Float", "ROI GP", "-", "Return on investment for the manufacturer"])
    g.append(["Region", "Varchar", "", "", "Region"])

    for name, value, hidden in (("AU_Transformation Steps-NEW", woolworths_base_ciw, False),
                                ("AU_Transformation Steps-OLD", old_woolworths_base_ciw, True)):
        s = wb.create_sheet(name)
        s["C2"] = "Details - Woolworths"
        s["G2"] = "Details - Coles"
        s["B3"], s["C3"], s["F3"], s["G3"] = "Step 0", "Take the original start date", "Step 0", "Take the original start date"
        s["B4"], s["C4"] = "Step 1", f'Base CIW:\n- If Customer = "Woolworths" then Base_CiW= {value}'
        s["F4"], s["G4"] = "Step 1", 'Base CIW:\n- Customer = "Coles" then Base_CiW= 12.00%'
        s["B5"], s["C5"], s["F5"], s["G5"] = "Step 2", "Aggregate at promotion level", "Step 2", "Aggregate at promotion level"
        if hidden:
            s.sheet_state = "hidden"

    a = wb.create_sheet("VF Activity Treatment")
    a.append(["Activity Name", "Treatment"])
    for row in activities or [("10 - Test discount (Contracts)", "TERMS"),
                              ("20 - Test display (Contracts)", "MERGE"),
                              ("30 - Test excluded (Contracts)", "EXCLUDE"),
                              ("40 - Test primary (Contracts)", "PRIMARY PROMOTION")]:
        a.append(list(row))
    a.sheet_state = "hidden"

    os.makedirs(os.path.dirname(path), exist_ok=True)
    wb.save(path)
    return path


def build_inputs(folder: str) -> list[str]:
    return [
        build_workbook(os.path.join(folder, "STTM_TEST_VF.xlsx"), "VF"),
        build_workbook(os.path.join(folder, "STTM_TEST_PROMAX.xlsx"), "PROMAX"),
    ]
