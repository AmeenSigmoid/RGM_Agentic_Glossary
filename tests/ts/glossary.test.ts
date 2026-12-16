import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  buildIndex,
  dependencyTree,
  emptyDataset,
  kpiDetail,
  PENDING_TEXT,
  searchKpis,
  summarise,
  upstreamLineage,
  type DependencyNode,
} from "@/lib/glossary";
import { buildFacts, formatCitation, retrieve } from "@/lib/retrieval";
import type { Dataset } from "@/lib/types";

// Synthetic dataset built from tests/python/fixtures.py (no client data).
const ds = {
  ...emptyDataset(),
  ...JSON.parse(readFileSync(path.join(__dirname, "..", "fixtures", "sample_glossary.json"), "utf-8")),
} as Dataset;
const idx = buildIndex(ds);
const byKey = (key: string) => ds.kpis.find((k) => k.key === key)!;

describe("search", () => {
  const items = summarise(idx, "AU");

  it("finds KPIs by abbreviation and puts exact matches first", () => {
    const res = searchKpis(items, "K-ROI");
    expect(res[0].key).toBe("K_ROI");
  });

  it("finds technical columns", () => {
    expect(searchKpis(items, "TOTAL_CIW_LC").map((k) => k.key)).toContain("TOTAL_CIW");
  });

  it("filters by category", () => {
    const res = searchKpis(items, "", ["Returns"]);
    expect(res.length).toBeGreaterThan(0);
    expect(res.every((k) => k.category === "Returns")).toBe(true);
  });

  it("returns nothing for an unknown term", () => {
    expect(searchKpis(items, "zzzz-not-a-kpi")).toEqual([]);
  });
});

describe("dependencies", () => {
  it("builds a multi-level tree", () => {
    const tree = dependencyTree(idx, byKey("K_ROI").id)!;
    const names = tree.children.map((c) => c.key);
    expect(names).toContain("TOTAL_CIW");
    expect(names).toContain("MFR_GROSS_PROFIT_INCR");
    const gp = tree.children.find((c) => c.key === "MFR_GROSS_PROFIT_INCR")!;
    expect(gp.children.map((c) => c.key)).toContain("PROMO_GROSS_PROFIT");
  });

  it("cuts cycles instead of looping forever", () => {
    const tree = dependencyTree(idx, byKey("LOOP_A").id)!;
    const flat: DependencyNode[] = [];
    const walk = (n: DependencyNode) => {
      flat.push(n);
      n.children.forEach(walk);
    };
    walk(tree);
    expect(flat.some((n) => n.cycle && n.key === "LOOP_A")).toBe(true);
    expect(flat.length).toBeLessThan(10);
  });
});

describe("lineage", () => {
  it("keeps VF and PROMAX paths separate", () => {
    const id = byKey("K_ROI").id;
    const vf = upstreamLineage(idx, id, "VF");
    const px = upstreamLineage(idx, id, "PROMAX");
    const all = upstreamLineage(idx, id, "ALL");
    expect(vf.edges.length).toBeGreaterThan(0);
    expect(vf.edges.every((e) => e.source_system === "VF")).toBe(true);
    expect(px.edges.every((e) => e.source_system === "PROMAX")).toBe(true);
    expect(all.edges.length).toBe(vf.edges.length + px.edges.length);
  });
});

describe("KPI detail", () => {
  it("shows the pending text when no source defines a KPI", () => {
    const d = kpiDetail(idx, byKey("TRADE_SPEND").id)!;
    expect(d.formulas).toHaveLength(0);
    expect(d.plainDefinition.text).toBe(PENDING_TEXT);
  });

  it("keeps the exact technical formula", () => {
    const d = kpiDetail(idx, byKey("K_ROI").id)!;
    expect(d.formulas.map((f) => f.technical_formula)).toContain(
      "MFR GROSS PROFIT INCR / (TOTAL_CIW_LC-TOTAL_BASE_CIW_LC)",
    );
  });
});

describe("Ask AI retrieval", () => {
  const facts = buildFacts(ds, "AU");

  it("retrieves the formula for a named KPI with a citation", () => {
    const res = retrieve(ds, "How is K-ROI calculated?", "AU", 5, facts, idx);
    expect(res[0].kpi_id).toBe(byKey("K_ROI").id);
    expect(formatCitation(res[0].citation)).toMatch(/STTM_TEST_(VF|PROMAX)\.xlsx › .+ › row \d+/);
  });

  it("finds retailer rules", () => {
    const res = retrieve(ds, "What is the Base CIW rate for Woolworths?", "AU", 5, facts, idx);
    expect(res.some((f) => f.kind === "rule" && /15\.00%/.test(f.text))).toBe(true);
  });

  it("returns nothing for unrelated questions", () => {
    expect(retrieve(ds, "qwertyuiop asdfgh", "AU", 5, facts, idx)).toEqual([]);
  });
});
