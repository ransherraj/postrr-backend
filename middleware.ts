import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { decode, getToken } from "next-auth/jwt";

const PUBLIC_PATHS = new Set([
  "/api/health",
  "/api/auth",
  "/api/mobile/auth",
]);

function isPublic(pathname: string) {
  if (PUBLIC_PATHS.has(pathname)) return true;
  if (pathname.startsWith("/api/auth/")) return true;
  if (pathname.startsWith("/api/health")) return true;
  if (pathname.startsWith("/api/media/")) return true;
  return false;
}

function corsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get("origin") || "*";
  const allowList = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const allowOrigin =
    allowList.length === 0 ? "*" : allowList.includes(origin) ? origin : allowList[0];

  const headers: Record<string, string> = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
  if (allowOrigin !== "*") {
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin";
  }
  return headers;
}

function withCors(res: NextResponse, req: NextRequest) {
  for (const [key, value] of Object.entries(corsHeaders(req))) {
    res.headers.set(key, value);
  }
  return res;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (req.method === "OPTIONS") {
    return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
  }

  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  let token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  if (!token && bearer && process.env.NEXTAUTH_SECRET) {
    try {
      token = await decode({
        token: decodeURIComponent(bearer),
        secret: process.env.NEXTAUTH_SECRET,
        salt: "postrr-mobile",
      });
    } catch {
      token = null;
    }
  }

  if (!isPublic(pathname) && !token?.sub) {
    return withCors(NextResponse.json({ error: "Unauthorized" }, { status: 401 }), req);
  }

  const res = NextResponse.next();
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return withCors(res, req);
}

export const config = {
  matcher: ["/api/:path*"],
};
