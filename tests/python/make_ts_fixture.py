"""Write tests/fixtures/sample_glossary.json from the synthetic workbooks (for the
TypeScript tests). Run: python tests/python/make_ts_fixture.py"""
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [os.path.join(ROOT, "scripts"), HERE]

from fixtures import build_inputs  # noqa: E402
from rgm_extract.build import build_dataset  # noqa: E402
from rgm_extract.pipeline import parse_inputs  # noqa: E402

with tempfile.TemporaryDirectory() as tmp:
    ds = build_dataset(parse_inputs(build_inputs(tmp)), "AU")
ds["generated_at"] = "2026-01-01T00:00:00+00:00"
ds["extraction_report"]["generated_at"] = ds["generated_at"]
out = os.path.join(ROOT, "tests", "fixtures", "sample_glossary.json")
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8") as fh:
    json.dump(ds, fh, indent=1, ensure_ascii=False, sort_keys=True)
print(out)
