import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
const SUPABASE_ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const BASIC_USER = process.env.APP_BASIC_AUTH_USER || "";
const BASIC_PASS = process.env.APP_BASIC_AUTH_PASSWORD || "";

const PUBLIC_PATHS = ["/login", "/auth/callback", "/api/health"];

function basicAuthOk(req: NextRequest): boolean {
  const h = req.headers.get("authorization") ?? "";
  if (!h.startsWith("Basic ")) return false;
  const [u, ...rest] = atob(h.slice(6)).split(":");
  return u === BASIC_USER && rest.join(":") === BASIC_PASS;
}

/**
 * Access control in front of every page and API route:
 *  - Supabase Auth when it is configured (session cookie refreshed here, pages redirect to /login);
 *  - otherwise optional HTTP Basic auth (APP_BASIC_AUTH_USER / APP_BASIC_AUTH_PASSWORD);
 *  - otherwise open, which is only allowed when no hosted data source is configured.
 * Route handlers re-check the session and role themselves; this is the first gate, not the only one.
 */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next();

  if (SUPABASE_URL && SUPABASE_ANON) {
    let res = NextResponse.next({ request: req });
    const sb = createServerClient(SUPABASE_URL, SUPABASE_ANON, {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) req.cookies.set(name, value);
          res = NextResponse.next({ request: req });
          for (const { name, value, options } of list) res.cookies.set(name, value, options);
        },
      },
    });
    const { data } = await sb.auth.getUser();
    if (!data.user) {
      if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
      const url = req.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }
    return res;
  }

  // Fail closed: a hosted deployment that can read glossary data must have a login.
  if (process.env.VERCEL && process.env.SUPABASE_SERVICE_ROLE_KEY && !(BASIC_USER && BASIC_PASS)) {
    return new NextResponse(
      "Sign-in is not configured. Set NEXT_PUBLIC_SUPABASE_ANON_KEY (Supabase Auth) or APP_BASIC_AUTH_USER/APP_BASIC_AUTH_PASSWORD.",
      { status: 503 },
    );
  }

  if (BASIC_USER && BASIC_PASS && !basicAuthOk(req)) {
    return new NextResponse("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="RGM Agentic Glossary"' },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|ico)$).*)"],
};
