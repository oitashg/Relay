/**
 * Runtime configuration and production safety locks.
 */

const LOCAL_DEV_FALLBACK_SECRET = "relay-local-dev-only-secret-do-not-use-in-prod";

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function isDevMode(): boolean {
  const devFlag = process.env.RELAY_DEV_MODE === "true";
  if (isProduction() && devFlag) {
    throw new Error("SECURITY VIOLATION: RELAY_DEV_MODE=true is forbidden when NODE_ENV=production.");
  }
  return !isProduction() && devFlag;
}

export function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim() ?? "";
  if (isProduction()) {
    if (secret.length < 32) {
      throw new Error("SESSION_SECRET must be at least 32 characters in production.");
    }
    return secret;
  }
  if (secret.length >= 32) {
    return secret;
  }
  if (isDevMode()) {
    return LOCAL_DEV_FALLBACK_SECRET;
  }
  throw new Error("SESSION_SECRET must be set (min 32 chars) or RELAY_DEV_MODE=true for local development.");
}

export function getGcpProjectId(): string {
  return process.env.GOOGLE_CLOUD_PROJECT?.trim() || "geminisprint26del-4654";
}

export function getGeminiLocation(): string {
  return process.env.GOOGLE_CLOUD_LOCATION?.trim() || "global";
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
}

export function getRateLimitPerHour(): number {
  const parsed = Number.parseInt(process.env.RELAY_RATE_LIMIT_PER_HOUR ?? "20", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
}

/**
 * Reads public Identity Platform / Google Sign-In config dynamically at request time
 * so Cloud Run `--set-env-vars` values work without rebuilding the Docker image.
 */
export function getFirebasePublicConfig() {
  const env = process.env;
  return {
    apiKey: (env["FIREBASE_WEB_API_KEY"] || env["NEXT_PUBLIC_FIREBASE_API_KEY"] || "").trim(),
    authDomain: (
      env["FIREBASE_AUTH_DOMAIN"] ||
      env["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN"] ||
      `${getGcpProjectId()}.firebaseapp.com`
    ).trim(),
    projectId: (
      env["FIREBASE_PROJECT_ID"] ||
      env["NEXT_PUBLIC_FIREBASE_PROJECT_ID"] ||
      getGcpProjectId()
    ).trim(),
    googleClientId: (
      env["GOOGLE_OAUTH_CLIENT_ID"] ||
      env["NEXT_PUBLIC_GOOGLE_CLIENT_ID"] ||
      ""
    ).trim(),
  };
}
