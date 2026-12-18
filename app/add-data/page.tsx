"use client";
import { UploadCloud } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { JobList, JobStatus } from "@/components/JobList";
import { useMarket } from "@/components/MarketContext";
import { api, Button, Card } from "@/components/ui";
import { ALLOWED_EXTENSIONS, COUNTRIES, DOCUMENT_TYPES } from "@/lib/constants";
import type { ProcessingJob } from "@/lib/types";

export default function AddDataPage() {
  const { market, meta, refreshMeta } = useMarket();
  const [countryChoice, setCountry] = useState<string | null>(null);
  const country = countryChoice ?? market;
  const [docType, setDocType] = useState<string>(DOCUMENT_TYPES[0].id);
  const [desc, setDesc] = useState("");
  const [file, setFile] = useState<File | null>(null);
  // Pick the document type from the file name when it is obvious; the user can still change it.
  const chooseFile = (f: File | null) => {
    setFile(f);
    const n = f?.name.toUpperCase() ?? "";
    if (n.includes("PROMAX")) setDocType("STTM_PROMAX");
    else if (n.includes("ACTIVITY TREATMENT")) setDocType("ACTIVITY_TREATMENT");
    else if (/(^|[^A-Z])VF([^A-Z]|$)/.test(n)) setDocType("STTM_VF");
  };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [current, setCurrent] = useState<ProcessingJob | null>(null);
  const [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const maxMb = meta?.integrations.maxUploadMb ?? 25;
  const canUpload = meta ? meta.user.role !== "viewer" : true;

  const loadJobs = useCallback(() => api<{ jobs: ProcessingJob[] }>("/api/jobs").then((r) => setJobs(r.jobs)).catch(() => {}), []);
  useEffect(() => { loadJobs(); }, [loadJobs]);

  // poll the current job until it finishes; a completed job refreshes the explorer data
  useEffect(() => {
    if (!current || ["completed", "failed"].includes(current.status)) return;
    const t = setInterval(async () => {
      try {
        const r = await api<{ job: ProcessingJob }>(`/api/jobs/${current.id}`);
        setCurrent(r.job);
        if (["completed", "failed"].includes(r.job.status)) {
          loadJobs();
          refreshMeta();
        }
      } catch { /* keep polling */ }
    }, 3000);
    return () => clearInterval(t);
  }, [current, loadJobs, refreshMeta]);

  const submit = async () => {
    setMsg(null);
    if (!file) return setMsg({ tone: "err", text: "Choose a file to upload." });
    if (!desc.trim()) return setMsg({ tone: "err", text: "Add a short description." });
    const ext = "." + (file.name.split(".").pop() ?? "").toLowerCase();
    if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) return setMsg({ tone: "err", text: `Unsupported file type ${ext}.` });
    if (file.size > maxMb * 1024 * 1024) return setMsg({ tone: "err", text: `Files must be ${maxMb} MB or smaller.` });
    const fd = new FormData();
    fd.set("market", country);
    fd.set("documentType", docType);
    fd.set("description", desc.trim());
    fd.set("file", file);
    setBusy(true);
    try {
      const r = await api<{ job: ProcessingJob; workerTriggered: boolean; workerNote: string }>("/api/upload", { method: "POST", body: fd });
      setCurrent(r.job);
      setMsg({ tone: r.workerTriggered ? "ok" : "err", text: `Uploaded. ${r.workerNote}` });
      setFile(null);
      setDesc("");
      if (inputRef.current) inputRef.current.value = "";
      loadJobs();
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Upload failed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Add Data</h1>
        <p className="mt-1 text-sm text-ink-300">Upload an STTM or supporting document. It is stored privately, processed by the extraction engine and published to the KPI Explorer when it passes validation. Earlier versions are kept.</p>
      </div>
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="text-sm">
            <span className="text-ink-300">Country</span>
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1 w-full rounded-lg border border-navy-600 bg-navy-900 px-3 py-2">
              {COUNTRIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="text-ink-300">Document type</span>
            <select value={docType} onChange={(e) => setDocType(e.target.value)} className="mt-1 w-full rounded-lg border border-navy-600 bg-navy-900 px-3 py-2">
              {DOCUMENT_TYPES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </label>
          <label className="text-sm md:col-span-2">
            <span className="text-ink-300">File</span>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files[0]) chooseFile(e.dataTransfer.files[0]); }}
              onClick={() => inputRef.current?.click()}
              className="mt-1 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-navy-600 bg-navy-850 p-8 text-center hover:border-accent"
            >
              <UploadCloud className="h-8 w-8 text-accent" />
              <p>{file ? <span className="font-medium">{file.name} <span className="text-ink-400">({(file.size / 1024 / 1024).toFixed(2)} MB)</span></span> : "Drop a file here or click to browse"}</p>
              <p className="text-xs text-ink-500">{ALLOWED_EXTENSIONS.join(", ").toUpperCase()} · up to {maxMb} MB</p>
            </div>
            <input ref={inputRef} type="file" className="hidden" accept={ALLOWED_EXTENSIONS.join(",")} onChange={(e) => chooseFile(e.target.files?.[0] ?? null)} />
          </label>
          <label className="text-sm md:col-span-2">
            <span className="text-ink-300">Short description</span>
            <input value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={500} placeholder="e.g. Updated VF STTM with new Coles CIW rate" className="mt-1 w-full rounded-lg border border-navy-600 bg-navy-900 px-3 py-2 placeholder:text-ink-500" />
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={submit} disabled={busy || !canUpload}>{busy ? "Uploading…" : "Upload and process"}</Button>
          {!canUpload && <span className="text-xs text-amber-700">Your role is viewer. Ask an admin for editor access to upload.</span>}
          {msg && <span className={msg.tone === "ok" ? "text-sm text-green-800" : "text-sm text-amber-700"}>{msg.text}</span>}
        </div>
        {current && (
          <div className="mt-4 rounded-xl border border-navy-700 p-3 text-sm">
            <p className="flex items-center gap-2"><span className="font-medium">{current.file_name}</span><JobStatus status={current.status} /></p>
            <ol className="mt-2 grid gap-1 text-xs text-ink-400 sm:grid-cols-4">
              {["uploaded", "processing", "completed"].map((s, i) => (
                <li key={s} className={["uploaded", "processing", "completed"].indexOf(current.status) >= i ? "text-green-800" : ""}>{i + 1}. {s === "uploaded" ? "Stored" : s === "processing" ? "Extracting & validating" : "Published to explorer"}</li>
              ))}
            </ol>
            {current.status === "failed" && <p className="mt-2 text-xs text-red-700">{current.error}</p>}
          </div>
        )}
      </Card>
      <Card title="Recent processing jobs" actions={<Button variant="ghost" onClick={loadJobs}>Refresh</Button>}>
        <JobList jobs={jobs} />
      </Card>
    </div>
  );
}
