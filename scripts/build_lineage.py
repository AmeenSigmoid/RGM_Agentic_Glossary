#!/usr/bin/env python3
"""Step 4: source-to-target lineage (VF and PROMAX kept as separate edge paths) and the
full glossary dataset + extraction report consumed by the web app and the loader."""
import os

from _common import dataset_from_args
from rgm_extract.pipeline import write_json, write_outputs


def main() -> None:
    a, ds = dataset_from_args(__doc__)
    write_json({k: ds[k] for k in ("lineage_nodes", "lineage_edges")}, os.path.join(a.out, "lineage.json"))
    write_outputs(ds, a.out)
    c = ds["extraction_report"]["counts"]
    print(f"lineage nodes={c['lineage_nodes']} edges={c['lineage_edges']} (VF {c['lineage_edges_vf']}, "
          f"PROMAX {c['lineage_edges_promax']}); wrote glossary.json and extraction_report.md")


if __name__ == "__main__":
    main()
