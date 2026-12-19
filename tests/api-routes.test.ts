import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signWebSessionToken } from "@/lib/auth";
import { resetRateLimitsForTests } from "@/lib/sanitize";
import { LocalFileStore, resetStoreForTests } from "@/lib/store";

vi.mock("@/lib/gemini", () => ({
  generateHandoffBrief: vi.fn(async (input) => ({
    modelUsed: "gemini-3.5-flash-lite",
    brief: {
      title: "Mocked Search Migration Brief",
      goalAndStatus: `Goal from ${input.sourceApp} (${input.turns.length} turns).`,
      decisions: [
        {
          decision: "Use stored generated tsvector column",
          rationale: "Avoids stale materialized view",
          status: "final",
        },
      ],
      triedAndFailed: [],
      userPreferences: ["Strict TypeScript"],
      keySnippets: [],
      nextSteps: ["Benchmark GIN index"],
      notCaptured: [...input.uncapturableItems],
    },
  })),
}));

import { DELETE as deleteExtToken, POST as postExtToken } from "@/app/api/auth/extension-token/route";
import { POST as postSession } from "@/app/api/auth/session/route";
import {
  DELETE as deleteBrief,
  GET as getBrief,
  OPTIONS as optionsBriefDetail,
  PATCH as patchBrief,
} from "@/app/api/briefs/[id]/route";
import { GET as getBriefs, OPTIONS as optionsBriefs, POST as postBrief } from "@/app/api/briefs/route";
import { GET as getHealth } from "@/app/api/health/route";

