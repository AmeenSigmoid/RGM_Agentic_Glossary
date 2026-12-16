#!/usr/bin/env python3
"""Load an extracted dataset (data/generated/glossary.json) into Supabase Postgres.

The import is idempotent and runs in one transaction:
  * markets, documents, document versions and raw evidence rows are upserted by their
    deterministic ids, so older document versions and their evidence stay available;
  * the derived glossary tables (KPIs, formulas, lineage, rules, ...) for the market are
    replaced with the new extraction, tagged with the id of a new extraction_reports row;
  * if anything fails, nothing changes and the explorer keeps showing the last good load.

Connection: DATABASE_URL (Supabase > Project Settings > Database > Connection string,
"Session pooler" URI). Usage:  python scripts/load_supabase.py [--file glossary.json]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any, Iterable, Optional

# Children first, so deleting a market's derived rows never trips a foreign key.
DERIVED_TABLES = [
    "conflicts",
    "lineage_edges",
    "lineage_nodes",
    "kpi_dependencies",
    "data_elements",
    "kpi_formulas",
    "kpi_definitions",
    "business_rules",
    "retailers",
    "activity_treatments",
    "transformation_steps",
    "kpis",
]
INSERT_ORDER = list(reversed(DERIVED_TABLES))


def _connect(database_url: Optional[str]):
    import psycopg

    url = database_url or os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL is not set. See README > Supabase setup.")
    # prepare_threshold=None keeps this working through Supabase's transaction pooler too.
    return psycopg.connect(url, autocommit=False, prepare_threshold=None)


def table_columns(cur, table: str) -> dict[str, tuple[str, bool, Any]]:
    """{column: (data_type, nullable, default value to use instead of NULL)}"""
    cur.execute(
        "select column_name, data_type, is_nullable, column_default from information_schema.columns "
        "where table_schema = 'public' and table_name = %s",
        (table,),
    )
    return {name: (dtype, nullable == "YES", _default_value(default)) for name, dtype, nullable, default in cur.fetchall()}


def _default_value(default: Optional[str]) -> Any:
    if default is None:
        return None
    d = default.split("::")[0].strip()
    if d in ("true", "false"):
        return d == "true"
    if d.lstrip("-").isdigit():
        return int(d)
    if d.startswith("'") and d.endswith("'"):
        inner = d[1:-1]
        if inner in ("[]", "{}"):
            return json.loads(inner)
        return inner
    if d.startswith("now("):
        from datetime import datetime, timezone

        return datetime.now(timezone.utc)
    return None


def _adapt(value: Any, meta: tuple[str, bool, Any]):
    from psycopg.types.json import Jsonb

    dtype, nullable, default = meta
    if value is None and not nullable:
        value = default
    if dtype == "jsonb":
        return None if value is None else Jsonb(value)
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return value


def upsert(cur, table: str, rows: Iterable[dict[str, Any]], conflict: str = "id",
           update: Optional[list[str]] = None, extra: Optional[dict[str, Any]] = None) -> int:
    rows = list(rows)
    if not rows:
        return 0
    cols_meta = table_columns(cur, table)
    if not cols_meta:
        raise RuntimeError(f"Table public.{table} does not exist. Run the Supabase migrations first.")
    extra = extra or {}
    keys: list[str] = []
    for r in rows:
        for k in list(r.keys()) + list(extra.keys()):
            if k in cols_meta and k not in keys:
                keys.append(k)
    dropped = sorted({k for r in rows for k in r if k not in cols_meta})
    if dropped:
        print(f"  note: {table}: fields not stored as columns: {', '.join(dropped)}", file=sys.stderr)
    col_sql = ", ".join(f'"{k}"' for k in keys)
    ph = ", ".join(["%s"] * len(keys))
    if update is None:
        update = [k for k in keys if k != conflict]
    on_conflict = (
        f"on conflict ({conflict}) do update set " + ", ".join(f'"{k}" = excluded."{k}"' for k in update)
        if update else f"on conflict ({conflict}) do nothing"
    )
    sql = f'insert into public."{table}" ({col_sql}) values ({ph}) {on_conflict}'
    data = []
    for r in rows:
        merged = {**r, **extra}
        data.append(tuple(_adapt(merged.get(k), cols_meta[k]) for k in keys))
    cur.executemany(sql, data)
    return len(rows)


def load_dataset(dataset: dict[str, Any], database_url: Optional[str] = None, job_id: Optional[str] = None,
                 conn=None) -> dict[str, Any]:
    """Load one market's dataset. Returns {'extraction_id': ..., 'rows': {table: n}}."""
    own = conn is None
    conn = conn or _connect(database_url)
    market = dataset["extraction_report"].get("market_id") or (dataset["kpis"][0]["market_id"] if dataset["kpis"] else "AU")
    counts: dict[str, int] = {}
    try:
        with conn.cursor() as cur:
            cur.execute("set constraints all deferred")
            counts["markets"] = upsert(cur, "markets", dataset["markets"], update=["name", "currency"])
            cur.execute("update public.markets set is_active = true where id = %s", (market,))

            docs = dataset["documents"]
            counts["documents"] = upsert(cur, "documents", docs,
                                         update=["file_name", "source_system", "current_version_id"])
            vers = [{**v, "is_current": True, "status": "completed",
                     "validation_status": "valid_with_warnings" if v.get("errors") else "valid"}
                    for v in dataset["document_versions"]]
            counts["document_versions"] = upsert(
                cur, "document_versions", vers,
                update=["status", "validation_status", "is_current", "sheets", "counts", "errors", "mappings_count"]
                + (["storage_path"] if any(v.get("storage_path") for v in vers) else []),
            )
            cur.execute("update public.document_versions set processed_at = now() where id = any(%s)",
                        ([v["id"] for v in vers],))
            # Older versions stay stored; they are just no longer the current one.
            cur.execute(
                "update public.document_versions set is_current = false, "
                "status = case when status = 'completed' then 'superseded' else status end "
                "where document_id = any(%s) and not (id = any(%s))",
                ([d["id"] for d in docs], [v["id"] for v in vers]),
            )
            counts["document_evidence"] = upsert(cur, "document_evidence", dataset["document_evidence"],
                                                 update=[], extra={"market_id": market})

            rep = dataset["extraction_report"]
            from psycopg.types.json import Jsonb

            cur.execute(
                "insert into public.extraction_reports (market_id, job_id, document_version_ids, counts, report) "
                "values (%s, %s, %s, %s, %s) returning id",
                (market, job_id, Jsonb([v["id"] for v in vers]), Jsonb(rep.get("counts", {})), Jsonb(rep)),
            )
            extraction_id = cur.fetchone()[0]

            for t in DERIVED_TABLES:
                cur.execute(f'delete from public."{t}" where market_id = %s', (market,))
            for t in INSERT_ORDER:
                counts[t] = upsert(cur, t, dataset.get(t, []),
                                   extra={"market_id": market, "extraction_id": extraction_id})
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        if own:
            conn.close()
    return {"extraction_id": str(extraction_id), "market_id": market, "rows": counts}


