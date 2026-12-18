"use client";
import clsx from "clsx";
import { useMemo, useState } from "react";
import type { ActivityTreatment, TransformationStep } from "@/lib/types";
import { SourceRef } from "../EvidenceModal";
import { useMarket } from "../MarketContext";
import { Badge, Card, Empty, Spinner, SystemBadge } from "../ui";
import { useApi } from "../useApi";


export function ActivityBrowser() {
  const { market } = useMarket();
  const { data } = useApi<{ items: ActivityTreatment[]; usedInSteps: TransformationStep[] }>(`/api/activity-treatments?market=${market}`);
  const [filter, setFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const grouped = useMemo(() => {
    const m = new Map<string, ActivityTreatment[]>();
    for (const a of data?.items ?? []) m.set(a.activity_name, [...(m.get(a.activity_name) ?? []), a]);
    return [...m.entries()]
      .filter(([name, rows]) => (filter === "ALL" || rows.some((r) => r.treatment === filter)) && (!q || name.toLowerCase().includes(q.toLowerCase())))
      .sort((a, b) => a[0].localeCompare(b[0]));
  }, [data, filter, q]);
  if (!data) return <Card><Spinner /></Card>;
  const treatments = [...new Set(data.items.map((a) => a.treatment))].sort();
  return (
    <div className="space-y-4">
      <Card title="VF activity treatment">
        <p className="mb-3 text-sm text-ink-300">
          Activity names and treatments are shown exactly as written in the workbook. Activities not listed here have no documented treatment; the app does not guess one.
        </p>
        <div className="mb-3 grid gap-2 md:grid-cols-4">
          {treatments.map((t) => (
            <button key={t} onClick={() => setFilter(filter === t ? "ALL" : t)} className={clsx("rounded-xl border p-3 text-left text-xs", filter === t ? "border-accent bg-accent/10" : "border-navy-700 hover:border-navy-600")}>
              <p className="text-sm font-semibold">{t}</p>
              <p className="mt-1 text-ink-300">{new Set(data.items.filter((a) => a.treatment === t).map((a) => a.activity_name)).size} activities</p>
            </button>
          ))}
        </div>
        <p className="mb-3 text-[11px] text-ink-500">How each treatment is applied is described in the transformation steps below, in the STTM&apos;s own words.</p>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search activity name…" className="mb-3 w-full rounded-lg border border-navy-600 bg-navy-900 px-3 py-2 text-sm placeholder:text-ink-500" />
        {grouped.length === 0 ? (
          <Empty title="No activity treatments loaded for this market." />
        ) : (
          <div className="scroll-thin overflow-x-auto rounded-xl border border-navy-700">
            <table className="w-full text-left text-xs">
              <thead className="bg-navy-800 text-ink-400">
                <tr><th className="px-3 py-2">Activity name (exact)</th><th className="px-3 py-2">Treatment</th><th className="px-3 py-2">Sources</th></tr>
              </thead>
              <tbody>
                {grouped.map(([name, rows]) => (
                  <tr key={name} className="border-t border-navy-800 align-top">
                    <td className="px-3 py-2">
                      <span className="font-mono">{name}</span>
                      {rows[0].related_note && <p className="mt-1 text-amber-700">{rows[0].related_note}</p>}
                      {rows[0].conflict && <p className="mt-1 text-red-700">{rows[0].conflict_note}</p>}
                    </td>
                    <td className="px-3 py-2">{[...new Set(rows.map((r) => r.treatment))].map((t) => <Badge key={t} tone={t === "EXCLUDE" ? "red" : t === "MERGE" ? "blue" : t === "TERMS" ? "amber" : "green"}>{t}</Badge>)}</td>
                    <td className="px-3 py-2"><div className="flex flex-col gap-1">{rows.map((r) => <SourceRef key={r.id} source={r} compact />)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="How treatments affect promotions (transformation steps)">
        {data.usedInSteps.length === 0 ? <p className="text-sm text-ink-400">No steps reference treatments.</p> : (
          <div className="space-y-2">
            {data.usedInSteps.filter((s) => !s.deprecated).slice(0, 14).map((s) => (
              <details key={s.id} className="rounded-xl border border-navy-700 p-3">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm"><SystemBadge system={s.source_system} /><span className="font-medium">{s.step_label}</span><span className="text-ink-300">{s.title}</span>{s.context && <Badge tone="muted">{s.context}</Badge>}</summary>
                <pre className="formula mt-2 text-xs text-ink-300">{s.text}</pre>
                <div className="mt-2"><SourceRef source={s} /></div>
              </details>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
