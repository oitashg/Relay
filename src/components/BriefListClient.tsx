"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatBriefForHandoff, type BriefDocument, type SourceApp } from "@/lib/schemas";
import { ConfirmModal } from "./ConfirmModal";

const SOURCE_FILTERS: Array<{ value: "all" | SourceApp; label: string }> = [
  { value: "all", label: "All" },
  { value: "chatgpt", label: "ChatGPT" },
  { value: "claude", label: "Claude" },
  { value: "gemini", label: "Gemini" },
  { value: "other", label: "Other AI" },
  { value: "manual", label: "Manual" },
];

const SOURCE_LABELS: Record<SourceApp, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  other: "Other AI",
  manual: "Manual",
};

const UTC_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatUpdatedAt(iso: string, mounted: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (!mounted) {
    return `${UTC_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  }
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function BriefListClient({ initialBriefs }: { initialBriefs: BriefDocument[] }) {
  const [briefs, setBriefs] = useState<BriefDocument[]>(initialBriefs);
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | SourceApp>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BriefDocument | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const stats = useMemo(() => {
    const counts: Record<"all" | SourceApp, number> = {
      all: briefs.length,
      chatgpt: 0,
      claude: 0,
      gemini: 0,
      other: 0,
      manual: 0,
    };
    let totalDecisions = 0;
    const apps = new Set<SourceApp>();
    for (const b of briefs) {
      counts[b.sourceApp] = (counts[b.sourceApp] || 0) + 1;
      totalDecisions += b.decisions.length;
      apps.add(b.sourceApp);
    }
    return { counts, totalDecisions, appsCount: apps.size };
  }, [briefs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return briefs.filter((b) => {
      if (sourceFilter !== "all" && b.sourceApp !== sourceFilter) return false;
      if (!q) return true;
      const text = [b.title, b.goalAndStatus, ...b.nextSteps].join(" ").toLowerCase();
      return text.includes(q);
    });
  }, [briefs, query, sourceFilter]);

  async function handleCopy(brief: BriefDocument) {
    try {
      await navigator.clipboard.writeText(formatBriefForHandoff(brief));
      setCopiedId(brief.id);
      setTimeout(() => setCopiedId((prev) => (prev === brief.id ? null : prev)), 2000);
    } catch {
      setError("Clipboard copy failed in this browser context.");
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/briefs/${pendingDelete.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to delete brief.");
      }
      setBriefs((prev) => prev.filter((item) => item.id !== pendingDelete.id));
      setPendingDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete brief.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="stack" style={{ gap: "20px" }}>
      <div className="row-between">
        <div>
          <h1 className="page-title">Handoff Briefs</h1>
          <p className="muted" style={{ margin: 0 }}>
            Review, edit, copy, or delete structured briefs before loading them into a new AI chat.
          </p>
        </div>
        <div className="row">
          <Link href="/new" className="btn">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Paste Transcript
          </Link>
          <Link href="/connect" className="btn btn-primary">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            Extension Setup
          </Link>
        </div>
      </div>

      <section className="stats-grid" aria-label="Brief summary statistics">
        <div className="stat-card">
          <div>
            <div className="stat-value">{briefs.length}</div>
            <div className="stat-label">Total Saved Briefs</div>
          </div>
          <span className="stat-icon" aria-hidden="true">
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="16" y1="13" x2="8" y2="13" />
              <line x1="16" y1="17" x2="8" y2="17" />
            </svg>
          </span>
        </div>

        <div className="stat-card">
          <div>
            <div className="stat-value">{stats.totalDecisions}</div>
            <div className="stat-label">Decisions Tracked</div>
          </div>
          <span className="stat-icon" aria-hidden="true">
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9 11l3 3L22 4" />
              <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
            </svg>
          </span>
        </div>

        <div className="stat-card">
          <div>
            <div className="stat-value">{stats.appsCount}</div>
            <div className="stat-label">AI Sources Bridged</div>
          </div>
          <span className="stat-icon" aria-hidden="true">
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 9h14l-4-4" />
              <path d="M19 15H5l4 4" />
            </svg>
          </span>
        </div>
      </section>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card" style={{ padding: "12px 14px" }}>
        <div className="row-between">
          <div className="search-wrap">
            <span className="search-icon" aria-hidden="true">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </span>
            <input
              type="search"
              className="input"
              placeholder="Search briefs by title, goal, or next step..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="filter-group" role="tablist" aria-label="Filter by source app">
            {SOURCE_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                role="tab"
                aria-selected={sourceFilter === f.value}
                className={`filter-pill ${sourceFilter === f.value ? "active" : ""}`}
                onClick={() => setSourceFilter(f.value)}
              >
                {f.label}
                <span className="count-chip">{stats.counts[f.value] ?? 0}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card empty-state">
          <span className="empty-icon" aria-hidden="true">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 9h14l-4-4" />
              <path d="M19 15H5l4 4" />
            </svg>
          </span>
          <div>
            <p style={{ margin: "0 0 4px", fontSize: "1.05rem", fontWeight: 700 }}>
              No matching briefs yet
            </p>
            <p className="muted" style={{ margin: 0, maxWidth: "420px" }}>
              Open any AI chat app and click{" "}
              <strong>Brief This Chat</strong> in the Relay extension — or paste a
              transcript manually below.
            </p>
          </div>
          <div className="row" style={{ justifyContent: "center", marginTop: "6px" }}>
            <Link href="/new" className="btn btn-primary btn-sm">
              + Paste Transcript
            </Link>
            <Link href="/connect" className="btn btn-sm">
              Connect Extension
            </Link>
          </div>
        </div>
      ) : (
        <div className="stack">
          {filtered.map((brief) => (
            <article
              key={brief.id}
              className={`card brief-card brief-card-${brief.sourceApp} stack`}
              style={{ gap: "12px" }}
            >
              <div className="row-between">
                <div className="row" style={{ gap: "8px" }}>
                  <span className={`badge badge-${brief.sourceApp}`}>
                    <span className="badge-dot" aria-hidden="true" />
                    {brief.sourceLabel || SOURCE_LABELS[brief.sourceApp] || brief.sourceApp}
                  </span>
                  <span className="badge">{brief.turnCount} turns</span>
                  <span className="badge mono" style={{ fontSize: "0.7rem" }}>
                    {brief.modelUsed}
                  </span>
                </div>
                <time
                  dateTime={brief.updatedAt}
                  className="muted"
                  style={{ fontSize: "0.79rem" }}
                >
                  Updated {formatUpdatedAt(brief.updatedAt, mounted)}
                </time>
              </div>

              <div>
                <Link href={`/briefs/${brief.id}`} className="brief-card-title">
                  {brief.title}
                </Link>
                <p
                  className="muted"
                  style={{ margin: "6px 0 0", fontSize: "0.91rem", lineHeight: 1.55 }}
                >
                  {brief.goalAndStatus}
                </p>
              </div>

              <div className="row-between brief-card-footer">
                <div className="row" style={{ gap: "8px" }}>
                  <span className="muted" style={{ fontSize: "0.82rem", fontWeight: 500 }}>
                    {brief.decisions.length} decision{brief.decisions.length === 1 ? "" : "s"} ·{" "}
                    {brief.nextSteps.length} next step{brief.nextSteps.length === 1 ? "" : "s"}
                  </span>
                  {brief.notCaptured.length > 0 && (
                    <span className="badge badge-warn">
                      <span className="badge-dot" aria-hidden="true" />
                      {brief.notCaptured.length} uncaptured
                    </span>
                  )}
                </div>

                <div className="row" style={{ gap: "8px" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleCopy(brief)}
                  >
                    {copiedId === brief.id ? (
                      <>
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#15803d"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        Copied!
                      </>
                    ) : (
                      <>
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        Copy Prompt
                      </>
                    )}
                  </button>
                  <Link href={`/briefs/${brief.id}`} className="btn btn-primary btn-sm">
                    Review &amp; Edit
                    <svg
                      width="13"
                      height="13"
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
                  </Link>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setPendingDelete(brief)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="Delete handoff brief?"
        description={
          pendingDelete
            ? `This permanently deletes "${pendingDelete.title}". This action cannot be undone.`
            : ""
        }
        confirmLabel="Delete Permanently"
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
