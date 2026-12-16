"""Shared CLI plumbing: reuse parsed documents from extract_sttm.py if present."""
import argparse
import os

from rgm_extract.build import build_dataset
from rgm_extract.pipeline import GENERATED_DIR, INPUT_DIR, input_files, load_parsed, parse_inputs, save_parsed


def dataset_from_args(description: str):
    ap = argparse.ArgumentParser(description=description)
    ap.add_argument("--input", default=INPUT_DIR)
    ap.add_argument("--out", default=GENERATED_DIR)
    ap.add_argument("--market", default="AU")
    ap.add_argument("--reparse", action="store_true", help="re-read the workbooks instead of parsed_documents.json")
    a = ap.parse_args()
    parsed = os.path.join(a.out, "parsed_documents.json")
    if a.reparse or not os.path.exists(parsed):
        docs = parse_inputs(input_files(a.input), a.market)
        save_parsed(docs, a.out)
    else:
        docs = load_parsed(a.out)
    return a, build_dataset(docs, a.market)
