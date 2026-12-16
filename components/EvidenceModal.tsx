"use client";
import { FileSpreadsheet } from "lucide-react";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { Evidence, EvidenceRef } from "@/lib/types";
import { useMarket } from "./MarketContext";
import { api, Badge, Modal, Spinner } from "./ui";

interface EvidenceResponse {
  evidence: Evidence;
  header: Evidence[];
  around: Evidence[];
}

const Ctx = createContext<{ open: (id: string) => void }>({ open: () => {} });

export function EvidenceProvider({ children }: { children: ReactNode }) {
  const { market } = useMarket();
  const [id, setId] = useState<string | null>(null);
  const [data, setData] = useState<EvidenceResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const open = useCallback(
    (eid: string) => {
      setId(eid);
      setData(null);
      setErr(null);
      api<EvidenceResponse>(`/api/evidence/${eid}?market=${market}`).then(setData).catch((e) => setErr(e.message));
    },
    [market],
  );
  const rows = data ? dedupeRows([...data.header, ...data.around]) : [];
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r.cells)))].sort((a, b) => a.length - b.length || a.localeCompare(b));
  return (
    <Ctx.Provider value={{ open }}>
      {children}
      <Modal open={Boolean(id)} onClose={() => setId(null)} title="Source evidence" wide>
        {!data && !err && <Spinner />}
        {err && <p className="text-sm text-red-300">{err}</p>}
        {data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <FileSpreadsheet className="h-4 w-4 text-success" />
              <span className="font-medium">{data.evidence.document_name}</span>
              <span className="text-ink-400">›</span>
              <span>{data.evidence.worksheet}</span>
              <span className="text-ink-400">›</span>
              <span>Row {data.evidence.row_number}</span>
              {data.evidence.sheet_hidden && <Badge tone="amber">Hidden sheet</Badge>}
              <Badge tone="muted">{data.evidence.sheet_kind.replace(/_/g, " ")}</Badge>
            </div>
            <div className="scroll-thin overflow-x-auto rounded-xl border border-navy-700">
              <table className="w-full text-left text-xs">
                <thead className="bg-navy-800 text-ink-400">
                  <tr>
                    <th className="px-2 py-2">Row</th>
                    {cols.map((c) => (
                      <th key={c} className="px-2 py-2">{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={r.id === data.evidence.id ? "bg-accent/15" : "border-t border-navy-800"}>
                      <td className="px-2 py-2 align-top font-mono text-ink-400">{r.row_number}</td>
                      {cols.map((c) => (
                        <td key={c} className="max-w-[28rem] whitespace-pre-wrap px-2 py-2 align-top">{r.cells[c] == null ? "" : String(r.cells[c])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-ink-400">The highlighted row is quoted exactly as it appears in the workbook. Header rows are shown for context.</p>
          </div>
        )}
      </Modal>
    </Ctx.Provider>
  );
}

function dedupeRows(rows: Evidence[]): Evidence[] {
  const m = new Map<string, Evidence>();
  for (const r of rows) m.set(r.id, r);
  return [...m.values()].sort((a, b) => a.row_number - b.row_number);
}

export const useEvidence = () => useContext(Ctx);

export function SourceRef({ source: r, compact }: { source: EvidenceRef; compact?: boolean }) {
  const { open } = useEvidence();
  if (!r?.document_name) return <span className="text-xs text-ink-500">No source row</span>;
  const text = compact ? `${r.worksheet} r${r.row_number}` : `${r.document_name} › ${r.worksheet} › row ${r.row_number}`;
  return (
    <button
      onClick={() => r.evidence_id && open(r.evidence_id)}
      className="inline-flex items-center gap-1 rounded-md border border-navy-600 bg-navy-900 px-1.5 py-0.5 text-[11px] text-ink-300 hover:border-success hover:text-green-300"
      title="Open the source row"
    >
      <FileSpreadsheet className="h-3 w-3" />
      {text}
    </button>
  );
}
