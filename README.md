# RGM Agentic Glossary

KPI definition and data lineage explorer for Revenue Growth Management. It reads the
STTM (source-to-target mapping) workbooks for each market and shows, for every KPI and
technical field:

- business definition, business formula and the exact STTM technical expression
- supporting data elements and multi-level dependencies (cycle-safe)
- interactive lineage, kept separate for **VF** and **PROMAX** (with a combined view)
- retailer-specific rules (for example Woolworths, Coles) with effective dates
- VF activity treatments (TERMS / MERGE / EXCLUDE / PRIMARY PROMOTION), exact names
- source evidence: document, worksheet and row for every fact, plus verification status

Nothing is invented. When no source defines a KPI the app shows
“Definition pending source validation.” Conflicts between documents (for example a
retailer rate that differs between an OLD and a NEW sheet) are kept and flagged, never
silently overwritten.

Pages: **Overview**, **KPI Explorer**, **Ask AI**, **Add Data**, **Document Library**.
Australia is the first market; UK, France, Germany, India, Malaysia and Other are ready
for data.

## How it fits together

```
Add Data upload ─► Supabase Storage (private) ─► processing_jobs row
                                                   │  (GitHub Actions worker, Python)
                                                   ▼
             parse workbook ─► validate ─► build glossary ─► load Postgres (one transaction)
                                                   │
Next.js app (Vercel) ◄── reads Supabase with the service role on the server only
```

| Part | Where |
| --- | --- |
| Web app (Next.js App Router, React, TypeScript, Tailwind, React Flow) | `app/`, `components/`, `lib/` |
| API routes | `app/api/*` |
| Extraction (Python: openpyxl, pandas, pydantic) | `scripts/rgm_extract/`, `scripts/*.py` |
| Database schema, RLS, storage bucket | `supabase/migrations/`, `supabase/seed.sql` |
| Background worker | `scripts/worker.py`, `.github/workflows/process-jobs.yml` |
| CI | `.github/workflows/ci.yml` |

## Install

Requirements: Node.js 20.9+ (22 recommended), Python 3.11+.

```bash
npm ci
python3 -m pip install -r requirements.txt
cp .env.example .env.local   # fill in what you have; everything is optional locally
```

## Run locally without any cloud services

1. Put the STTM workbooks in `data/input/` (they are git-ignored on purpose, because
   they are client documents):
   `STTM_AU_VF.xlsx`, `STTM_AU_PROMAX 2.xlsx`, and `VF Activity Treatment.xlsx` when available.
2. Extract:
   ```bash
   npm run extract           # = python3 scripts/run_pipeline.py
   ```
   This writes `data/generated/glossary.json` and `data/generated/extraction_report.{json,md}`.
3. Start the app: `npm run dev` and open http://localhost:3000.

With no Supabase settings the app reads `data/generated/glossary.json`, runs as a local
admin, and Add Data uploads are written to `data/input/` and extracted by a local worker
process.

### Extraction commands

| Command | What it does |
| --- | --- |
| `python3 scripts/extract_sttm.py` | Parse every workbook in `data/input/` (headers are detected, not fixed positions; every non-empty row is kept as evidence) |
| `python3 scripts/extract_business_rules.py` | Retailer rules, transformation steps, activity treatments, conflicts |
| `python3 scripts/extract_kpis.py` | KPIs, fields, definitions, formulas, dependencies |
| `python3 scripts/build_lineage.py` | VF and PROMAX lineage graphs |
| `python3 scripts/run_pipeline.py [--load]` | All of the above; `--load` also loads Supabase |
| `python3 scripts/load_supabase.py [--upload-files data/input]` | Load `glossary.json` into Supabase (idempotent); optionally store the source files |
| `python3 scripts/worker.py --pending` | Process waiting upload jobs (Supabase mode) |

The extraction report lists worksheets processed, duplicates, missing definitions,
unresolved formula references, rows that were kept but not interpreted, and conflicts.

## Supabase setup

