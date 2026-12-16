import "server-only";
import { ALLOWED_EXTENSIONS, COUNTRIES, DOCUMENT_TYPES } from "@/lib/constants";

const MAGIC: Record<string, (b: Uint8Array) => boolean> = {
  ".xlsx": (b) => b[0] === 0x50 && b[1] === 0x4b,
  ".docx": (b) => b[0] === 0x50 && b[1] === 0x4b,
  ".xls": (b) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0,
  ".pdf": (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46,
  ".png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  ".jpg": (b) => b[0] === 0xff && b[1] === 0xd8,
  ".jpeg": (b) => b[0] === 0xff && b[1] === 0xd8,
};

export interface ValidUpload {
  market: string;
  documentType: string;
  sourceSystem: string;
  description: string;
  fileName: string;
  ext: string;
  bytes: Uint8Array;
}

export function sanitiseFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "upload";
  return base.replace(/[^A-Za-z0-9 ._()\-]/g, "_").replace(/\s+/g, " ").trim().slice(0, 150) || "upload";
}

export async function validateUpload(form: FormData, maxMb: number): Promise<ValidUpload> {
  const market = String(form.get("market") ?? "");
  const documentType = String(form.get("documentType") ?? "");
  const description = String(form.get("description") ?? "").trim();
  const file = form.get("file");
  if (!COUNTRIES.some((c) => c.id === market)) throw new Error("Choose a valid country.");
  const dt = DOCUMENT_TYPES.find((d) => d.id === documentType);
  if (!dt) throw new Error("Choose a valid document type.");
  if (!description) throw new Error("Add a short description.");
  if (description.length > 500) throw new Error("Description must be 500 characters or fewer.");
  if (!(file instanceof File)) throw new Error("Attach a file.");
  if (file.size === 0) throw new Error("The file is empty.");
  if (file.size > maxMb * 1024 * 1024) throw new Error(`Files must be ${maxMb} MB or smaller.`);
  const fileName = sanitiseFileName(file.name);
  const ext = ("." + (fileName.split(".").pop() ?? "")).toLowerCase();
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(`Unsupported file type. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!MAGIC[ext]?.(bytes)) throw new Error("The file content does not match its extension.");
  return { market, documentType, sourceSystem: dt.source_system, description, fileName, ext, bytes };
}
