import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { buildIndex, emptyDataset, GlossaryIndex } from "@/lib/glossary";
import type { Dataset } from "@/lib/types";
import { supabaseEnabled } from "./env";
import { supabaseAdmin } from "./supabase";

const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; idx: GlossaryIndex; source: DataSource; mtime?: number }>();
export type DataSource = "supabase" | "local-json" | "empty";

export const LOCAL_DATASET = path.join(process.cwd(), "data", "generated", "glossary.json");

const MARKET_TABLES = [
  "kpis",
  "kpi_definitions",
  "kpi_formulas",
  "data_elements",
  "kpi_dependencies",
  "lineage_nodes",
  "lineage_edges",
  "business_rules",
  "activity_treatments",
  "transformation_steps",
  "conflicts",
  "retailers",
  "documents",
] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST builder generics are table-specific
type Filter = (q: any) => any;

async function fetchAll<T = Record<string, unknown>>(table: string, filter?: Filter): Promise<T[]> {
  const sb = supabaseAdmin();
  const out: T[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    let q = sb.from(table).select("*").range(from, from + size - 1).order("id");
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < size) break;
  }
  return out;
}

async function loadFromSupabase(market: string): Promise<Dataset> {
  const ds = emptyDataset();
  const results = await Promise.all(
    MARKET_TABLES.map((t) => fetchAll(t, (q) => q.eq("market_id", market))),
  );
  const target = ds as unknown as Record<string, unknown[]>;
  MARKET_TABLES.forEach((t, i) => (target[t] = results[i]));
  ds.markets = await fetchAll<Dataset["markets"][number]>("markets");
  const docIds = ds.documents.map((d) => d.id);
  const versionIds = ds.documents.map((d) => d.current_version_id).filter(Boolean) as string[];
  if (docIds.length) {
    ds.document_versions = await fetchAll<Dataset["document_versions"][number]>("document_versions", (q) => q.in("document_id", docIds));
    ds.document_evidence = versionIds.length
      ? await fetchAll<Dataset["document_evidence"][number]>("document_evidence", (q) => q.in("document_version_id", versionIds))
      : [];
  }
  const { data: rep } = await supabaseAdmin()
    .from("extraction_reports")
    .select("report, created_at")
    .eq("market_id", market)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  ds.extraction_report = rep?.report ?? null;
  ds.generated_at = rep?.created_at ?? null;
  return ds;
}

async function loadFromJson(): Promise<Dataset | null> {
  try {
    const raw = await fs.readFile(LOCAL_DATASET, "utf-8");
    return { ...emptyDataset(), ...JSON.parse(raw) } as Dataset;
  } catch {
    return null;
  }
}

export async function getIndex(market = "AU"): Promise<{ idx: GlossaryIndex; source: DataSource }> {
  const hit = cache.get(market);
  let mtime: number | undefined;
  if (!supabaseEnabled()) {
    mtime = await fs.stat(LOCAL_DATASET).then((s) => s.mtimeMs).catch(() => undefined);
  }
  if (hit && Date.now() - hit.at < TTL_MS && hit.mtime === mtime) return { idx: hit.idx, source: hit.source };
  let ds: Dataset | null = null;
  let source: DataSource = "empty";
  if (supabaseEnabled()) {
    ds = await loadFromSupabase(market);
    source = "supabase";
  } else {
    ds = await loadFromJson();
    source = ds ? "local-json" : "empty";
  }
  const idx = buildIndex(ds ?? emptyDataset());
  cache.set(market, { at: Date.now(), idx, source, mtime });
  return { idx, source };
}

export function invalidateDataset(market?: string) {
  if (market) cache.delete(market);
  else cache.clear();
}
