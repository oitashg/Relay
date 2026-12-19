import crypto from "node:crypto";
import { authenticateRequest } from "@/lib/auth";
import { getRateLimitPerHour } from "@/lib/config";
import { jsonWithCors, optionsWithCors } from "@/lib/cors";
import { generateHandoffBrief } from "@/lib/gemini";
import { logEvent } from "@/lib/logger";
import {
  checkRateLimit,
  PayloadTooLargeError,
  validateAndNormalizeTranscript,
} from "@/lib/sanitize";
import { CreateBriefInputSchema, SourceAppSchema, type BriefDocument } from "@/lib/schemas";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function OPTIONS(req: Request) {
  return optionsWithCors(req);
}

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return jsonWithCors(req, { error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim() || undefined;
  const sourceParam = searchParams.get("sourceApp")?.trim();
  const parsedSource = sourceParam ? SourceAppSchema.safeParse(sourceParam) : null;
  if (parsedSource && !parsedSource.success) {
    return jsonWithCors(req, { error: "Invalid sourceApp filter." }, { status: 400 });
  }

  const rawLimit = Number.parseInt(searchParams.get("limit") ?? "50", 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 50;

  const briefs = await getStore().listBriefs(user.uid, {
    q,
    sourceApp: parsedSource?.success ? parsedSource.data : undefined,
    limit,
  });

  return jsonWithCors(req, { briefs });
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return jsonWithCors(req, { error: "Unauthorized" }, { status: 401 });
  }

  const rate = checkRateLimit(user.uid, getRateLimitPerHour());
  if (!rate.allowed) {
    return jsonWithCors(
      req,
      { error: "Rate limit exceeded. Try again later to stay within your monthly budget." },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonWithCors(req, { error: "Malformed JSON request body." }, { status: 400 });
  }

  const parsedInput = CreateBriefInputSchema.safeParse(body);
  if (!parsedInput.success) {
    return jsonWithCors(
      req,
      {
        error: "Invalid transcript payload.",
        details: parsedInput.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 }
    );
  }

  try {
    const normalized = validateAndNormalizeTranscript(parsedInput.data);
    const { brief: generated, modelUsed } = await generateHandoffBrief(normalized);

    const now = new Date().toISOString();
    const doc: BriefDocument = {
      id: crypto.randomUUID(),
      uid: user.uid,
      ...generated,
      sourceApp: normalized.sourceApp,
      ...(normalized.sourceLabel ? { sourceLabel: normalized.sourceLabel } : {}),
      ...(normalized.sourceUrl ? { sourceUrl: normalized.sourceUrl } : {}),
      turnCount: normalized.turns.length,
      approxCharCount: normalized.approxCharCount,
      modelUsed,
      createdAt: now,
      updatedAt: now,
    };

    // Persist only the structured brief; raw transcript is discarded from memory immediately.
    const saved = await getStore().createBrief(user.uid, doc);
    logEvent("INFO", "Brief created", {
      uid: user.uid,
      briefId: saved.id,
      sourceApp: saved.sourceApp,
      turnCount: saved.turnCount,
      approxCharCount: saved.approxCharCount,
      modelUsed: saved.modelUsed,
    });

    return jsonWithCors(req, { brief: saved }, { status: 201 });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return jsonWithCors(req, { error: err.message }, { status: 413 });
    }
    const msg = err instanceof Error ? err.message : "Failed to generate brief.";
    logEvent("ERROR", "POST /api/briefs failed", { uid: user.uid, error: msg });
    return jsonWithCors(req, { error: "Failed to generate handoff brief." }, { status: 500 });
  }
}
