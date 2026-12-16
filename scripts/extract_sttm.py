#!/usr/bin/env python3
"""Step 1: read every worksheet of every input document and keep raw rows + parsed layouts.

Usage: python scripts/extract_sttm.py [--input data/input] [--out data/generated] [--market AU]
"""
import argparse

from rgm_extract.pipeline import GENERATED_DIR, INPUT_DIR, input_files, parse_inputs, save_parsed


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--input", default=INPUT_DIR)
    ap.add_argument("--out", default=GENERATED_DIR)
    ap.add_argument("--market", default="AU")
    a = ap.parse_args()
    files = input_files(a.input)
    if not files:
        raise SystemExit(f"No input documents found in {a.input}")
    docs = parse_inputs(files, a.market)
    path = save_parsed(docs, a.out)
    for d in docs:
        print(f"{d.file_name} [{d.source_system}] sheets={len(d.sheets)} rows={len(d.evidence)} "
              f"mappings={len(d.column_mappings)} intermediate={len(d.intermediate_fields)} "
              f"glossary={len(d.glossary_entries)} steps={len(d.transformation_steps)} "
              f"activities={len(d.activity_rows)} errors={len(d.errors)}")
        for s in d.sheets:
            print(f"   - {s.name!r}: {s.kind}{' (hidden)' if s.hidden else ''}{' (old)' if s.deprecated else ''} "
                  f"rows={s.rows_non_empty} interpreted={s.rows_interpreted}")
    print(f"Wrote {path}")


if __name__ == "__main__":
    main()
