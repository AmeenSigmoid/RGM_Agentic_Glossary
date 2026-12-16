"use client";
import clsx from "clsx";
import { CheckCircle2, CircleDashed, Loader2, XCircle } from "lucide-react";
import { JOB_STATUS_LABEL } from "@/lib/constants";
import type { ProcessingJob } from "@/lib/types";

export function JobStatus({ status }: { status: string }) {
  const icon =
    status === "completed" ? <CheckCircle2 className="h-4 w-4 text-success" /> :
    status === "failed" ? <XCircle className="h-4 w-4 text-danger" /> :
    status === "processing" ? <Loader2 className="h-4 w-4 animate-spin text-accent" /> :
    <CircleDashed className="h-4 w-4 text-ink-400" />;
  return (
    <span className={clsx("inline-flex items-center gap-1.5 text-xs font-medium", status === "failed" && "text-red-300", status === "completed" && "text-green-300")}>
      {icon}
      {JOB_STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function JobList({ jobs }: { jobs: ProcessingJob[] }) {
  if (!jobs.length) return <p className="text-sm text-ink-400">No uploads yet.</p>;
  return (
    <div className="scroll-thin overflow-x-auto rounded-xl border border-navy-700">
      <table className="w-full text-left text-xs">
        <thead className="bg-navy-800 text-ink-400">
          <tr><th className="px-3 py-2">File</th><th className="px-3 py-2">Market</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Updated</th></tr>
        </thead>
        <tbody>
          {jobs.map((j) => {
            const r = (j.result ?? {}) as { mappings?: number; kpis?: number; conflicts?: number; note?: string; counts?: Record<string, number> };
            return (
              <tr key={j.id} className="border-t border-navy-800 align-top">
                <td className="px-3 py-2"><p className="font-medium">{j.file_name}</p><p className="text-ink-500">{j.description}</p></td>
                <td className="px-3 py-2">{j.market_id}</td>
                <td className="px-3 py-2"><JobStatus status={j.status} /></td>
                <td className="px-3 py-2 text-ink-300">
                  {j.status === "failed" && <span className="text-red-300">{j.error}</span>}
                  {j.status === "completed" && (
                    <span>
                      {r.mappings ?? r.counts?.data_elements ?? "–"} mappings · {r.kpis ?? r.counts?.concepts_total ?? "–"} KPIs/fields
                      {r.conflicts ? ` · ${r.conflicts} conflicts` : ""}
                      {r.note ? ` · ${r.note}` : ""}
                    </span>
                  )}
                  {j.status === "uploaded" && <span>Waiting for the extraction worker</span>}
                </td>
                <td className="px-3 py-2 text-ink-400">{new Date(j.updated_at ?? j.created_at).toLocaleString()}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
