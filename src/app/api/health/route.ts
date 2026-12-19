import { NextResponse } from "next/server";
import { isDevMode } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "relay",
    mode: isDevMode() ? "dev" : "production",
  });
}
