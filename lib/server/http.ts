import "server-only";
import { COUNTRIES } from "@/lib/constants";

export function marketParam(req: Request): string {
  const m = new URL(req.url).searchParams.get("market") ?? "AU";
  return COUNTRIES.some((c) => c.id === m) ? m : "AU";
}

export const noStore = { headers: { "Cache-Control": "no-store" } };
