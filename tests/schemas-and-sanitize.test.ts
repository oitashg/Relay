import { beforeEach, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  MAX_TRANSCRIPT_CHARS,
  PayloadTooLargeError,
  resetRateLimitsForTests,
  sanitizeControlChars,
  sanitizeSourceUrl,
  validateAndNormalizeTranscript,
} from "@/lib/sanitize";
import {
  CreateBriefInputSchema,
  formatBriefForHandoff,
  UpdateBriefInputSchema,
  type BriefDocument,
} from "@/lib/schemas";

describe("schemas and formatting", () => {
  it("formats a handoff brief opening with the 2-3 line confirmation request and all 7 sections", () => {
    const sample: BriefDocument = {
      id: "brief-1",
      uid: "user-1",
      title: "Postgres Search Migration",
      sourceApp: "claude",
      turnCount: 8,
      approxCharCount: 1200,
      modelUsed: "gemini-3.5-flash-lite",
      goalAndStatus: "Migrate search from Elasticsearch to Postgres.",
      decisions: [
        {
          decision: "Use materialized view",
          rationale: "Initial idea",
          status: "replaced",
          replacedBy: "Stored generated tsvector column",
        },
        {
          decision: "Use GIN index on search_vec",
          rationale: "Real-time updates",
          status: "final",
        },
        {
          decision: "pg_trgm threshold 0.3",
          rationale: "Needs staging check",
          status: "tentative",
        },
      ],
      triedAndFailed: [{ attempt: "1-arg to_tsvector", outcome: "Not immutable in PG 14" }],
      userPreferences: ["Strict TypeScript"],
      keySnippets: [{ label: "Index SQL", language: "sql", content: "CREATE INDEX idx ON products;" }],
      nextSteps: ["Benchmark GIN build"],
      notCaptured: ["1 architecture diagram PNG"],
      createdAt: "2026-12-18T00:00:00.000Z",
      updatedAt: "2026-12-18T00:00:00.000Z",
    };

    const output = formatBriefForHandoff(sample);
    expect(output.startsWith("Before we continue, please confirm in 2–3 lines")).toBe(true);
    expect(output).toContain("**[REPLACED]** Use materialized view (Replaced by: Stored generated tsvector column)");
    expect(output).toContain("**[FINAL]** Use GIN index on search_vec");
    expect(output).toContain("**[TENTATIVE]** pg_trgm threshold 0.3");
    expect(output).toContain("## 7. What Couldn't Be Captured");
    expect(output).toContain("1 architecture diagram PNG");
    expect(
      formatBriefForHandoff({
        ...sample,
        sourceApp: "other",
        sourceLabel: "Perplexity",
      })
    ).toContain("_Source: Perplexity (8 turns)_");
  });

  it("rejects invalid CreateBriefInput and empty UpdateBriefInput payloads", () => {
    expect(
      CreateBriefInputSchema.safeParse({ sourceApp: "chatgpt", turns: [] }).success
    ).toBe(false);
    expect(
      CreateBriefInputSchema.safeParse({
        sourceApp: "other",
        sourceLabel: "Perplexity",
        turns: [{ role: "user", text: "hi" }],
      }).success
    ).toBe(true);
    expect(
      CreateBriefInputSchema.safeParse({
        sourceApp: "unknown-app",
        turns: [{ role: "user", text: "hi" }],
      }).success
    ).toBe(false);
    expect(UpdateBriefInputSchema.safeParse({}).success).toBe(false);
    expect(
      UpdateBriefInputSchema.safeParse({
        decisions: [{ decision: "x", rationale: "y", status: "invalid" }],
      }).success
    ).toBe(false);
  });
});

describe("sanitization, size caps, and rate limiting", () => {
  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it("strips query params and hashes from https/http URLs and rejects unsafe schemes", () => {
    expect(sanitizeSourceUrl("https://claude.ai/chat/abc?token=secret#frag")).toBe(
      "https://claude.ai/chat/abc"
    );
    expect(sanitizeSourceUrl("file:///etc/passwd")).toBeUndefined();
    expect(sanitizeSourceUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeSourceUrl("not a url")).toBeUndefined();
  });

  it("removes unsafe control bytes while keeping newlines and tabs", () => {
    expect(sanitizeControlChars("hello\u0000\u0007\n\tworld")).toBe("hello\n\tworld");
  });

  it("deduplicates uncapturableItems and throws 413 PayloadTooLargeError over 400k chars", () => {
    const ok = validateAndNormalizeTranscript({
      sourceApp: "chatgpt",
      sourceUrl: "https://chatgpt.com/c/123?foo=bar",
      turns: [{ role: "user", text: "  Hello\u0000  " }],
      uncapturableItems: ["PNG in turn 1", "PNG in turn 1", "   "],
    });
    expect(ok.turns).toEqual([{ role: "user", text: "Hello" }]);
    expect(ok.sourceUrl).toBe("https://chatgpt.com/c/123");
    expect(ok.uncapturableItems).toEqual(["PNG in turn 1"]);

    expect(() =>
      validateAndNormalizeTranscript({
        sourceApp: "chatgpt",
        turns: [
          { role: "user", text: "a".repeat(250_000) },
          { role: "assistant", text: "b".repeat(MAX_TRANSCRIPT_CHARS - 200_000) },
        ],
      })
    ).toThrow(PayloadTooLargeError);
  });

  it("enforces per-user sliding-window rate limits", () => {
    const t0 = 1_700_000_000_000;
    expect(checkRateLimit("user-a", 2, t0).allowed).toBe(true);
    expect(checkRateLimit("user-a", 2, t0 + 1000).allowed).toBe(true);
    expect(checkRateLimit("user-a", 2, t0 + 2000).allowed).toBe(false);
    // Isolated per user
    expect(checkRateLimit("user-b", 2, t0 + 2000).allowed).toBe(true);
    // Resets after 1 hour
    expect(checkRateLimit("user-a", 2, t0 + 60 * 60 * 1000 + 1).allowed).toBe(true);
  });
});