def upload_source_files(dataset: dict[str, Any], folder: str) -> None:
    """Copy each document's file into the private Storage bucket and record its path, so
    the hosted worker can rebuild the market later. Needs SUPABASE_URL and
    SUPABASE_SERVICE_ROLE_KEY."""
    import requests
    from urllib.parse import quote

    url = (os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    bucket = os.environ.get("SUPABASE_STORAGE_BUCKET", "sttm-documents")
    if not url or not key:
        raise SystemExit("--upload-files needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
    docs = {d["id"]: d for d in dataset["documents"]}
    for v in dataset["document_versions"]:
        d = docs[v["document_id"]]
        local = os.path.join(folder, v["file_name"])
        if not os.path.exists(local):
            print(f"  skip upload, file not found: {local}", file=sys.stderr)
            continue
        path = f"{d['market_id']}/{d['id']}/{v['id']}/{v['file_name']}"
        with open(local, "rb") as fh:
            r = requests.post(f"{url}/storage/v1/object/{bucket}/{quote(path)}", data=fh.read(), timeout=300,
                              headers={"Authorization": f"Bearer {key}", "apikey": key, "x-upsert": "true",
                                       "Content-Type": "application/octet-stream"})
        if r.status_code not in (200, 201):
            raise SystemExit(f"Storage upload failed for {v['file_name']}: {r.status_code} {r.text[:200]}")
        v["storage_path"] = path
        print(f"  stored {v['file_name']}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--file", default=os.path.join(here, "..", "data", "generated", "glossary.json"))
    ap.add_argument("--database-url", default=None)
    ap.add_argument("--upload-files", metavar="DIR", default=None,
                    help="also copy the source documents from DIR (e.g. data/input) into Supabase Storage")
    a = ap.parse_args()
    with open(a.file, encoding="utf-8") as fh:
        ds = json.load(fh)
    if a.upload_files:
        upload_source_files(ds, a.upload_files)
    res = load_dataset(ds, a.database_url)
    print(f"Loaded market {res['market_id']} (extraction {res['extraction_id']})")
    for t, n in res["rows"].items():
        print(f"  {t:22s} {n}")


if __name__ == "__main__":
    main()
