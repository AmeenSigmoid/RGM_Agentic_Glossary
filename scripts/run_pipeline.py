#!/usr/bin/env python3
"""Run the whole extraction: parse -> rules -> KPIs -> lineage -> glossary.json + report.
Add --load to push the result into Supabase afterwards."""
import argparse

from rgm_extract.pipeline import GENERATED_DIR, INPUT_DIR, run_all


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--input", default=INPUT_DIR)
    ap.add_argument("--out", default=GENERATED_DIR)
    ap.add_argument("--market", default="AU")
    ap.add_argument("--load", action="store_true")
    a = ap.parse_args()
    ds = run_all(a.input, a.out, a.market)
    c = ds["extraction_report"]["counts"]
    for k, v in c.items():
        print(f"{k:32s} {v}")
    if a.load:
        from load_supabase import load_dataset

        load_dataset(ds)


if __name__ == "__main__":
    main()
