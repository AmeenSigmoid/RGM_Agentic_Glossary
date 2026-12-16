#!/usr/bin/env python3
"""Step 2: retailer-specific business rules, transformation steps and VF activity treatments."""
import os

from _common import dataset_from_args
from rgm_extract.pipeline import write_json


def main() -> None:
    a, ds = dataset_from_args(__doc__)
    out = {k: ds[k] for k in ("retailers", "business_rules", "transformation_steps", "activity_treatments")}
    out["conflicts"] = [c for c in ds["conflicts"] if c["kind"].startswith(("business_rule", "activity"))]
    write_json(out, os.path.join(a.out, "business_rules.json"))
    print(f"retailers={len(out['retailers'])} rules={len(out['business_rules'])} "
          f"steps={len(out['transformation_steps'])} activity_treatments={len(out['activity_treatments'])} "
          f"conflicts={len(out['conflicts'])}")


if __name__ == "__main__":
    main()
