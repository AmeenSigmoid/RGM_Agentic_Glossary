"use client";
import { useMemo, useState } from "react";
import type { BusinessRule, Conflict, Retailer } from "@/lib/types";
import { useMarket } from "../MarketContext";
import { Badge, Card, Empty, Spinner } from "../ui";
import { useApi } from "../useApi";
import { RuleTable } from "./KpiDetailView";

export function RulesBrowser() {
  const { market } = useMarket();
  const { data } = useApi<{ retailers: Retailer[]; rules: BusinessRule[]; conflicts: Conflict[] }>(`/api/rules?market=${market}`);
  const [retailer, setRetailer] = useState("ALL");
  const [topic, setTopic] = useState("ALL");
  const [q, setQ] = useState("");
  const [showSuperseded, setShowSuperseded] = useState(false);
  const topics = useMemo(() => [...new Set((data?.rules ?? []).map((r) => r.topic))].sort(), [data]);
  const rows = useMemo(() => {
    const t = q.toLowerCase();
    return (data?.rules ?? []).filter(
      (r) =>
        (retailer === "ALL" || r.retailer_name === retailer || (retailer !== "All retailers" && r.retailer_scope.includes(retailer))) &&
        (topic === "ALL" || r.topic === topic) &&
        (showSuperseded || r.status !== "superseded") &&
        (!t || `${r.rule_name} ${r.formula} ${r.rule_value}`.toLowerCase().includes(t)),
    ).sort((a, b) => Number(b.rule_kind === "retailer_rule") - Number(a.rule_kind === "retailer_rule"));
  }, [data, retailer, topic, q, showSuperseded]);
  if (!data) return <Card><Spinner /></Card>;
  return (
    <Card title="Business rules (as documented in the STTM)">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={retailer} onChange={(e) => setRetailer(e.target.value)} className="rounded-lg border border-navy-600 bg-navy-900 px-2 py-1.5 text-sm">
          <option value="ALL">All retailers</option>
          {data.retailers.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
          <option value="All retailers">Rules for every retailer</option>
        </select>
        <select value={topic} onChange={(e) => setTopic(e.target.value)} className="rounded-lg border border-navy-600 bg-navy-900 px-2 py-1.5 text-sm">
          <option value="ALL">All topics</option>
          {topics.map((t) => <option key={t}>{t}</option>)}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rule text…" className="min-w-48 flex-1 rounded-lg border border-navy-600 bg-navy-900 px-3 py-1.5 text-sm placeholder:text-ink-500" />
        <label className="flex items-center gap-1 text-xs text-ink-400"><input type="checkbox" checked={showSuperseded} onChange={(e) => setShowSuperseded(e.target.checked)} /> include superseded</label>
        <Badge tone="muted">{rows.length} rules</Badge>
      </div>
      {data.conflicts.length > 0 && (
        <div className="mb-3 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-red-100">
          {data.conflicts.map((c) => <p key={c.id}>⚠ {c.subject}: {c.description}</p>)}
        </div>
      )}
      {rows.length ? <RuleTable rules={rows.slice(0, 300)} /> : <Empty title="No rules match these filters." />}
    </Card>
  );
}
