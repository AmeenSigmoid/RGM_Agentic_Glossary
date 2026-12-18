#!/usr/bin/env python3
"""Extraction worker: turns uploaded documents into glossary data.

Two modes:

  Supabase (hosted):  python scripts/worker.py --pending        # every waiting job
                      python scripts/worker.py --job <uuid>     # one job
    Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL. Runs in GitHub
    Actions (.github/workflows/process-jobs.yml), triggered by the app on upload and on
    a schedule, because Python extraction does not fit in Vercel functions.

  Local (development): python scripts/worker.py --local --job <id>
    Used by `npm run dev` uploads: re-extracts everything in data/input and rewrites
    data/generated/glossary.json, tracking status in data/local_jobs.json.

For each job the worker re-extracts the market from the current version of every
document, with the uploaded version in place of its older one. Nothing is published
unless the new file parses; a failed job leaves the explorer on the last good data.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import sys
import tempfile
import time
import traceback
from datetime import datetime, timezone
from typing import Any, Optional

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from rgm_extract.build import build_dataset  # noqa: E402
from rgm_extract.models import ParsedDocument  # noqa: E402
from rgm_extract.parse import detect_source_system, parse_any  # noqa: E402
from rgm_extract.pipeline import GENERATED_DIR, INPUT_DIR, ROOT, input_files, save_parsed, write_outputs  # noqa: E402

LOCAL_JOBS = os.path.join(ROOT, "data", "local_jobs.json")
SOURCE_BY_TYPE = {"STTM_VF": "VF", "STTM_PROMAX": "PROMAX", "ACTIVITY_TREATMENT": "VF", "GLOSSARY": "GLOBAL"}
STALE_PROCESSING_MIN = 30


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def job_result(ds: dict[str, Any], new_doc: Optional[ParsedDocument] = None) -> dict[str, Any]:
    c = ds["extraction_report"]["counts"]
    res = {
        "kpis": c.get("kpis", 0),
        "technical_fields": c.get("technical_fields", 0),
        "mappings": c.get("lineage_edges", 0),
        "business_rules": c.get("business_rules", 0),
        "activity_treatments": c.get("activity_treatments", 0),
        "conflicts": c.get("conflicts", 0),
        "warnings": [],
    }
    if new_doc is not None:
        interpreted = [s for s in new_doc.sheets if s.kind not in ("notes", "sample_table")]
        res["document_rows"] = len(new_doc.evidence)
        res["document_mappings"] = (len(new_doc.column_mappings) + len(new_doc.intermediate_fields)
                                    + len(new_doc.star_schema))
        if new_doc.errors:
            res["warnings"].extend(new_doc.errors)
        if new_doc.sheets and not interpreted:
            res["warnings"].append("No STTM, glossary, rule or activity-treatment layout was recognised in this "
                                   "file. Its rows are stored as source evidence only.")
        if not new_doc.sheets and new_doc.file_name.lower().endswith((".png", ".jpg", ".jpeg")):
            res["warnings"].append("Images are stored for reference; no text is extracted from them.")
    return res


def source_for(document_type: Optional[str], stored: Optional[str], file_name: str = "") -> Optional[str]:
    """Source system for a document. A file name that clearly says PROMAX or VF wins over
    the document type picked in the upload form, so a mislabelled upload cannot turn a
    PROMAX workbook into VF lineage."""
    detected = detect_source_system(file_name) if file_name else "UNKNOWN"
    if detected != "UNKNOWN":
        return detected
    s = stored if stored and stored != "UNKNOWN" else SOURCE_BY_TYPE.get(document_type or "")
    return s or None


# ====================================================================== local mode
@contextlib.contextmanager
def _locked_jobs():
    import fcntl

    os.makedirs(os.path.dirname(LOCAL_JOBS), exist_ok=True)
    with open(LOCAL_JOBS + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            jobs = json.load(open(LOCAL_JOBS, encoding="utf-8")) if os.path.exists(LOCAL_JOBS) else []
        except json.JSONDecodeError:
            jobs = []
        yield jobs
        tmp = LOCAL_JOBS + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(jobs, fh, indent=1)
        os.replace(tmp, LOCAL_JOBS)


def _set_local(job_id: str, **fields: Any) -> Optional[dict[str, Any]]:
    with _locked_jobs() as jobs:
        for j in jobs:
            if j["id"] == job_id:
                j.update(fields, updated_at=now())
                return dict(j)
    return None


def run_local(job_id: str, market: str = "AU") -> int:
    job = _set_local(job_id, status="processing", error=None)
    if job is None:
        print(f"Job {job_id} not found in {LOCAL_JOBS}", file=sys.stderr)
        return 1
    try:
        with _locked_jobs() as jobs:
            meta = {}
            for j in reversed(jobs):  # oldest first, newest wins
                if j.get("file_name") and j.get("document_type"):
                    meta[j["file_name"]] = j["document_type"]
        docs = []
        new_doc = None
        for path in input_files(INPUT_DIR):
            name = os.path.basename(path)
            dtype = meta.get(name)
            doc = parse_any(path, market_id=market, document_type=dtype or "STTM",
                            source_system=source_for(dtype, None, name))
            docs.append(doc)
            if name == job.get("file_name"):
                new_doc = doc
        if not docs:
            raise RuntimeError("No supported documents found in data/input.")
        ds = build_dataset(docs, market)
        save_parsed(docs, GENERATED_DIR)
        write_outputs(ds, GENERATED_DIR)
        _set_local(job_id, status="completed", result=job_result(ds, new_doc))
        return 0
    except Exception as exc:  # report the failure on the job instead of crashing silently
        traceback.print_exc()
        _set_local(job_id, status="failed", error=f"{type(exc).__name__}: {exc}")
        return 1


# ====================================================================== supabase mode
class Supa:
    def __init__(self) -> None:
        self.url = (os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
        self.key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        self.bucket = os.environ.get("SUPABASE_STORAGE_BUCKET", "sttm-documents")
        if not self.url or not self.key or not os.environ.get("DATABASE_URL"):
            raise SystemExit("Worker needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL.")

    def download(self, storage_path: str, dest: str) -> None:
        import requests
        from urllib.parse import quote

        r = requests.get(
            f"{self.url}/storage/v1/object/{self.bucket}/{quote(storage_path)}",
            headers={"Authorization": f"Bearer {self.key}", "apikey": self.key},
            timeout=120,
        )
        if r.status_code != 200:
            raise RuntimeError(f"Could not download {storage_path} from storage ({r.status_code}).")
        with open(dest, "wb") as fh:
            fh.write(r.content)


def _claim(cur, job_id: Optional[str]) -> Optional[dict[str, Any]]:
    """Atomically move one job to 'processing' so two workers never process it twice."""
    cond = "id = %s" if job_id else "true"
    params: tuple = (job_id,) if job_id else ()
    cur.execute(
        f"""update public.processing_jobs set status = 'processing', started_at = now(),
                attempts = attempts + 1, error = null
            where id = (
              select id from public.processing_jobs
              where {cond} and (status = 'uploaded' or
                    (status = 'processing' and started_at < now() - interval '{STALE_PROCESSING_MIN} minutes'))
              order by created_at limit 1 for update skip locked)
            returning id, document_id, document_version_id, market_id, file_name, document_type""",
        params,
    )
    row = cur.fetchone()
    if not row:
        return None
    keys = ["id", "document_id", "document_version_id", "market_id", "file_name", "document_type"]
    return dict(zip(keys, row))


def _finish(conn, job_id: str, status: str, result: Optional[dict] = None, error: Optional[str] = None,
            version_id: Optional[str] = None) -> None:
    from psycopg.types.json import Jsonb

    with conn.cursor() as cur:
        cur.execute(
            "update public.processing_jobs set status = %s, result = %s, error = %s, finished_at = now() where id = %s",
            (status, Jsonb(result) if result is not None else None, error, job_id),
        )
        if status == "failed" and version_id:
            cur.execute(
                "update public.document_versions set status = 'failed', validation_status = 'invalid', "
                "errors = %s where id = %s and not is_current",
                (Jsonb([error]), version_id),
            )
    conn.commit()


def process_job(conn, supa: Supa, job: dict[str, Any]) -> None:
    from load_supabase import load_dataset

    market = job["market_id"]
    with conn.cursor() as cur:
        cur.execute(
            """select d.id, d.file_name, d.document_type, d.source_system, v.id, v.storage_path
               from public.documents d join public.document_versions v on v.id = d.current_version_id
               where d.market_id = %s and d.id <> coalesce(%s, '')""",
            (market, job["document_id"]),
        )
        current = cur.fetchall()
        target = None
        if job["document_version_id"]:
            cur.execute(
                """select d.id, d.file_name, d.document_type, d.source_system, v.id, v.storage_path
                   from public.document_versions v join public.documents d on d.id = v.document_id
                   where v.id = %s""",
                (job["document_version_id"],),
            )
            target = cur.fetchone()
        elif job["document_id"]:
            cur.execute(
                """select d.id, d.file_name, d.document_type, d.source_system, v.id, v.storage_path
                   from public.documents d join public.document_versions v on v.document_id = d.id
                   where d.id = %s order by v.created_at desc limit 1""",
                (job["document_id"],),
            )
            target = cur.fetchone()
        cur.execute("update public.document_versions set status = 'processing' where id = %s and not is_current",
                    (target[4] if target else None,))
    conn.commit()

    rows = list(current) + ([target] if target else [])
    if not rows:
        raise RuntimeError("There are no stored documents for this market.")
    docs: list[ParsedDocument] = []
    new_doc = None
    with tempfile.TemporaryDirectory() as tmp:
        for i, (doc_id, file_name, dtype, stored_source, ver_id, storage_path) in enumerate(rows):
            if not storage_path:
                raise RuntimeError(
                    f"'{file_name}' has no stored file in Supabase Storage, so the market cannot be rebuilt. "
                    "Upload it once through Add Data, or load it with "
                    "`python scripts/load_supabase.py --upload-files data/input`."
                )
            local = os.path.join(tmp, f"{i}_{os.path.basename(file_name)}")
            supa.download(storage_path, local)
            try:
                doc = parse_any(local, market_id=market, document_type=dtype or "STTM",
                                source_system=source_for(dtype, stored_source, file_name), file_name=file_name)
            except Exception as exc:
                raise RuntimeError(f"Could not read '{file_name}'. Check that it opens in Excel/Word and is "
                                   f"not password-protected. Details: {type(exc).__name__}: {exc}") from exc
            docs.append(doc)
            if target and ver_id == target[4]:
                new_doc = doc
    if new_doc is not None and target is not None and new_doc.document_version_id != target[4]:
        raise RuntimeError("The downloaded file does not match the uploaded version (checksum mismatch).")
    ds = build_dataset(docs, market)
    # keep storage paths and descriptions on the rows the loader upserts
    paths = {r[4]: r[5] for r in rows}
    for v in ds["document_versions"]:
        v["storage_path"] = paths.get(v["id"])
    load_dataset(ds, job_id=job["id"], conn=conn)
    _finish(conn, job["id"], "completed", job_result(ds, new_doc))


def run_supabase(job_id: Optional[str], pending: bool) -> int:
    import psycopg

    supa = Supa()
    failures = 0
    with psycopg.connect(os.environ["DATABASE_URL"], prepare_threshold=None) as conn:
        while True:
            with conn.cursor() as cur:
                job = _claim(cur, job_id)
            conn.commit()
            if not job:
                if job_id:
                    print(f"Job {job_id} is not waiting to be processed.")
                break
            started = time.time()
            print(f"Processing job {job['id']} ({job['file_name']})")
            try:
                process_job(conn, supa, job)
                print(f"  completed in {time.time() - started:.1f}s")
            except Exception as exc:
                conn.rollback()
                traceback.print_exc()
                failures += 1
                _finish(conn, job["id"], "failed", error=f"{type(exc).__name__}: {exc}"[:2000],
                        version_id=job.get("document_version_id"))
            if job_id or not pending:
                break
    return 1 if failures else 0


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="development mode (data/input + local_jobs.json)")
    ap.add_argument("--job", help="process one job id")
    ap.add_argument("--pending", action="store_true", help="process every waiting job (Supabase mode)")
    ap.add_argument("--market", default="AU")
    a = ap.parse_args()
    if a.local:
        if not a.job:
            ap.error("--local needs --job")
        sys.exit(run_local(a.job, a.market))
    if not a.job and not a.pending:
        ap.error("give --job <id> or --pending")
    sys.exit(run_supabase(a.job, a.pending))


if __name__ == "__main__":
    main()
