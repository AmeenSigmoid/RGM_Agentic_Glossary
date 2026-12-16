"""Database tests: apply the migrations to a scratch Postgres and load a dataset twice.

Runs when TEST_DATABASE_URL points at an empty Postgres database (CI starts one);
skipped otherwise."""
import os

import pytest

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@pytest.fixture(scope="module")
def conn():
    import psycopg

    c = psycopg.connect(URL, autocommit=True)
    c.execute("drop schema if exists public cascade; create schema public;")
    c.execute("drop schema if exists auth cascade; drop schema if exists storage cascade;")
    files = [os.path.join(ROOT, "tests", "sql", "supabase_stub.sql")]
    mig = os.path.join(ROOT, "supabase", "migrations")
    files += [os.path.join(mig, f) for f in sorted(os.listdir(mig))]
    files += [os.path.join(ROOT, "supabase", "seed.sql")]
    for f in files + files[1:]:  # second pass proves the migrations are re-runnable
        c.execute(open(f, encoding="utf-8").read())
    c.autocommit = False
    yield c
    c.close()


def count(conn, table):
    with conn.cursor() as cur:
        cur.execute(f"select count(*) from public.{table}")
        return cur.fetchone()[0]


def test_load_is_idempotent(conn, dataset):
    from load_supabase import load_dataset

    first = load_dataset(dataset, conn=conn)
    second = load_dataset(dataset, conn=conn)
    assert first["rows"] == second["rows"]
    assert count(conn, "kpis") == len(dataset["kpis"])
    assert count(conn, "lineage_edges") == len(dataset["lineage_edges"])
    assert count(conn, "extraction_reports") == 2


def test_rls_is_enabled_everywhere(conn):
    with conn.cursor() as cur:
        cur.execute("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace "
                    "where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity")
        assert cur.fetchall() == []


def test_failed_load_changes_nothing(conn, dataset):
    from load_supabase import load_dataset

    before = count(conn, "kpis")
    broken = {**dataset, "kpi_formulas": dataset["kpi_formulas"] + [{**dataset["kpi_formulas"][0], "id": "x", "kpi_id": "missing"}]}
    with pytest.raises(Exception):
        load_dataset(broken, conn=conn)
    assert count(conn, "kpis") == before


def test_storage_bucket_is_private(conn):
    with conn.cursor() as cur:
        cur.execute("select public from storage.buckets where id = 'sttm-documents'")
        assert cur.fetchone() == (False,)
