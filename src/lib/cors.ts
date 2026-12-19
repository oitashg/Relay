import { NextResponse } from "next/server";

/**
 * Adds CORS headers strictly for Chrome extension origins (never wildcard * on authenticated routes).
 */
export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  if (!origin.startsWith("chrome-extension://")) {
    return {};
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

export function jsonWithCors(
  req: Request,
  body: unknown,
  init: ResponseInit = {}
): NextResponse {
  const cors = buildCorsHeaders(req);
  return NextResponse.json(body, {
    ...init,
    headers: {
      ...cors,
      ...(init.headers ?? {}),
    },
  });
}

export function optionsWithCors(req: Request): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: buildCorsHeaders(req),
  });
}
