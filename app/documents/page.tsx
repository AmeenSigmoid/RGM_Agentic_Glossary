"use client";
import clsx from "clsx";
import { FileSpreadsheet, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { SourceRef } from "@/components/EvidenceModal";
import { JobList, JobStatus } from "@/components/JobList";
import { MarketSelect, useMarket } from "@/components/MarketContext";
import { api, Badge, Button, Card, Empty, Modal, Spinner } from "@/components/ui";
import { useApi } from "@/components/useApi";
import { DOCUMENT_TYPES } from "@/lib/constants";
import type { Conflict, DocumentRow, DocumentVersion, Evidence, ProcessingJob } from "@/lib/types";

type Uninterpreted = { worksheet: string; row_number: number; excerpt: string };
type Doc = DocumentRow & { versions: Omit<DocumentVersion, "sheets">[]; current: DocumentVersion | null };

export default function DocumentsPage() {
  const { market, meta } = useMarket();
  const { data, reload: load } = useApi<{ documents: Doc[]; jobs: ProcessingJob[] }>(`/api/documents?market=${market}`);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Doc | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const docs = useMemo(() => (data?.documents ?? []).filter((d) => !q || `${d.file_name} ${d.document_type} ${d.source_system} ${d.description ?? ""}`.toLowerCase().includes(q.toLowerCase())), [data, q]);
  const reprocess = async (d: Doc) => {
    setNote(null);
    try {
      const r = await api<{ workerNote: string }>(`/api/documents/${d.id}/reprocess`, { method: "POST" });
      setNote(`${d.file_name}: reprocessing queued. ${r.workerNote}`);
      load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Reprocess failed.");
    }
  };
  const jobFor = (d: Doc) => data?.jobs.find((j) => j.document_id === d.id);
  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Document Library</h1>
          <p className="mt-1 text-sm text-ink-300">Every source document, its versions, what was extracted and anything the engine could not interpret.</p>
        </div>
        <MarketSelect />
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-500" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search documents…" className="w-full rounded-lg border border-navy-600 bg-navy-900 py-2 pl-9 pr-3 text-sm placeholder:text-ink-500" />
      </div>
      {note && <p className="text-sm text-amber-200">{note}</p>}
      <Card>
        {!data && <Spinner />}
        {data && docs.length === 0 && <Empty title="No documents for this market yet." />}
        {data && docs.length > 0 && (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-ink-400">
                <tr className="border-b border-navy-700">
                  <th className="px-3 py-2">File name</th><th className="px-3 py-2">Market</th><th className="px-3 py-2">Document type</th><th className="px-3 py-2">Upload date</th><th className="px-3 py-2">Version</th><th className="px-3 py-2">Processing status</th><th className="px-3 py-2">Mappings</th><th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => {
                  const j = jobFor(d);
                  const status = j && !["completed"].includes(j.status) ? j.status : d.current?.status ?? "completed";
                  return (
                    <tr key={d.id} className="border-b border-navy-800 align-top">
                      <td className="px-3 py-3"><button onClick={() => setOpen(d)} className="flex items-center gap-2 text-left font-medium hover:text-accent"><FileSpreadsheet className="h-4 w-4 text-success" />{d.file_name}</button>{d.description && <p className="ml-6 text-xs text-ink-400">{d.description}</p>}</td>
                      <td className="px-3 py-3">{d.market_id}</td>
                      <td className="px-3 py-3"><span>{DOCUMENT_TYPES.find((t) => t.id === d.document_type)?.label ?? d.document_type}</span> <Badge tone={d.source_system === "VF" ? "vf" : d.source_system === "PROMAX" ? "promax" : "muted"}>{d.source_system}</Badge></td>
                      <td className="px-3 py-3 text-xs text-ink-300">{d.current?.created_at ? new Date(d.current.created_at).toLocaleString() : d.created_at ? new Date(d.created_at).toLocaleString() : "Bundled extract"}</td>
                      <td className="px-3 py-3">v{d.current?.version_no ?? d.versions.length} <span className="text-xs text-ink-500">of {d.versions.length}</span></td>
                      <td className="px-3 py-3"><JobStatus status={status} /></td>
                      <td className="px-3 py-3 tabular-nums">{d.current?.mappings_count ?? "–"}</td>
                      <td className="px-3 py-3"><Button variant="outline" onClick={() => reprocess(d)} disabled={meta?.user.role === "viewer"} title="Re-run extraction"><RefreshCw className="h-3.5 w-3.5" />Reprocess</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Processing jobs"><JobList jobs={data?.jobs ?? []} /></Card>
      {open && <DocumentDetail doc={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function DocumentDetail({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const { market } = useMarket();
  const { data: d } = useApi<{ versions: DocumentVersion[]; conflicts: Conflict[]; uninterpreted: Uninterpreted[] }>(`/api/documents/${doc.id}?market=${market}`);
  const [sheet, setSheet] = useState<string | null>(null);
  const { data: sheetData } = useApi<{ rows: Evidence[] }>(sheet ? `/api/documents/${doc.id}?market=${market}&sheet=${encodeURIComponent(sheet)}` : null);
  const rows = sheetData?.rows ?? null;
  const current = d?.versions.find((v) => v.id === doc.current_version_id) ?? d?.versions[0];
  return (
    <Modal open onClose={onClose} title={doc.file_name} wide>
      {!d && <Spinner />}
      {d && current && (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-2 text-xs">
            {Object.entries(current.counts ?? {}).map(([k, v]) => <Badge key={k} tone="muted">{k.replace(/_/g, " ")}: {v}</Badge>)}
          </div>
          {current.errors?.length > 0 && (
            <div className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-xs text-red-200">
              <p className="font-semibold">Extraction errors</p>
              {current.errors.map((e, i) => <p key={i}>{e}</p>)}
            </div>
          )}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Worksheets processed</p>
            <div className="scroll-thin overflow-x-auto rounded-xl border border-navy-700">
              <table className="w-full text-left text-xs">
                <thead className="bg-navy-800 text-ink-400"><tr><th className="px-3 py-2">Worksheet</th><th className="px-3 py-2">Layout detected</th><th className="px-3 py-2">Rows</th><th className="px-3 py-2">Interpreted</th><th className="px-3 py-2">Notes</th></tr></thead>
                <tbody>
                  {current.sheets.map((s) => (
                    <tr key={s.name} className={clsx("border-t border-navy-800", sheet === s.name && "bg-accent/10")}>
                      <td className="px-3 py-2"><button className="text-left hover:text-accent" onClick={() => setSheet(s.name)}>{s.name}</button> {s.hidden && <Badge tone="amber">hidden</Badge>} {s.deprecated && <Badge tone="amber">old</Badge>}</td>
                      <td className="px-3 py-2">{s.kind.replace(/_/g, " ")}</td>
                      <td className="px-3 py-2 tabular-nums">{s.rows_non_empty}</td>
                      <td className="px-3 py-2 tabular-nums">{s.rows_interpreted}</td>
                      <td className="px-3 py-2 text-ink-400">{s.notes.join(" ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {sheet && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Source rows · {sheet}</p>
              {!rows ? <Spinner /> : (
                <div className="scroll-thin max-h-72 space-y-1 overflow-y-auto">
                  {rows.map((r) => (
                    <div key={r.id} className="flex items-start gap-2 text-xs">
                      <SourceRef source={{ evidence_id: r.id, document_name: r.document_name, worksheet: r.worksheet, row_number: r.row_number }} compact />
                      <span className={r.interpreted ? "text-ink-300" : "text-amber-300"}>{r.excerpt.slice(0, 220)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {d.uninterpreted.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Rows kept as raw evidence only ({d.uninterpreted.length})</p>
              <ul className="space-y-1 text-xs text-amber-200">{d.uninterpreted.slice(0, 30).map((u, i) => <li key={i}>{u.worksheet} row {u.row_number}: {String(u.excerpt).slice(0, 160)}</li>)}</ul>
            </div>
          )}
          {d.conflicts.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Conflicts involving this document</p>
              <ul className="space-y-1 text-xs text-red-200">{d.conflicts.map((c) => <li key={c.id}>{c.subject}: {c.description}</li>)}</ul>
            </div>
          )}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Versions</p>
            <ul className="space-y-1 text-xs">{d.versions.map((v) => <li key={v.id} className="flex flex-wrap gap-2"><span>v{v.version_no ?? "1"}</span><span className="font-mono text-ink-400">{v.sha256.slice(0, 12)}</span><JobStatus status={v.status} />{v.id === doc.current_version_id && <Badge tone="green">current</Badge>}</li>)}</ul>
          </div>
        </div>
      )}
    </Modal>
  );
}
