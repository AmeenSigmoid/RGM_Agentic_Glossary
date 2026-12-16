-- RGM Agentic Glossary: initial schema
-- Identifiers for extracted records are deterministic text ids produced by the Python
-- extractor (sha1-based), so re-running an import updates rows instead of duplicating them.
-- Writes happen only through the service role (server routes and the extraction worker);
-- signed-in users get read access through Row Level Security.

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------ helpers
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ------------------------------------------------------------------ users & roles
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  role text not null default 'viewer' check (role in ('viewer', 'editor', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'viewer');
$$;

-- ------------------------------------------------------------------ reference
create table if not exists public.markets (
  id text primary key,
  name text not null,
  currency text,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.retailers (
  id text primary key,
  market_id text not null references public.markets (id),
  name text not null,
  aliases jsonb not null default '[]',
  evidence_count integer not null default 0,
  extraction_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists retailers_market_idx on public.retailers (market_id);

-- ------------------------------------------------------------------ documents
create table if not exists public.documents (
  id text primary key,
  market_id text not null references public.markets (id),
  file_name text not null,
  document_type text not null default 'STTM',
  source_system text,
  description text,
  current_version_id text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists documents_market_idx on public.documents (market_id);

create table if not exists public.document_versions (
  id text primary key,
  document_id text not null references public.documents (id) on delete cascade,
  version_no integer not null default 1,
  sha256 text not null,
  file_name text not null,
  storage_path text,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'processing', 'completed', 'failed', 'superseded')),
  validation_status text not null default 'pending'
    check (validation_status in ('pending', 'valid', 'valid_with_warnings', 'invalid')),
  is_current boolean not null default false,
  sheets jsonb not null default '[]',
  counts jsonb not null default '{}',
  errors jsonb not null default '[]',
  mappings_count integer not null default 0,
  uploaded_by uuid references auth.users (id) on delete set null,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (document_id, sha256)
);
create index if not exists document_versions_doc_idx on public.document_versions (document_id);

alter table public.documents
  drop constraint if exists documents_current_version_fk,
  add constraint documents_current_version_fk foreign key (current_version_id)
    references public.document_versions (id) on delete set null deferrable initially deferred;

-- Raw source rows. Kept per version, so older versions stay traceable.
create table if not exists public.document_evidence (
  id text primary key,
  market_id text references public.markets (id),
  document_id text not null references public.documents (id) on delete cascade,
  document_version_id text not null references public.document_versions (id) on delete cascade,
  document_name text not null,
  worksheet text,
  row_number integer,
  sheet_hidden boolean not null default false,
  sheet_kind text,
  cells jsonb not null default '{}',
  excerpt text,
  interpreted boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists document_evidence_version_idx on public.document_evidence (document_version_id);

create table if not exists public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  document_id text references public.documents (id) on delete cascade,
  document_version_id text references public.document_versions (id) on delete cascade,
  market_id text not null references public.markets (id),
  file_name text,
  document_type text,
  description text,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'processing', 'completed', 'failed')),
  error text,
  result jsonb,
  attempts integer not null default 0,
  requested_by uuid references auth.users (id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists processing_jobs_status_idx on public.processing_jobs (status, created_at);

create table if not exists public.extraction_reports (
  id uuid primary key default gen_random_uuid(),
  market_id text not null references public.markets (id),
  job_id uuid references public.processing_jobs (id) on delete set null,
  document_version_ids jsonb not null default '[]',
  counts jsonb not null default '{}',
  report jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists extraction_reports_market_idx on public.extraction_reports (market_id, created_at desc);

-- ------------------------------------------------------------------ KPIs and fields
create table if not exists public.kpis (
  id text primary key,
  market_id text not null references public.markets (id),
  key text not null,
  display_name text not null,
  category text not null,
  element_kind text not null check (element_kind in ('kpi', 'measure', 'technical')),
  is_kpi boolean not null default false,
  featured_label text,
  aliases jsonb not null default '[]',
  abbreviations jsonb not null default '[]',
  data_types jsonb not null default '[]',
  layers jsonb not null default '[]',
  source_systems jsonb not null default '[]',
  verification_status text not null default 'pending'
    check (verification_status in ('source_extracted', 'conflict', 'glossary_only', 'superseded_only', 'pending')),
  status_note text,
  differs_by_source boolean not null default false,
  superseded_only boolean not null default false,
  formula_count integer not null default 0,
  search_text text,
  extraction_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (market_id, key)
);
create index if not exists kpis_market_idx on public.kpis (market_id, category);

create table if not exists public.kpi_definitions (
  id text primary key,
  market_id text not null references public.markets (id),
  kpi_id text not null references public.kpis (id) on delete cascade,
  level text not null,
  text text not null,
  source_label text,
  source_system text,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists kpi_definitions_kpi_idx on public.kpi_definitions (kpi_id);

create table if not exists public.kpi_formulas (
  id text primary key,
  market_id text not null references public.markets (id),
  kpi_id text not null references public.kpis (id) on delete cascade,
  source_system text not null,
  layer text not null,
  variant text,
  block text,
  formula_type text not null,
  technical_formula text not null,
  business_formula text,
  reading text,
  components jsonb not null default '[]',
  unresolved jsonb not null default '[]',
  deprecated boolean not null default false,
  hidden_sheet boolean not null default false,
  note text,
  conflict_group text,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists kpi_formulas_kpi_idx on public.kpi_formulas (kpi_id);

create table if not exists public.data_elements (
  id text primary key,
  market_id text not null references public.markets (id),
  kpi_id text not null references public.kpis (id) on delete cascade,
  source_system text,
  layer text,
  column_name text,
  table_name text,
  data_type text,
  mapping_value text,
  comment text,
  notes jsonb not null default '{}',
  document_id text,
  document_version_id text,
  deprecated boolean not null default false,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists data_elements_kpi_idx on public.data_elements (kpi_id);

create table if not exists public.kpi_dependencies (
  id text primary key,
  market_id text not null references public.markets (id),
  kpi_id text not null references public.kpis (id) on delete cascade,
  depends_on_kpi_id text not null references public.kpis (id) on delete cascade,
  source_system text,
  layer text,
  relation text,
  formula_id text,
  approximate_match boolean not null default false,
  deprecated boolean not null default false,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists kpi_dependencies_kpi_idx on public.kpi_dependencies (kpi_id);
create index if not exists kpi_dependencies_dep_idx on public.kpi_dependencies (depends_on_kpi_id);

-- ------------------------------------------------------------------ lineage
create table if not exists public.lineage_nodes (
  id text primary key,
  market_id text not null references public.markets (id),
  node_type text not null,
  layer text not null,
  source_system text,
  label text not null,
  source_table text,
  source_column text,
  target_table text,
  target_column text,
  transformation text,
  kpi_id text references public.kpis (id) on delete cascade,
  details jsonb not null default '{}',
  evidence_id text,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists lineage_nodes_market_idx on public.lineage_nodes (market_id);
create index if not exists lineage_nodes_kpi_idx on public.lineage_nodes (kpi_id);

create table if not exists public.lineage_edges (
  id text primary key,
  market_id text not null references public.markets (id),
  from_node_id text not null references public.lineage_nodes (id) on delete cascade,
  to_node_id text not null references public.lineage_nodes (id) on delete cascade,
  source_system text not null,
  relation text,
  transformation text,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists lineage_edges_to_idx on public.lineage_edges (to_node_id);
create index if not exists lineage_edges_from_idx on public.lineage_edges (from_node_id);

create table if not exists public.transformation_steps (
  id text primary key,
  market_id text not null references public.markets (id),
  source_system text,
  step_label text,
  title text,
  text text,
  notes jsonb not null default '[]',
  context text,
  retailer_scope jsonb not null default '[]',
  deprecated boolean not null default false,
  hidden_sheet boolean not null default false,
  "column" text,
  search_text text,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists transformation_steps_market_idx on public.transformation_steps (market_id);

-- ------------------------------------------------------------------ rules
create table if not exists public.business_rules (
  id text primary key,
  market_id text not null references public.markets (id),
  retailer_id text references public.retailers (id) on delete set null,
  retailer_name text,
  retailer_scope jsonb not null default '[]',
  rule_name text not null,
  topic text,
  rule_value text,
  formula text,
  effective_date date,
  effective_date_text text,
  source_system text,
  status text,
  rule_kind text,
  conflict_group text,
  conflict_note text,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists business_rules_market_idx on public.business_rules (market_id, retailer_id);

create table if not exists public.activity_treatments (
  id text primary key,
  market_id text not null references public.markets (id),
  activity_name text not null,
  treatment text not null,
  source_system text,
  conflict boolean not null default false,
  conflict_note text,
  related_note text,
  evidence_id text,
  document_name text,
  worksheet text,
  row_number integer,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists activity_treatments_market_idx on public.activity_treatments (market_id);

create table if not exists public.conflicts (
  id text primary key,
  market_id text not null references public.markets (id),
  kind text not null,
  severity text,
  subject text,
  description text,
  items jsonb not null default '[]',
  kpi_id text references public.kpis (id) on delete cascade,
  extraction_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists conflicts_market_idx on public.conflicts (market_id);

-- ------------------------------------------------------------------ timestamps
do $$
declare t text;
begin
  foreach t in array array['profiles','markets','retailers','documents','document_versions','processing_jobs','kpis']
  loop
    execute format('drop trigger if exists %1$s_updated_at on public.%1$s', t);
    execute format('create trigger %1$s_updated_at before update on public.%1$s
                    for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ row level security
do $$
declare t text;
begin
  foreach t in array array['markets','retailers','documents','document_versions','document_evidence',
    'processing_jobs','extraction_reports','kpis','kpi_definitions','kpi_formulas','data_elements',
    'kpi_dependencies','lineage_nodes','lineage_edges','transformation_steps','business_rules',
    'activity_treatments','conflicts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "signed-in users can read" on public.%I', t);
    execute format('create policy "signed-in users can read" on public.%I for select to authenticated using (true)', t);
  end loop;
end $$;

alter table public.profiles enable row level security;
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select to authenticated
  using (id = auth.uid() or public.app_role() = 'admin');
drop policy if exists "admins manage roles" on public.profiles;
create policy "admins manage roles" on public.profiles for update to authenticated
  using (public.app_role() = 'admin') with check (public.app_role() = 'admin');

-- ------------------------------------------------------------------ private storage
insert into storage.buckets (id, name, public, file_size_limit)
values ('sttm-documents', 'sttm-documents', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
-- No storage policies are created on purpose: only the service role (server routes and
-- the worker) can read or write uploaded source documents.
