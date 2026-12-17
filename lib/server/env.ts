import "server-only";

// All secrets are read here, on the server only. Nothing in this file is ever sent to the browser.
export const env = {
  supabaseUrl: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  storageBucket: process.env.SUPABASE_STORAGE_BUCKET || "sttm-documents",
  openaiKey: process.env.OPENAI_API_KEY || "",
  openaiModel: process.env.OPENAI_MODEL || "gpt-4o-mini",
  azureEndpoint: process.env.AZURE_OPENAI_ENDPOINT || "",
  azureKey: process.env.AZURE_OPENAI_API_KEY || "",
  azureDeployment: process.env.AZURE_OPENAI_DEPLOYMENT || "",
  azureApiVersion: process.env.AZURE_OPENAI_API_VERSION || "2024-10-21",
  githubDispatchToken: process.env.GITHUB_WORKER_TOKEN || "",
  githubRepo: process.env.GITHUB_WORKER_REPO || "AmeenSigmoid/RGM_Agentic_Glossary",
  githubRef: process.env.GITHUB_WORKER_REF || "main",
  basicAuthUser: process.env.APP_BASIC_AUTH_USER || "",
  basicAuthPassword: process.env.APP_BASIC_AUTH_PASSWORD || "",
  // Vercel functions accept request bodies up to 4.5 MB, so hosted uploads are capped at 4 MB.
  maxUploadMb: process.env.VERCEL
    ? Math.min(Number(process.env.MAX_UPLOAD_MB || 4), 4)
    : Number(process.env.MAX_UPLOAD_MB || 25),
  isVercel: Boolean(process.env.VERCEL),
};

export const supabaseEnabled = () => Boolean(env.supabaseUrl && env.supabaseServiceKey);
export const authEnabled = () => Boolean(env.supabaseUrl && env.supabaseAnonKey);
export const aiProvider = (): "azure" | "openai" | null =>
  env.azureEndpoint && env.azureKey && env.azureDeployment ? "azure" : env.openaiKey ? "openai" : null;
export const workerTriggerEnabled = () => Boolean(env.githubDispatchToken && env.githubRepo);
