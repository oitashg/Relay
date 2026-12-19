import type { CreateBriefInput, TranscriptTurn } from "./schemas";

export const MAX_TRANSCRIPT_CHARS = 400_000;

export class PayloadTooLargeError extends Error {
  readonly status = 413;
  constructor(message: string) {
    super(message);
    this.name = "PayloadTooLargeError";
  }
}

/**
 * Strips NUL bytes and non-whitespace ASCII control characters while keeping newlines and tabs.
 */
export function sanitizeControlChars(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

/**
 * Normalizes a source chat URL by allowing only http/https and stripping query parameters and hashes.
 */
export function sanitizeSourceUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return undefined;
    }
    return `${parsed.origin}${parsed.pathname}`.slice(0, 300);
  } catch {
    return undefined;
  }
}

export interface NormalizedTranscript {
  sourceApp: CreateBriefInput["sourceApp"];
  sourceLabel?: string;
  sourceUrl?: string;
  turns: TranscriptTurn[];
  uncapturableItems: string[];
  approxCharCount: number;
}

export function validateAndNormalizeTranscript(input: CreateBriefInput): NormalizedTranscript {
  let totalChars = 0;
  const turns: TranscriptTurn[] = [];

  for (const turn of input.turns) {
    const cleanText = sanitizeControlChars(turn.text).trim();
    if (!cleanText) continue;
    totalChars += cleanText.length;
    if (totalChars > MAX_TRANSCRIPT_CHARS) {
      throw new PayloadTooLargeError(
        `Transcript exceeds the ${MAX_TRANSCRIPT_CHARS.toLocaleString()} character limit.`
      );
    }
    turns.push({ role: turn.role, text: cleanText });
  }

  if (turns.length === 0) {
    throw new Error("Transcript contains no non-empty turns.");
  }

  const uncapturableItems = Array.from(
    new Set(
      (input.uncapturableItems ?? [])
        .map((item) => sanitizeControlChars(item).trim())
        .filter(Boolean)
    )
  );

  const cleanLabel = input.sourceLabel
    ? sanitizeControlChars(input.sourceLabel).trim().slice(0, 60) || undefined
    : undefined;

  return {
    sourceApp: input.sourceApp,
    sourceLabel: cleanLabel,
    sourceUrl: sanitizeSourceUrl(input.sourceUrl),
    turns,
    uncapturableItems,
    approxCharCount: totalChars,
  };
}

// Per-user sliding-window rate limiter (1 hour window) to protect the $5 monthly cap.
const rateLimitMap = new Map<string, number[]>();
const WINDOW_MS = 60 * 60 * 1000;

export function checkRateLimit(
  uid: string,
  limitPerHour: number,
  now: number = Date.now()
): { allowed: boolean; remaining: number; resetAt: number } {
  const cutoff = now - WINDOW_MS;
  const timestamps = (rateLimitMap.get(uid) ?? []).filter((ts) => ts > cutoff);

  if (timestamps.length >= limitPerHour) {
    rateLimitMap.set(uid, timestamps);
    return {
      allowed: false,
      remaining: 0,
      resetAt: timestamps[0] + WINDOW_MS,
    };
  }

  timestamps.push(now);
  rateLimitMap.set(uid, timestamps);
  return {
    allowed: true,
    remaining: Math.max(0, limitPerHour - timestamps.length),
    resetAt: timestamps[0] + WINDOW_MS,
  };
}

export function resetRateLimitsForTests(): void {
  rateLimitMap.clear();
}
