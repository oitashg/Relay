"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { SourceApp, TranscriptTurn } from "@/lib/schemas";

const SAMPLE_RAW_CHAT = `User: We need to migrate our search API from Elasticsearch to PostgreSQL pg_trgm + tsvector to save $180/month. Strict TypeScript, minimal dependencies.
Assistant: Are you doing fuzzy typo matching or mainly prefix + keyword search?
User: I uploaded an architecture diagram image earlier. Mainly prefix autocomplete plus weighted full-text search. Let's initially try a materialized view refreshed every 5 minutes.
Assistant: A 5-minute materialized view can go stale when inventory changes and REFRESH CONCURRENTLY spikes I/O.
User: Good catch — let's drop the materialized view and use a stored generated tsvector column with a GIN index instead. Keep pg_trgm threshold at 0.3 tentatively.`;

const SOURCE_OPTIONS: Array<{ value: SourceApp; label: string; color: string }> = [
  { value: "manual", label: "Manual Paste", color: "#64748b" },
  { value: "chatgpt", label: "ChatGPT", color: "#10b981" },
  { value: "claude", label: "Claude", color: "#f97316" },
  { value: "gemini", label: "Gemini", color: "#6366f1" },
  { value: "other", label: "Other AI", color: "#06b6d4" },
];

function parseTranscriptText(raw: string): TranscriptTurn[] {
  const lines = raw.split(/\r?\n/);
  const turns: TranscriptTurn[] = [];
  let currentRole: "user" | "assistant" = "user";
  let buffer: string[] = [];

  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) {
      turns.push({ role: currentRole, text });
    }
    buffer = [];
  };

  for (const line of lines) {
    const userMatch = line.match(/^(?:User|Human|Me)\s*:\s*(.*)$/i);
    const assistantMatch = line.match(/^(?:Assistant|AI|ChatGPT|Claude|Gemini|Model)\s*:\s*(.*)$/i);
    if (userMatch) {
      flush();
      currentRole = "user";
      if (userMatch[1]) buffer.push(userMatch[1]);
    } else if (assistantMatch) {
      flush();
      currentRole = "assistant";
      if (assistantMatch[1]) buffer.push(assistantMatch[1]);
    } else {
      buffer.push(line);
    }
  }
  flush();
  return turns;
}

export function ManualBriefClient() {
  const router = useRouter();
  const [sourceApp, setSourceApp] = useState<SourceApp>("manual");
  const [sourceLabel, setSourceLabel] = useState("");
  const [rawTranscript, setRawTranscript] = useState("");
  const [uncapturableText, setUncapturableText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const detectedTurns = useMemo(() => parseTranscriptText(rawTranscript), [rawTranscript]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (detectedTurns.length === 0) {
      setError("Paste at least one message turn before generating a brief.");
      return;
    }

    const uncapturableItems = uncapturableText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    setSubmitting(true);
    try {
      const res = await fetch("/api/briefs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceApp,
          ...(sourceApp === "other" && sourceLabel.trim()
            ? { sourceLabel: sourceLabel.trim() }
            : {}),
          turns: detectedTurns,
          uncapturableItems,
        }),
      });
      const data = (await res.json()) as { error?: string; brief?: { id: string } };
      if (!res.ok || !data.brief) {
        throw new Error(data.error || "Failed to generate handoff brief.");
      }
      router.push(`/briefs/${data.brief.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate handoff brief.");
      setSubmitting(false);
    }
  }

  return (
    <form className="card stack" style={{ maxWidth: "820px", margin: "0 auto", gap: "20px" }} onSubmit={handleSubmit}>
      <div className="row-between">
        <div>
          <h1 className="page-title" style={{ fontSize: "1.48rem" }}>
            Paste Transcript
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            Generate a structured 7-section handoff brief directly without the browser extension.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          style={{
            background: "var(--primary-soft)",
            borderColor: "var(--primary-border)",
            color: "var(--primary)",
          }}
          onClick={() => {
            setSourceApp("claude");
            setRawTranscript(SAMPLE_RAW_CHAT);
            setUncapturableText("1 architecture diagram image mentioned in turn 3");
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z" />
          </svg>
          Load Sample Chat
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div>
        <span className="field-label">Source App</span>
        <div className="source-pills" role="radiogroup" aria-label="Source AI app">
          {SOURCE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={sourceApp === opt.value}
              className={`source-pill ${sourceApp === opt.value ? "active" : ""}`}
              onClick={() => setSourceApp(opt.value)}
            >
              <span className="source-dot" style={{ background: opt.color }} aria-hidden="true" />
              {opt.label}
            </button>
          ))}
        </div>
        {sourceApp === "other" && (
          <div style={{ marginTop: "10px", maxWidth: "320px" }}>
            <label className="field-label" htmlFor="source-label">
              AI App Name (optional)
            </label>
            <input
              id="source-label"
              className="input"
              placeholder="e.g. Perplexity, DeepSeek, Grok"
              maxLength={60}
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
            />
          </div>
        )}
      </div>

      <div>
        <label className="field-label" htmlFor="raw-transcript">
          Conversation Transcript (prefix turns with <code>User:</code> and <code>Assistant:</code>)
        </label>
        <textarea
          id="raw-transcript"
          className="textarea mono"
          style={{ minHeight: "250px" }}
          placeholder={"User: ...\nAssistant: ..."}
          value={rawTranscript}
          onChange={(e) => setRawTranscript(e.target.value)}
        />
        <div className="row-between" style={{ marginTop: "6px" }}>
          <span className="muted" style={{ fontSize: "0.78rem" }}>
            {detectedTurns.length} turn{detectedTurns.length === 1 ? "" : "s"} detected ·{" "}
            {rawTranscript.length.toLocaleString()} chars
          </span>
          <span className="muted" style={{ fontSize: "0.78rem" }}>
            Supports <code>User</code>, <code>Human</code>, <code>Assistant</code>, <code>ChatGPT</code>,{" "}
            <code>Claude</code>, <code>Gemini</code>
          </span>
        </div>
        {sourceApp === "other" && (
          <div style={{ marginTop: "10px", maxWidth: "320px" }}>
            <label className="field-label" htmlFor="source-label">
              AI App Name (optional)
            </label>
            <input
              id="source-label"
              className="input"
              placeholder="e.g. Perplexity, DeepSeek, Grok"
              maxLength={60}
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
            />
          </div>
        )}
      </div>

      <div>
        <label className="field-label" htmlFor="uncapturable-items">
          Uncapturable Items (optional, one per line — images, files, screenshots)
        </label>
        <textarea
          id="uncapturable-items"
          className="textarea"
          style={{ minHeight: "76px" }}
          placeholder="e.g. 1 architecture PNG in turn 3"
          value={uncapturableText}
          onChange={(e) => setUncapturableText(e.target.value)}
        />
      </div>

      <div
        className="row-between"
        style={{ paddingTop: "14px", borderTop: "1px solid var(--border)" }}
      >
        <span className="trust-pill">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#15803d"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="M9 12l2 2 4-4" />
          </svg>
          Raw transcript discarded right after generation
        </span>
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? "Generating Brief..." : "Generate Handoff Brief"}
          {!submitting && (
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
              <path d="M13 6l6 6-6 6" />
            </svg>
          )}
        </button>
      </div>
    </form>
  );
}
