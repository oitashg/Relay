import { NextResponse } from "next/server";
import { authenticateRequest, signExtensionToken } from "@/lib/auth";
import { logEvent } from "@/lib/logger";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user || user.tokenKind !== "web") {
    return NextResponse.json(
      { error: "Sign in to the Relay web app first to mint an extension token." },
      { status: 401 }
    );
  }

  const tokenVersion = await getStore().getTokenVersion(user.uid);
  const token = await signExtensionToken(
    { uid: user.uid, email: user.email, name: user.name },
    tokenVersion
  );

  logEvent("INFO", "Extension token minted", { uid: user.uid, tokenVersion });
  return NextResponse.json({
    token,
    expiresInDays: 30,
  });
}

export async function DELETE(req: Request) {
  const user = await authenticateRequest(req);
  if (!user || user.tokenKind !== "web") {
    return NextResponse.json({ error: "Web session required." }, { status: 401 });
  }

  const nextVersion = await getStore().bumpTokenVersion(user.uid);
  logEvent("INFO", "Extension tokens revoked", { uid: user.uid, nextVersion });
  return NextResponse.json({
    revoked: true,
    tokenVersion: nextVersion,
  });
}