1. Create a Supabase project.
2. Apply the schema: with the Supabase CLI run `supabase link` and `supabase db push`,
   or paste `supabase/migrations/20261216000000_init_glossary.sql` and then
   `supabase/seed.sql` into the SQL editor. Both are safe to run again.
   This creates all tables (markets, retailers, documents, document_versions, kpis,
   kpi_definitions, kpi_formulas, data_elements, lineage_nodes, lineage_edges,
   kpi_dependencies, business_rules, activity_treatments, document_evidence,
   processing_jobs, plus transformation_steps, conflicts, extraction_reports, profiles),
   Row Level Security (signed-in users can read; all writes go through the server), and
   the private storage bucket `sttm-documents`.
3. Load the current workbooks once:
   ```bash
   export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DATABASE_URL=...
   python3 scripts/run_pipeline.py
   python3 scripts/load_supabase.py --upload-files data/input
   ```
4. Users: enable Email sign-in under Authentication. Each new user gets the `viewer`
   role. Give uploaders the `editor` role (or `admin`):
   ```sql
   update public.profiles set role = 'editor' where email = 'name@company.com';
   ```

## Environment variables

See `.env.example`. Summary:

| Variable | Needed for | Browser? |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Sign-in | yes (public by design) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Reading data, uploads | **server only** |
| `DATABASE_URL` | Python loader and worker | worker only |
| `OPENAI_API_KEY` (+`OPENAI_MODEL`) or `AZURE_OPENAI_*` | Ask AI answers written by a model | **server only** |
| `GITHUB_WORKER_TOKEN`, `GITHUB_WORKER_REPO` | Starting the worker right after an upload | **server only** |
| `APP_BASIC_AUTH_USER`, `APP_BASIC_AUTH_PASSWORD` | Simple password gate if Supabase Auth is not used | server only |
| `MAX_UPLOAD_MB` | Upload limit (25 MB locally, at most 4 MB on Vercel) | server only |

Without an AI key, Ask AI still works: it quotes the best-matching source records with
their citations instead of writing a summary, and says so.

## Background worker

Python extraction does not run inside Vercel functions. Uploads therefore create a
`processing_jobs` row and the worker runs in GitHub Actions
(`.github/workflows/process-jobs.yml`):

- started by the app the moment a file is uploaded (`workflow_dispatch`, needs `GITHUB_WORKER_TOKEN`: a
  fine-grained token for this repository only with **Actions: Read and write**), and
- on a schedule as a safety net (GitHub may delay scheduled runs), and on demand from the Actions tab.

Add these repository secrets (Settings → Secrets and variables → Actions):
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`. Until they exist the
workflow reports that nothing was processed, and uploaded jobs stay in **Uploaded**; the
app says this plainly rather than pretending they are processing.

For each job the worker re-extracts the market from the current version of every
document (with the new upload replacing its older version), validates it, and loads it in
one transaction. If the file cannot be read the job is marked **Failed** with the reason
and the explorer keeps the previous data. Every version stays in storage and in
`document_versions`.

## Deployment (Vercel)

1. In Vercel, **Add New → Project → Import** this GitHub repository. Framework: Next.js
   (settings come from `vercel.json`). Pushes to `main` deploy to production; other
   branches and pull requests get preview deployments.
2. Add the environment variables above for Production (and Preview if wanted). Keep
   the service-role and AI keys as server variables, never `NEXT_PUBLIC_`.
3. A hosted deployment that has `SUPABASE_SERVICE_ROLE_KEY` but no sign-in configured
   refuses to serve pages (fail closed).

## Tests and CI

```bash
npm run typecheck && npm run lint && npm test && npm run build
python3 -m pytest tests/python          # extraction tests on synthetic workbooks
TEST_DATABASE_URL=postgresql://... python3 -m pytest tests/python   # + schema/loader tests
```

CI (`.github/workflows/ci.yml`) runs TypeScript checks, ESLint, unit tests, the
production build, the Python extraction tests and the schema/loader tests against
Postgres. Tests use synthetic workbooks with the same layouts as the real STTM files
(`tests/python/fixtures.py`), so no client data is needed in the repository.

## Security

- Supabase Auth with roles (viewer, editor, admin) checked in every API route.
- Row Level Security on every table; writes only through server-side code.
- Private storage bucket; no public URLs.
- Service-role and AI keys are read only in `lib/server/` (marked `server-only`).
- Uploads: type allow-list, content (magic bytes) check, size limit, sanitised names.
- No secrets in git: use `.env.local` locally and Vercel/GitHub secrets when hosted.