describe("REST API routes", () => {
  const originalEnv = { ...process.env };
  const tempDirs: string[] = [];

  beforeEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.RELAY_DEV_MODE = "true";
    process.env.SESSION_SECRET = "api-route-test-secret-over-32-characters";
    process.env.RELAY_RATE_LIMIT_PER_HOUR = "5";
    resetRateLimitsForTests();

    const dir = mkdtempSync(path.join(os.tmpdir(), "relay-api-test-"));
    tempDirs.push(dir);
    resetStoreForTests(new LocalFileStore(path.join(dir, "local-store.json")));
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetStoreForTests();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns 200 on /api/health and 401 on unauthenticated protected routes", async () => {
    const healthRes = await getHealth();
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: "ok", service: "relay", mode: "dev" });

    const listRes = await getBriefs(new Request("http://localhost:3000/api/briefs"));
    expect(listRes.status).toBe(401);

    const singleRes = await getBrief(new Request("http://localhost:3000/api/briefs/abc"), {
      params: Promise.resolve({ id: "abc" }),
    });
    expect(singleRes.status).toBe(401);

    const extRes = await postExtToken(
      new Request("http://localhost:3000/api/auth/extension-token", { method: "POST" })
    );
    expect(extRes.status).toBe(401);
  });

  it("blocks dev login in production and supports full CRUD + tenant isolation + revocation", async () => {
    // 1. Verify dev login works in dev mode
    const devLoginRes = await postSession(
      new Request("http://localhost:3000/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "dev" }),
      })
    );
    expect(devLoginRes.status).toBe(200);
    const setCookie = devLoginRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("relay_session=");
    const cookiePair = setCookie.split(";")[0];

    // 2. Create brief and verify raw transcript is NOT persisted + query string stripped
    const secretPhrase = "RAW_TRANSCRIPT_SECRET_LINE_NEVER_SAVE";
    const createRes = await postBrief(
      new Request("http://localhost:3000/api/briefs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: cookiePair,
        },
        body: JSON.stringify({
          sourceApp: "claude",
          sourceUrl: "https://claude.ai/chat/room-9?session=secret",
          turns: [{ role: "user", text: secretPhrase }],
          uncapturableItems: ["1 architecture PNG"],
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as { brief: Record<string, unknown> };
    const briefId = String(createdBody.brief.id);
    expect(createdBody.brief.sourceUrl).toBe("https://claude.ai/chat/room-9");
    expect(JSON.stringify(createdBody.brief)).not.toContain(secretPhrase);

    // 3. List with filters
    const filteredRes = await getBriefs(
      new Request("http://localhost:3000/api/briefs?sourceApp=claude&q=Mocked", {
        headers: { cookie: cookiePair },
      })
    );
    expect(filteredRes.status).toBe(200);
    const filteredJson = (await filteredRes.json()) as { briefs: Array<{ id: string }> };
    expect(filteredJson.briefs.some((b) => b.id === briefId)).toBe(true);

    // 4. Tenant isolation: another user gets 404 on GET, PATCH, DELETE
    const otherToken = await signWebSessionToken({
      uid: "other-user-2",
      email: "other@example.com",
      name: "Other User",
    });
    const otherCookie = `relay_session=${otherToken}`;
    expect(
      (
        await getBrief(
          new Request(`http://localhost:3000/api/briefs/${briefId}`, {
            headers: { cookie: otherCookie },
          }),
          { params: Promise.resolve({ id: briefId }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await patchBrief(
          new Request(`http://localhost:3000/api/briefs/${briefId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", cookie: otherCookie },
            body: JSON.stringify({ title: "Hijack" }),
          }),
          { params: Promise.resolve({ id: briefId }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await deleteBrief(
          new Request(`http://localhost:3000/api/briefs/${briefId}`, {
            method: "DELETE",
            headers: { cookie: otherCookie },
          }),
          { params: Promise.resolve({ id: briefId }) }
        )
      ).status
    ).toBe(404);

    // 5. Extension token minting, Bearer usage, rejection of Bearer-minting-Bearer, and revocation
    const mintRes = await postExtToken(
      new Request("http://localhost:3000/api/auth/extension-token", {
        method: "POST",
        headers: { cookie: cookiePair },
      })
    );
    expect(mintRes.status).toBe(200);
    const { token: extToken } = (await mintRes.json()) as { token: string };

    expect(
      (
        await postExtToken(
          new Request("http://localhost:3000/api/auth/extension-token", {
            method: "POST",
            headers: { authorization: `Bearer ${extToken}` },
          })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await getBriefs(
          new Request("http://localhost:3000/api/briefs", {
            headers: { authorization: `Bearer ${extToken}` },
          })
        )
      ).status
    ).toBe(200);

    const revokeRes = await deleteExtToken(
      new Request("http://localhost:3000/api/auth/extension-token", {
        method: "DELETE",
        headers: { cookie: cookiePair },
      })
    );
    expect(revokeRes.status).toBe(200);

    expect(
      (
        await getBriefs(
          new Request("http://localhost:3000/api/briefs", {
            headers: { authorization: `Bearer ${extToken}` },
          })
        )
      ).status
    ).toBe(401);

    // 6. Owner PATCH & DELETE
    const patchRes = await patchBrief(
      new Request(`http://localhost:3000/api/briefs/${briefId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: cookiePair },
        body: JSON.stringify({ title: "Renamed Brief" }),
      }),
      { params: Promise.resolve({ id: briefId }) }
    );
    expect(patchRes.status).toBe(200);

    const delRes = await deleteBrief(
      new Request(`http://localhost:3000/api/briefs/${briefId}`, {
        method: "DELETE",
        headers: { cookie: cookiePair },
      }),
      { params: Promise.resolve({ id: briefId }) }
    );
    expect(delRes.status).toBe(200);

    // 7. Dev login blocked in production
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.RELAY_DEV_MODE = "false";
    const prodDevLoginRes = await postSession(
      new Request("http://localhost:3000/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "dev" }),
      })
    );
    expect(prodDevLoginRes.status).toBe(403);
  });

  it("returns 400 on bad input, 413 on oversized transcripts, 429 on rate limit, and scoped extension CORS", async () => {
    const token = await signWebSessionToken({
      uid: "u-limits",
      email: "limits@example.com",
      name: "Limits User",
    });
    const cookie = `relay_session=${token}`;

    // Malformed JSON
    expect(
      (
        await postBrief(
          new Request("http://localhost:3000/api/briefs", {
            method: "POST",
            headers: { "Content-Type": "application/json", cookie },
            body: "{not-json",
          })
        )
      ).status
    ).toBe(400);

    // Empty turns
    expect(
      (
        await postBrief(
          new Request("http://localhost:3000/api/briefs", {
            method: "POST",
            headers: { "Content-Type": "application/json", cookie },
            body: JSON.stringify({ sourceApp: "chatgpt", turns: [] }),
          })
        )
      ).status
    ).toBe(400);

    // Invalid sourceApp filter
    expect(
      (
        await getBriefs(
          new Request("http://localhost:3000/api/briefs?sourceApp=invalid", {
            headers: { cookie },
          })
        )
      ).status
    ).toBe(400);

    // >400k chars -> 413
    expect(
      (
        await postBrief(
          new Request("http://localhost:3000/api/briefs", {
            method: "POST",
            headers: { "Content-Type": "application/json", cookie },
            body: JSON.stringify({
              sourceApp: "chatgpt",
              turns: [
                { role: "user", text: "x".repeat(90_000) },
                { role: "assistant", text: "y".repeat(90_000) },
                { role: "user", text: "z".repeat(90_000) },
                { role: "assistant", text: "w".repeat(90_000) },
                { role: "user", text: "v".repeat(50_000) },
              ],
            }),
          })
        )
      ).status
    ).toBe(413);

    // Rate limit (5/hr configured in beforeEach, 2 already consumed above)
    for (let i = 0; i < 3; i += 1) {
      await postBrief(
        new Request("http://localhost:3000/api/briefs", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({
            sourceApp: "chatgpt",
            turns: [{ role: "user", text: `turn ${i}` }],
          }),
        })
      );
    }
    const rateLimited = await postBrief(
      new Request("http://localhost:3000/api/briefs", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({
          sourceApp: "chatgpt",
          turns: [{ role: "user", text: "over limit" }],
        }),
      })
    );
    expect(rateLimited.status).toBe(429);

    // CORS checks
    const extCors = await optionsBriefs(
      new Request("http://localhost:3000/api/briefs", {
        method: "OPTIONS",
        headers: { origin: "chrome-extension://abcdefghijklmnop" },
      })
    );
    expect(extCors.headers.get("access-control-allow-origin")).toBe(
      "chrome-extension://abcdefghijklmnop"
    );

    const evilCors = await optionsBriefDetail(
      new Request("http://localhost:3000/api/briefs/123", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      })
    );
    expect(evilCors.headers.get("access-control-allow-origin")).toBeNull();
  });
});
