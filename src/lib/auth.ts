import { cookies } from "next/headers";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { getGcpProjectId, getSessionSecret } from "./config";
import { getStore } from "./store";

export const SESSION_COOKIE_NAME = "relay_session";

export interface AuthUser {
  uid: string;
  email: string;
  name: string;
  tokenKind: "web" | "extension";
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

function getSecretKey(): Uint8Array {
  return new TextEncoder().encode(getSessionSecret());
}

/**
 * Verifies a Firebase Auth / Identity Platform ID token (RS256) against Google's public JWKS.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<AuthUser> {
  const projectId = getGcpProjectId();
  const { payload } = await jwtVerify(idToken, FIREBASE_JWKS, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });

  const uid = typeof payload.sub === "string" ? payload.sub : "";
  if (!uid) {
    throw new Error("ID token is missing a subject (uid).");
  }

  return {
    uid,
    email: typeof payload.email === "string" ? payload.email : "",
    name: typeof payload.name === "string" ? payload.name : "Relay User",
    tokenKind: "web",
  };
}

export async function signWebSessionToken(user: Omit<AuthUser, "tokenKind">): Promise<string> {
  return new SignJWT({
    uid: user.uid,
    email: user.email,
    name: user.name,
    kind: "web",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getSecretKey());
}

export async function signExtensionToken(
  user: Omit<AuthUser, "tokenKind">,
  tokenVersion: number
): Promise<string> {
  return new SignJWT({
    uid: user.uid,
    email: user.email,
    name: user.name,
    kind: "extension",
    tokenVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(getSecretKey());
}

export async function verifySignedToken(token: string): Promise<AuthUser | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(), { algorithms: ["HS256"] });
    const uid = typeof payload.uid === "string" ? payload.uid : "";
    const email = typeof payload.email === "string" ? payload.email : "";
    const name = typeof payload.name === "string" ? payload.name : "Relay User";
    const kind = payload.kind === "extension" ? "extension" : payload.kind === "web" ? "web" : null;

    if (!uid || !kind) return null;

    if (kind === "extension") {
      const tokenVersion = typeof payload.tokenVersion === "number" ? payload.tokenVersion : 0;
      const currentVersion = await getStore().getTokenVersion(uid);
      if (tokenVersion !== currentVersion) {
        return null;
      }
    }

    return { uid, email, name, tokenKind: kind };
  } catch {
    return null;
  }
}

function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return null;
}

export async function authenticateRequest(req: Request): Promise<AuthUser | null> {
  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (!bearer) return null;
    return verifySignedToken(bearer);
  }

  const cookieToken = parseCookieHeader(req.headers.get("cookie"), SESSION_COOKIE_NAME);
  if (!cookieToken) return null;
  return verifySignedToken(cookieToken);
}

export async function getServerSession(): Promise<AuthUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySignedToken(token);
}
