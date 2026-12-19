import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateRequest,
  SESSION_COOKIE_NAME,
  signWebSessionToken,
  verifyFirebaseIdToken,
} from "@/lib/auth";
import { isDevMode, isProduction } from "@/lib/config";
import { logEvent } from "@/lib/logger";

export const dynamic = "force-dynamic";

const SessionPostSchema = z.union([
  z.object({ mode: z.literal("dev") }),
  z.object({ idToken: z.string().min(10) }),
]);

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  return NextResponse.json({
    user,
    devMode: isDevMode(),
  });
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.json();
    const parsed = SessionPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid session request payload." }, { status: 400 });
    }

    let userPayload: { uid: string; email: string; name: string };

    if ("mode" in parsed.data) {
      if (!isDevMode()) {
        return NextResponse.json(
          { error: "Local dev sign-in is disabled in production." },
          { status: 403 }
        );
      }
      userPayload = {
        uid: "local-dev-user",
        email: "dev@relay.local",
        name: "Local Developer",
      };
    } else {
      const verified = await verifyFirebaseIdToken(parsed.data.idToken);
      userPayload = {
        uid: verified.uid,
        email: verified.email,
        name: verified.name,
      };
    }

    const token = await signWebSessionToken(userPayload);
    const res = NextResponse.json({
      user: { ...userPayload, tokenKind: "web" },
    });

    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction(),
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    logEvent("INFO", "Web session created", { uid: userPayload.uid });
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Authentication failed.";
    logEvent("WARNING", "Session creation rejected", { error: message });
    return NextResponse.json({ error: "Authentication failed." }, { status: 401 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ signedOut: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction(),
    path: "/",
    maxAge: 0,
  });
  return res;
}
