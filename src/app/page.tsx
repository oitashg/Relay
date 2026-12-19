import Link from "next/link";
import { BriefListClient } from "@/components/BriefListClient";
import { GoogleMark } from "@/components/GoogleMark";
import { getServerSession } from "@/lib/auth";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getServerSession();

  if (!user) {
    return (
      <div className="stack" style={{ gap: "26px" }}>
        <section className="hero">
          <div className="hero-pill">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z" />
            </svg>
            Cross-App AI Context Handoff · Privacy-First · Never Auto-Sends
          </div>

          <h1 className="hero-title">
            Move conversations across any AI app
            <br className="hero-break" />{" "}
            <span className="hero-gradient">without losing context.</span>
          </h1>

          <p className="hero-subtitle">
            Relay reads your conversation only when you click{" "}
            <strong>Brief This Chat</strong>, writes a grounded 7-section handoff brief
            automatically, discards the raw transcript immediately, and loads it into your next AI
            composer for you to review and send.
          </p>

          <div className="row" style={{ justifyContent: "center", gap: "12px", marginTop: "4px" }}>
            <Link href="/connect" className="btn btn-primary btn-lg">
              <GoogleMark size={14} onDark />
              Sign In &amp; Connect Extension
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14" />
                <path d="M13 5l7 7-7 7" />
              </svg>
            </Link>
          </div>
        </section>

        <section className="flow-strip" aria-label="How Relay works">
          <div className="flow-node">
            <span className="flow-step">Step 01 · Capture</span>
            <span className="flow-label">Click Brief This Chat</span>
            <span className="flow-desc">
              Scrolls &amp; captures your active AI chat on click — ChatGPT, Claude, Gemini,
              Perplexity, DeepSeek, Grok, and more.
            </span>
          </div>

          <span className="flow-arrow" aria-hidden="true">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12h14" />
              <path d="M13 6l6 6-6 6" />
            </svg>
          </span>

          <div className="flow-node">
            <span className="flow-step">Step 02 · Brief</span>
            <span className="flow-label">Gemini Writes 7 Sections</span>
            <span className="flow-desc">
              Extracts decisions, failed tries, snippets &amp; missing media — then drops raw text.
            </span>
          </div>

          <span className="flow-arrow" aria-hidden="true">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12h14" />
              <path d="M13 6l6 6-6 6" />
            </svg>
          </span>

          <div className="flow-node">
            <span className="flow-step">Step 03 · Handoff</span>
            <span className="flow-label">Load Into Any AI App</span>
            <span className="flow-desc">
              Places a confirmation-first brief into any AI chat composer. You always press Send.
            </span>
          </div>
        </section>

        <section className="feature-grid">
          <div className="feature-card">
            <span className="feature-icon" aria-hidden="true">
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <path d="M9 12l2 2 4-4" />
              </svg>
            </span>
            <h3>Click-Only Privacy</h3>
            <p>
              Zero background scraping (<code>activeTab</code> only). Raw transcripts are never saved to the
              database and API keys stay strictly on the server.
            </p>
          </div>

          <div className="feature-card">
            <span className="feature-icon" aria-hidden="true">
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="4" y="4" width="16" height="16" rx="2" />
                <path d="M8 9h8" />
                <path d="M8 13h8" />
                <path d="M8 17h5" />
              </svg>
            </span>
            <h3>Grounded 7-Section Briefs</h3>
            <p>
              Separates <strong>final</strong>, <strong>tentative</strong>, and{" "}
              <strong>replaced</strong> decisions, flags images that couldn&apos;t be captured,
              and blocks prompt injections with randomized XML delimiters.
            </p>
          </div>

          <div className="feature-card">
            <span className="feature-icon" aria-hidden="true">
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M22 2L11 13" />
                <path d="M22 2l-7 20-4-9-9-4 20-7z" />
              </svg>
            </span>
            <h3>Human-in-the-Loop Load</h3>
            <p>
              Every handoff opens by asking the next AI to confirm in 2–3 lines what it understood.
              Relay never presses Send on your behalf.
            </p>
          </div>
        </section>
      </div>
    );
  }

  const briefs = await getStore().listBriefs(user.uid, { limit: 50 });
  return <BriefListClient initialBriefs={briefs} />;
}
