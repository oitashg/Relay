"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  formatBriefForHandoff,
  type BriefDocument,
  type DecisionItem,
  type DecisionStatus,
  type FailedAttempt,
  type KeySnippet,
} from "@/lib/schemas";
import { ConfirmModal } from "./ConfirmModal";

function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function BriefEditorClient({ initialBrief }: { initialBrief: BriefDocument }) {
  const router = useRouter();
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [title, setTitle] = useState(initialBrief.title);
  const [goalAndStatus, setGoalAndStatus] = useState(initialBrief.goalAndStatus);
  const [decisions, setDecisions] = useState<DecisionItem[]>(initialBrief.decisions);
  const [triedAndFailed, setTriedAndFailed] = useState<FailedAttempt[]>(
    initialBrief.triedAndFailed
  );
  const [userPreferencesText, setUserPreferencesText] = useState(
    initialBrief.userPreferences.join("\n")
  );
  const [keySnippets, setKeySnippets] = useState<KeySnippet[]>(initialBrief.keySnippets);
  const [nextStepsText, setNextStepsText] = useState(initialBrief.nextSteps.join("\n"));
  const [notCapturedText, setNotCapturedText] = useState(initialBrief.notCaptured.join("\n"));

  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const liveBrief: BriefDocument = useMemo(
    () => ({
      ...initialBrief,
      title: title.trim() || initialBrief.title,
      goalAndStatus: goalAndStatus.trim() || initialBrief.goalAndStatus,
      decisions: decisions
        .filter((d) => d.decision.trim().length > 0)
        .map((d) => ({
          decision: d.decision.trim(),
          rationale: d.rationale.trim(),
          status: d.status,
          ...(d.status === "replaced" && d.replacedBy?.trim()
            ? { replacedBy: d.replacedBy.trim() }
            : {}),
        })),
      triedAndFailed: triedAndFailed
        .filter((f) => f.attempt.trim().length > 0)
        .map((f) => ({ attempt: f.attempt.trim(), outcome: f.outcome.trim() })),
      userPreferences: splitLines(userPreferencesText),
      keySnippets: keySnippets
        .filter((s) => s.label.trim().length > 0 && s.content.trim().length > 0)
        .map((s) => ({
          label: s.label.trim(),
          language: s.language?.trim() || undefined,
          content: s.content,
        })),
      nextSteps: splitLines(nextStepsText),
      notCaptured: splitLines(notCapturedText),
    }),
    [
      initialBrief,
      title,
      goalAndStatus,
      decisions,
      triedAndFailed,
      userPreferencesText,
      keySnippets,
      nextStepsText,
      notCapturedText,
    ]
  );

  const formattedHandoff = useMemo(() => formatBriefForHandoff(liveBrief), [liveBrief]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSavedAt(null);
    try {
      const res = await fetch(`/api/briefs/${initialBrief.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: liveBrief.title,
          goalAndStatus: liveBrief.goalAndStatus,
          decisions: liveBrief.decisions,
          triedAndFailed: liveBrief.triedAndFailed,
          userPreferences: liveBrief.userPreferences,
          keySnippets: liveBrief.keySnippets,
          nextSteps: liveBrief.nextSteps,
          notCaptured: liveBrief.notCaptured,
        }),
      });
      const data = (await res.json()) as { error?: string; brief?: BriefDocument };
      if (!res.ok) {
        throw new Error(data.error || "Failed to save brief changes.");
      }
      setSavedAt(new Date().toLocaleTimeString());
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save brief changes.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/briefs/${initialBrief.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to delete brief.");
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete brief.");
      setDeleting(false);
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(formattedHandoff);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Failed to copy prompt to clipboard.");
    }
  }

  return (
    <div className="stack" style={{ gap: "18px" }}>
      <div className="editor-toolbar row-between">
        <div className="row" style={{ gap: "8px" }}>
          <Link href="/" className="btn btn-sm">
            ← Back
          </Link>
          <span className={`badge badge-${initialBrief.sourceApp}`}>
            <span className="badge-dot" aria-hidden="true" />
            {initialBrief.sourceLabel || initialBrief.sourceApp.toUpperCase()}
          </span>
          <span className="badge">{initialBrief.turnCount} turns</span>
          <span className="badge mono" style={{ fontSize: "0.7rem" }}>
            {initialBrief.modelUsed}
          </span>
          {savedAt && (
            <span className="badge badge-final">
              <span className="badge-dot" aria-hidden="true" />
              Saved {savedAt}
            </span>
          )}
        </div>
        <div className="row" style={{ gap: "8px" }}>
          <button type="button" className="btn btn-sm" onClick={handleCopy}>
            {copied ? "Copied!" : "Copy Prompt"}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => setConfirmOpen(true)}
          >
            Delete
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="tabs" role="tablist" aria-label="Brief editor view">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "edit"}
          className={`tab-btn ${tab === "edit" ? "active" : ""}`}
          onClick={() => setTab("edit")}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
          </svg>
          Edit 7-Section Brief
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "preview"}
          className={`tab-btn ${tab === "preview" ? "active" : ""}`}
          onClick={() => setTab("preview")}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          Handoff Preview
        </button>
      </div>

      {tab === "preview" ? (
        <div className="preview-window">
          <div className="preview-chrome">
            <div className="row" style={{ gap: "10px" }}>
              <span className="preview-dots" aria-hidden="true">
                <span style={{ background: "#ef4444" }} />
                <span style={{ background: "#f59e0b" }} />
                <span style={{ background: "#22c55e" }} />
              </span>
              <span>Exact message placed into AI composer — never auto-sent</span>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleCopy}>
              {copied ? "Copied!" : "Copy Prompt"}
            </button>
          </div>
          <pre className="preview-box">{formattedHandoff}</pre>
        </div>
      ) : (
        <div className="stack">
          <div className="card stack">
            <div>
              <label className="field-label" htmlFor="brief-title">
                Brief Title
              </label>
              <input
                id="brief-title"
                className="input"
                style={{ fontSize: "1rem", fontWeight: 600 }}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="section-head">
              <div className="section-title-group">
                <span className="section-num">01</span>
                <div>
                  <h2 className="section-heading">Goal &amp; Current Status</h2>
                  <p className="section-desc">
                    What the user is building and exactly where the conversation left off.
                  </p>
                </div>
              </div>
            </div>
            <textarea
              id="brief-goal"
              aria-label="Goal and current status"
              className="textarea"
              style={{ minHeight: "104px" }}
              value={goalAndStatus}
              onChange={(e) => setGoalAndStatus(e.target.value)}
            />
          </div>

          <div className="card stack">
            <div className="section-head">
              <div className="section-title-group">
                <span className="section-num">02</span>
                <div>
                  <h2 className="section-heading">Decisions Made &amp; Status</h2>
                  <p className="section-desc">
                    Distinguish final commitments from tentative ideas and replaced choices.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setDecisions((prev) => [
                    ...prev,
                    { decision: "", rationale: "", status: "final" },
                  ])
                }
              >
                + Add Decision
              </button>
            </div>
            {decisions.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No decisions recorded yet.
              </p>
            ) : (
              decisions.map((item, idx) => (
                <div key={idx} className={`subcard subcard-${item.status}`}>
                  <div className="row-between">
                    <span className={`badge badge-${item.status}`}>
                      <span className="badge-dot" aria-hidden="true" />
                      {item.status.toUpperCase()}
                    </span>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        setDecisions((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      Remove
                    </button>
                  </div>
                  <div className="row" style={{ alignItems: "flex-start" }}>
                    <div style={{ flex: "2 1 260px" }}>
                      <label className="field-label">Decision</label>
                      <input
                        className="input"
                        value={item.decision}
                        onChange={(e) =>
                          setDecisions((prev) =>
                            prev.map((d, i) =>
                              i === idx ? { ...d, decision: e.target.value } : d
                            )
                          )
                        }
                      />
                    </div>
                    <div style={{ flex: "1 1 140px" }}>
                      <label className="field-label">Status</label>
                      <select
                        className="select"
                        value={item.status}
                        onChange={(e) =>
                          setDecisions((prev) =>
                            prev.map((d, i) =>
                              i === idx
                                ? { ...d, status: e.target.value as DecisionStatus }
                                : d
                            )
                          )
                        }
                      >
                        <option value="final">final</option>
                        <option value="tentative">tentative</option>
                        <option value="replaced">replaced</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="field-label">Rationale (Why)</label>
                    <input
                      className="input"
                      value={item.rationale}
                      onChange={(e) =>
                        setDecisions((prev) =>
                          prev.map((d, i) =>
                            i === idx ? { ...d, rationale: e.target.value } : d
                          )
                        )
                      }
                    />
                  </div>
                  {item.status === "replaced" && (
                    <div>
                      <label className="field-label">Replaced By</label>
                      <input
                        className="input"
                        value={item.replacedBy ?? ""}
                        placeholder="Describe the newer decision that superseded this"
                        onChange={(e) =>
                          setDecisions((prev) =>
                            prev.map((d, i) =>
                              i === idx ? { ...d, replacedBy: e.target.value } : d
                            )
                          )
                        }
                      />
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="card stack">
            <div className="section-head">
              <div className="section-title-group">
                <span className="section-num">03</span>
                <div>
                  <h2 className="section-heading">What Was Tried &amp; Failed</h2>
                  <p className="section-desc">
                    Prevents the next AI from repeating dead-end approaches.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setTriedAndFailed((prev) => [...prev, { attempt: "", outcome: "" }])
                }
              >
                + Add Attempt
              </button>
            </div>
            {triedAndFailed.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No failed attempts recorded.
              </p>
            ) : (
              triedAndFailed.map((item, idx) => (
                <div key={idx} className="subcard">
                  <div className="row-between">
                    <span className="badge">Attempt #{idx + 1}</span>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        setTriedAndFailed((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      Remove
                    </button>
                  </div>
                  <input
                    className="input"
                    placeholder="What was tried"
                    value={item.attempt}
                    onChange={(e) =>
                      setTriedAndFailed((prev) =>
                        prev.map((f, i) => (i === idx ? { ...f, attempt: e.target.value } : f))
                      )
                    }
                  />
                  <input
                    className="input"
                    placeholder="Why it failed / outcome"
                    value={item.outcome}
                    onChange={(e) =>
                      setTriedAndFailed((prev) =>
                        prev.map((f, i) => (i === idx ? { ...f, outcome: e.target.value } : f))
                      )
                    }
                  />
                </div>
              ))
            )}
          </div>

          <div className="card stack">
            <div className="section-title-group">
              <span className="section-num">04</span>
              <div>
                <h2 className="section-heading">User Preferences &amp; Constraints</h2>
                <p className="section-desc">
                  One per line — tone, stack, coding style, or hard limits stated in chat.
                </p>
              </div>
            </div>
            <textarea
              id="brief-prefs"
              aria-label="User preferences and constraints"
              className="textarea"
              value={userPreferencesText}
              onChange={(e) => setUserPreferencesText(e.target.value)}
            />
          </div>

          <div className="card stack">
            <div className="section-head">
              <div className="section-title-group">
                <span className="section-num">05</span>
                <div>
                  <h2 className="section-heading">Key Code or Text Snippets</h2>
                  <p className="section-desc">
                    Essential schemas, commands, or paragraphs carried forward verbatim.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setKeySnippets((prev) => [
                    ...prev,
                    { label: "", language: "", content: "" },
                  ])
                }
              >
                + Add Snippet
              </button>
            </div>
            {keySnippets.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No snippets captured.
              </p>
            ) : (
              keySnippets.map((snippet, idx) => (
                <div key={idx} className="subcard">
                  <div className="row-between">
                    <div className="row" style={{ flex: 1 }}>
                      <input
                        className="input"
                        style={{ flex: "2 1 200px" }}
                        placeholder="Snippet label"
                        value={snippet.label}
                        onChange={(e) =>
                          setKeySnippets((prev) =>
                            prev.map((s, i) =>
                              i === idx ? { ...s, label: e.target.value } : s
                            )
                          )
                        }
                      />
                      <input
                        className="input mono"
                        style={{ flex: "1 1 110px" }}
                        placeholder="ts, sql, bash..."
                        value={snippet.language ?? ""}
                        onChange={(e) =>
                          setKeySnippets((prev) =>
                            prev.map((s, i) =>
                              i === idx ? { ...s, language: e.target.value } : s
                            )
                          )
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        setKeySnippets((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      Remove
                    </button>
                  </div>
                  <textarea
                    className="textarea mono"
                    style={{ minHeight: "120px" }}
                    value={snippet.content}
                    onChange={(e) =>
                      setKeySnippets((prev) =>
                        prev.map((s, i) =>
                          i === idx ? { ...s, content: e.target.value } : s
                        )
                      )
                    }
                  />
                </div>
              ))
            )}
          </div>

          <div className="card stack">
            <div className="section-title-group">
              <span className="section-num">06</span>
              <div>
                <h2 className="section-heading">Next Steps</h2>
                <p className="section-desc">
                  Ordered action items (one per line) for the next AI session to pick up.
                </p>
              </div>
            </div>
            <textarea
              id="brief-next"
              aria-label="Next steps"
              className="textarea"
              value={nextStepsText}
              onChange={(e) => setNextStepsText(e.target.value)}
            />
          </div>

          <div className="card stack">
            <div className="section-title-group">
              <span className="section-num">07</span>
              <div>
                <h2 className="section-heading">What Couldn&apos;t Be Captured</h2>
                <p className="section-desc">
                  Images, PDFs, diagrams, or external files flagged as missing (one per line).
                </p>
              </div>
            </div>
            <textarea
              id="brief-missing"
              aria-label="What could not be captured"
              className="textarea"
              value={notCapturedText}
              onChange={(e) => setNotCapturedText(e.target.value)}
            />
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmOpen}
        title="Delete handoff brief?"
        description={`This permanently deletes "${liveBrief.title}". This action cannot be undone.`}
        confirmLabel="Delete Permanently"
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
