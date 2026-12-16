#!/usr/bin/env python3
"""Step 3: KPI / field inventory with definitions, three-level formulas and dependencies."""
import os

from _common import dataset_from_args
from rgm_extract.pipeline import write_json


def main() -> None:
    a, ds = dataset_from_args(__doc__)
    out = {k: ds[k] for k in ("kpis", "kpi_definitions", "kpi_formulas", "kpi_dependencies", "data_elements")}
    write_json(out, os.path.join(a.out, "kpis.json"))
    c = ds["extraction_report"]["counts"]
    print(f"kpis={c['kpis']} supporting_measures={c['supporting_measures']} technical_fields={c['technical_fields']} "
          f"formulas={c['formulas']} dependencies={c['kpi_dependencies']} missing_definitions={c['missing_definitions']}")


if __name__ == "__main__":
    main()
