import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  authenticateRequest,
  signExtensionToken,
  signWebSessionToken,
  verifySignedToken,
} from "@/lib/auth";
import { getSessionSecret, isDevMode } from "@/lib/config";
import { LocalFileStore, resetStoreForTests } from "@/lib/store";

describe("config production safety locks and auth tokens", () => {
  const originalEnv = { ...process.env };
  const tempDirs: string[] = [];

  afterEach(() => {
    process.env = { ...originalEnv };
    resetStoreForTests();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function setNodeEnv(val: string) {
    (process.env as Record<string, string | undefined>).NODE_ENV = val;
  }

  it("blocks RELAY_DEV_MODE=true and short SESSION_SECRET in production", () => {
    setNodeEnv("production");
    process.env.RELAY_DEV_MODE = "true";
    expect(() => isDevMode()).toThrow(/SECURITY VIOLATION/);

    process.env.RELAY_DEV_MODE = "false";
    expect(isDevMode()).toBe(false);

    process.env.SESSION_SECRET = "too-short";
    expect(() => getSessionSecret()).toThrow(/at least 32 characters/);

    process.env.SESSION_SECRET = "a".repeat(32);
    expect(getSessionSecret()).toBe("a".repeat(32));
  });

  it("signs, verifies, and immediately revokes extension tokens via tokenVersion", async () => {
    setNodeEnv("test");
    process.env.RELAY_DEV_MODE = "true";
    process.env.SESSION_SECRET = "test-signing-secret-with-more-than-32-chars";

    const dir = mkdtempSync(path.join(os.tmpdir(), "relay-auth-test-"));
    tempDirs.push(dir);
    const store = new LocalFileStore(path.join(dir, "store.json"));
    resetStoreForTests(store);

    const webToken = await signWebSessionToken({
      uid: "u1",
      email: "u1@example.com",
      name: "User One",
    });
    const verifiedWeb = await verifySignedToken(webToken);
    expect(verifiedWeb).toEqual({
      uid: "u1",
      email: "u1@example.com",
      name: "User One",
      tokenKind: "web",
    });

    const v1 = await store.getTokenVersion("u1");
    const extToken = await signExtensionToken(
      { uid: "u1", email: "u1@example.com", name: "User One" },
      v1
    );
    expect((await verifySignedToken(extToken))?.tokenKind).toBe("extension");

    // Tampered token fails verification
    expect(await verifySignedToken(`${extToken}tamper`)).toBeNull();

    // Revoke by bumping tokenVersion
    await store.bumpTokenVersion("u1");
    expect(await verifySignedToken(extToken)).toBeNull();

    // authenticateRequest prefers Bearer header over cookie
    const req = new Request("http://localhost:3000/api/briefs", {
      headers: {
        authorization: `Bearer ${extToken}`,
        cookie: `relay_session=${webToken}`,
      },
    });
    expect(await authenticateRequest(req)).toBeNull();
  });
});
