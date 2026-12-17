import "server-only";
import { spawn } from "child_process";
import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type { ProcessingJob } from "@/lib/types";
import { env, supabaseEnabled, workerTriggerEnabled } from "./env";
import { sha256, stableId } from "./ids";
import { supabaseAdmin } from "./supabase";
import type { ValidUpload } from "./upload-validation";
import { invalidateDataset } from "./dataset";

const ROOT = process.cwd();
const LOCAL_JOBS = path.join(ROOT, "data", "local_jobs.json");
const INPUT_DIR = path.join(ROOT, "data", "input");

export interface JobResult {
  job: ProcessingJob;
  workerTriggered: boolean;
  workerNote: string;
}

// ---------------------------------------------------------------- worker trigger

async function triggerWorker(jobId: string): Promise<{ ok: boolean; note: string }> {
  if (!workerTriggerEnabled()) {
    return {
      ok: false,
      note: "Automatic start is not set up (GITHUB_WORKER_TOKEN is missing), so this job waits for the scheduled run, usually within an hour (see README: Background worker).",
    };
  }
  // workflow_dispatch only needs a token with "Actions: write" on this one repository.
  const res = await fetch(
    `https://api.github.com/repos/${env.githubRepo}/actions/workflows/process-jobs.yml/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.githubDispatchToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ ref: env.githubRef, inputs: { job_id: jobId } }),
    },
  );
  if (!res.ok) {
    console.error("worker trigger failed", res.status, await res.text().catch(() => ""));
    return { ok: false, note: `Could not start the extraction worker (GitHub answered ${res.status}). Check GITHUB_WORKER_TOKEN; the scheduled run will pick the job up.` };
  }
  return { ok: true, note: "Extraction worker started. Processing usually takes 1–3 minutes." };
}

// ---------------------------------------------------------------- supabase mode

async function createSupabaseJob(u: ValidUpload, userId: string | null): Promise<JobResult> {
  const sb = supabaseAdmin();
  const sha = sha256(u.bytes);
  const documentId = stableId("doc", u.market, u.fileName);
  const versionId = stableId("ver", documentId, sha);
  const storagePath = `${u.market}/${documentId}/${versionId}/${u.fileName}`;
  const up = await sb.storage.from(env.storageBucket).upload(storagePath, u.bytes, {
    upsert: true,
    contentType: "application/octet-stream",
  });
  if (up.error) throw new Error(`Storage upload failed: ${up.error.message}`);
  const { data: existingDoc } = await sb.from("documents").select("id").eq("id", documentId).maybeSingle();
  if (!existingDoc) {
    const { error } = await sb.from("documents").insert({
      id: documentId,
      market_id: u.market,
      file_name: u.fileName,
      document_type: u.documentType,
      source_system: u.sourceSystem,
      description: u.description,
      created_by: userId,
    });
    if (error) throw new Error(`Could not register the document: ${error.message}`);
  } else {
    await sb.from("documents").update({ description: u.description, document_type: u.documentType }).eq("id", documentId);
  }
  const { data: existingVer } = await sb.from("document_versions").select("id").eq("id", versionId).maybeSingle();
  if (!existingVer) {
    const { count } = await sb.from("document_versions").select("id", { count: "exact", head: true }).eq("document_id", documentId);
    const { error } = await sb.from("document_versions").insert({
      id: versionId,
      document_id: documentId,
      version_no: (count ?? 0) + 1,
      sha256: sha,
      file_name: u.fileName,
      storage_path: storagePath,
      status: "uploaded",
      uploaded_by: userId,
    });
    if (error) throw new Error(`Could not register the version: ${error.message}`);
  }
  const { data: job, error } = await sb
    .from("processing_jobs")
    .insert({
      document_id: documentId,
      document_version_id: versionId,
      market_id: u.market,
      file_name: u.fileName,
      document_type: u.documentType,
      description: u.description,
      status: "uploaded",
      requested_by: userId,
    })
    .select("*")
    .single();
  if (error) throw new Error(`Could not create the processing job: ${error.message}`);
  const t = await triggerWorker(job.id);
  return { job, workerTriggered: t.ok, workerNote: t.note };
}

// ---------------------------------------------------------------- local mode (development)

async function readLocalJobs(): Promise<ProcessingJob[]> {
  try {
    return JSON.parse(await fs.readFile(LOCAL_JOBS, "utf-8"));
  } catch {
    return [];
  }
}

async function writeLocalJobs(jobs: ProcessingJob[]) {
  await fs.mkdir(path.dirname(LOCAL_JOBS), { recursive: true });
  await fs.writeFile(LOCAL_JOBS, JSON.stringify(jobs, null, 1));
}

function spawnLocalWorker(jobId: string) {
  const child = spawn("python3", [path.join(ROOT, "scripts", "worker.py"), "--local", "--job", jobId], {
    cwd: ROOT,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

async function createLocalJob(u: ValidUpload): Promise<JobResult> {
  if (env.isVercel) {
    throw new Error("Uploads on the hosted app need Supabase Storage. Configure the Supabase environment variables first.");
  }
  await fs.mkdir(INPUT_DIR, { recursive: true });
  const target = path.join(INPUT_DIR, u.fileName);
  try {
    const old = await fs.readFile(target);
    if (sha256(new Uint8Array(old)) !== sha256(u.bytes)) {
      const vdir = path.join(INPUT_DIR, "_versions");
      await fs.mkdir(vdir, { recursive: true });
      await fs.rename(target, path.join(vdir, `${new Date().toISOString().replace(/[:.]/g, "-")}__${u.fileName}`));
    }
  } catch {
    /* new file */
  }
  await fs.writeFile(target, u.bytes);
  const now = new Date().toISOString();
  const documentId = stableId("doc", u.market, u.fileName);
  const job: ProcessingJob = {
    id: randomUUID(),
    document_id: documentId,
    document_version_id: stableId("ver", documentId, sha256(u.bytes)),
    market_id: u.market,
    file_name: u.fileName,
    document_type: u.documentType,
    description: u.description,
    status: "uploaded",
    error: null,
    result: null,
    created_at: now,
    updated_at: now,
  };
  const jobs = await readLocalJobs();
  jobs.unshift(job);
  await writeLocalJobs(jobs);
  spawnLocalWorker(job.id);
  return { job, workerTriggered: true, workerNote: "Local extraction worker started." };
}

// ---------------------------------------------------------------- public API

export async function createJob(u: ValidUpload, userId: string | null): Promise<JobResult> {
  return supabaseEnabled() ? createSupabaseJob(u, userId) : createLocalJob(u);
}

export async function listJobs(limit = 50): Promise<ProcessingJob[]> {
  if (supabaseEnabled()) {
    const { data, error } = await supabaseAdmin()
      .from("processing_jobs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return data ?? [];
  }
  return (await readLocalJobs()).slice(0, limit);
}

export async function getJob(id: string): Promise<ProcessingJob | null> {
  let job: ProcessingJob | null = null;
  if (supabaseEnabled()) {
    const { data } = await supabaseAdmin().from("processing_jobs").select("*").eq("id", id).maybeSingle();
    job = (data as ProcessingJob) ?? null;
  } else {
    job = (await readLocalJobs()).find((j) => j.id === id) ?? null;
  }
  if (job?.status === "completed") invalidateDataset(job.market_id);
  return job;
}

export async function reprocessDocument(documentId: string, userId: string | null): Promise<JobResult> {
  if (supabaseEnabled()) {
    const sb = supabaseAdmin();
    const { data: doc } = await sb.from("documents").select("*").eq("id", documentId).maybeSingle();
    if (!doc) throw new Error("Document not found.");
    const { data: ver } = await sb
      .from("document_versions")
      .select("*")
      .eq("document_id", documentId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!ver) throw new Error("No stored version to reprocess.");
    const { data: job, error } = await sb
      .from("processing_jobs")
      .insert({
        document_id: documentId,
        document_version_id: ver.id,
        market_id: doc.market_id,
        file_name: doc.file_name,
        document_type: doc.document_type,
        description: "Reprocess requested",
        status: "uploaded",
        requested_by: userId,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    const t = await triggerWorker(job.id);
    return { job, workerTriggered: t.ok, workerNote: t.note };
  }
  if (env.isVercel) throw new Error("Reprocessing on the hosted app needs Supabase configured.");
  const now = new Date().toISOString();
  const job: ProcessingJob = {
    id: randomUUID(),
    document_id: documentId,
    document_version_id: null,
    market_id: "AU",
    file_name: "(all documents in data/input)",
    document_type: "REPROCESS",
    description: "Reprocess requested",
    status: "uploaded",
    error: null,
    result: null,
    created_at: now,
    updated_at: now,
  };
  const jobs = await readLocalJobs();
  jobs.unshift(job);
  await writeLocalJobs(jobs);
  spawnLocalWorker(job.id);
  return { job, workerTriggered: true, workerNote: "Local extraction worker started." };
}
