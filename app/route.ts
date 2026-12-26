import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "postrr-backend",
    status: "running",
    health: "/api/health",
    mobileAuth: "/api/mobile/auth",
  });
}
