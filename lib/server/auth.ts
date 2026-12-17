import "server-only";
import { authEnabled, supabaseEnabled } from "./env";
import { supabaseAdmin, supabaseUser } from "./supabase";

export type Role = "viewer" | "editor" | "admin";
const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };

export interface Session {
  userId: string | null;
  email: string | null;
  role: Role;
  mode: "supabase" | "local";
}

/**
 * Resolve the caller. With Supabase auth configured, the user must be signed in and their
 * role comes from public.profiles. Without it (local development) the app runs as a local admin.
 */
export async function getSession(): Promise<Session | null> {
  if (!authEnabled()) return { userId: null, email: null, role: "admin", mode: "local" };
  const sb = await supabaseUser();
  const { data } = await sb.auth.getUser();
  if (!data.user) return null;
  let role: Role = "viewer";
  if (supabaseEnabled()) {
    const { data: prof } = await supabaseAdmin().from("profiles").select("role").eq("id", data.user.id).maybeSingle();
    if (prof?.role && prof.role in RANK) role = prof.role as Role;
  }
  return { userId: data.user.id, email: data.user.email ?? null, role, mode: "supabase" };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function requireRole(min: Role): Promise<Session> {
  const s = await getSession();
  if (!s) throw new HttpError(401, "Sign in required.");
  if (RANK[s.role] < RANK[min]) throw new HttpError(403, `This action needs the ${min} role.`);
  return s;
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
  console.error(e);
  // Signed-in users see the reason (database messages carry no secrets), so problems can be reported.
  const reason = e instanceof Error ? e.message.slice(0, 300) : "";
  return Response.json({ error: reason ? `Server error: ${reason}` : "Unexpected server error." }, { status: 500 });
}
