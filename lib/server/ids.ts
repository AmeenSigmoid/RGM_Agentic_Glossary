import "server-only";
import { createHash } from "crypto";

// Must match scripts/rgm_extract/utils.py::stable_id so web uploads and the Python worker agree on ids.
export function stableId(...parts: Array<string | number | null | undefined>): string {
  const raw = parts.map((p) => (p == null ? "" : String(p))).join("␟");
  return createHash("sha1").update(raw, "utf8").digest("hex").slice(0, 20);
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
