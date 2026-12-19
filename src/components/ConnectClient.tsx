"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AuthUser } from "@/lib/auth";
import { ConfirmModal } from "./ConfirmModal";
import { GoogleMark } from "./GoogleMark";

interface ConnectClientProps {
  initialUser: AuthUser | null;
  devMode: boolean;
  firebaseConfig: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    googleClientId: string;
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

export function ConnectClient({
  initialUser,
  devMode,
  firebaseConfig,
}: ConnectClientProps) {
  const router = useRouter();
  const googleBtnRef = useRef<HTMLDivElement | null>(null);
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [gsiReady, setGsiReady] = useState(false);

  const hasGoogleConfig = Boolean(firebaseConfig.apiKey && firebaseConfig.googleClientId);

  useEffect(() => {
    setUser(initialUser);
    if (!initialUser) {
      setStatusMsg(null);
      setError(null);
      setGsiReady(false);
    }
  }, [initialUser]);

  useEffect(() => {
    if (user || !hasGoogleConfig || !googleBtnRef.current) return;

    const container = googleBtnRef.current;
    let cancelled = false;
    let appendedScript: HTMLScriptElement | null = null;

    const initGoogleButton = () => {
      if (cancelled || !window.google?.accounts?.id) return;
      container.innerHTML = "";
      window.google.accounts.id.initialize({
        client_id: firebaseConfig.googleClientId,
        callback: async ({ credential }) => {
          if (!credential) return;
          setBusy(true);
          setError(null);
          try {
            // Exchange Google OAuth ID token for a Firebase / Identity Platform ID token.
            const idpRes = await fetch(
              `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  postBody: `id_token=${encodeURIComponent(credential)}&providerId=google.com`,
                  requestUri: window.location.origin,
                  returnIdpCredential: true,
                  returnSecureToken: true,
                }),
              }
            );
            const idpData = (await idpRes.json()) as {
              idToken?: string;
              error?: { message?: string };
            };
            if (!idpRes.ok || !idpData.idToken) {
              throw new Error(idpData.error?.message || "Identity Platform sign-in failed.");
            }
            const sessRes = await fetch("/api/auth/session", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ idToken: idpData.idToken }),
            });
            const sessData = (await sessRes.json()) as { user?: AuthUser; error?: string };
            if (!sessRes.ok || !sessData.user) {
              throw new Error(sessData.error || "Session creation failed.");
            }
            container.innerHTML = "";
            setUser(sessData.user);
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Google Sign-In failed.");
          } finally {
            setBusy(false);
          }
        },
      });
      window.google.accounts.id.renderButton(container, {
        type: "standard",
        theme: "outline",
        size: "large",
        text: "signin_with",
        shape: "rectangular",
        logo_alignment: "left",
        width: 280,
      });
      setGsiReady(true);
    };

    if (window.google?.accounts?.id) {
      initGoogleButton();
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = initGoogleButton;
      document.head.appendChild(script);
      appendedScript = script;
    }

    return () => {
      cancelled = true;
      setGsiReady(false);
      container.innerHTML = "";
      if (appendedScript) {
        appendedScript.remove();
      }
    };
  }, [user, hasGoogleConfig, firebaseConfig.apiKey, firebaseConfig.googleClientId, router]);

  async function handleDevSignIn() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "dev" }),
      });
      const data = (await res.json()) as { user?: AuthUser; error?: string };
      if (!res.ok || !data.user) {
        throw new Error(data.error || "Local dev sign-in failed.");
      }
      setUser(data.user);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Local dev sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeAll() {
    setBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/auth/extension-token", { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to revoke tokens.");
      }
      setConfirmRevoke(false);
      setStatusMsg("All existing extension sessions have been disconnected.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke tokens.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ maxWidth: "740px", margin: "0 auto", gap: "20px" }}>
      <div>
        <h1 className="page-title">Sign In &amp; Connect Chrome Extension</h1>
        <p className="muted" style={{ margin: 0 }}>
          Your Gemini API credentials always remain securely on the server. The Chrome extension
          authenticates only with a revocable user session token.
        </p>
      </div>

      <div className="stepper" aria-label="Onboarding steps">
        <div className={`step-pill ${user ? "done" : "current"}`}>
          <span className="step-circle" aria-hidden="true">
            {user ? "✓" : "1"}
          </span>
          <GoogleMark size={15} />
          <span>Sign In</span>
        </div>
        <div className={`step-pill ${user ? "current" : ""}`}>
          <span className="step-circle" aria-hidden="true">
            2
          </span>
          <span>Connect Chrome Extension</span>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {statusMsg && <div className="alert alert-success">{statusMsg}</div>}

      {!user ? (
        <div key="signed-out-card" className="card stack" style={{ gap: "18px", padding: "24px" }}>
          <div>
            <h2 style={{ margin: "0 0 4px", fontSize: "1.18rem", fontWeight: 700 }}>
              1. Sign in to Relay
            </h2>
            <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
              Use your Google account to keep your handoff briefs private and synced across AI apps.
            </p>
          </div>

          {hasGoogleConfig ? (
            <div style={{ minHeight: "44px", display: "flex", alignItems: "center" }}>
              <div
                key="google-signin-slot"
                ref={googleBtnRef}
                style={{ width: "280px", display: gsiReady ? "block" : "none" }}
              />
              {!gsiReady && (
                <div
                  style={{
                    width: "280px",
                    height: "40px",
                    borderRadius: "4px",
                    border: "1px solid var(--border)",
                    background: "var(--surface-muted)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px",
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                  }}
                >
                  <GoogleMark size={16} />
                  Loading Google Sign-In...
                </div>
              )}
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              Google Sign-In is enabled once{" "}
              <code>FIREBASE_WEB_API_KEY</code> and{" "}
              <code>GOOGLE_OAUTH_CLIENT_ID</code> are set from Identity Platform.
            </p>
          )}

          <div className="trust-pills">
            <span className="trust-pill">Private server-side AI</span>
            <span className="trust-pill">Revocable 30-day token</span>
            <span className="trust-pill">Zero API keys in browser</span>
          </div>

          {devMode && (
            <div className="stack" style={{ paddingTop: "12px", borderTop: "1px solid var(--border)" }}>
              <p className="muted" style={{ margin: 0 }}>
                <strong>Local Development Mode:</strong> Sign in as <code>local-dev-user</code>{" "}
                with seeded sample briefs (disabled automatically in production).
              </p>
              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleDevSignIn}
                  disabled={busy}
                >
                  {busy ? "Signing in..." : "Local Dev Sign-In"}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div key="signed-in-card" className="card stack" style={{ gap: "18px", padding: "24px" }}>
          <div className="row-between">
            <div>
              <h2 style={{ margin: "0 0 4px", fontSize: "1.18rem", fontWeight: 700 }}>
                2. Pair the Relay Chrome Extension
              </h2>
              <p className="muted" style={{ margin: 0 }}>
                Signed in as <strong>{user.email || user.name}</strong>.
              </p>
            </div>
            <span className="badge badge-final">
              <span className="badge-dot" aria-hidden="true" />
              Authenticated
            </span>
          </div>

          <div className="highlight-box">
            <div style={{ fontWeight: 700, fontSize: "0.96rem", color: "#1e1b4b" }}>
              Connect Your Chrome Extension
            </div>
            <ol className="numbered-list">
              <li>
                <span className="num-badge" aria-hidden="true">1</span>
                <span>
                  Keep this tab open (signed in as <strong>{user.email || user.name}</strong>).
                </span>
              </li>
              <li>
                <span className="num-badge" aria-hidden="true">2</span>
                <span>
                  Click the <strong>Relay</strong> icon in your Chrome toolbar.
                </span>
              </li>
              <li>
                <span className="num-badge" aria-hidden="true">3</span>
                <span>
                  Click <strong>Connect Browser</strong> — pairs automatically with no copy-pasting.
                </span>
              </li>
            </ol>
          </div>

          <div className="trust-pills">
            <span className="trust-pill">Private server-side AI</span>
            <span className="trust-pill">Revocable 30-day session</span>
            <span className="trust-pill">Zero API keys in browser</span>
          </div>

          <div className="row-between" style={{ paddingTop: "12px", borderTop: "1px solid var(--border)" }}>
            <span className="muted" style={{ fontSize: "0.84rem" }}>
              Lost a device or want to disconnect all extensions?
            </span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => setConfirmRevoke(true)}
              disabled={busy}
            >
              Revoke All Extension Tokens
            </button>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmRevoke}
        title="Revoke all extension tokens?"
        description="Every paired Chrome extension will be signed out immediately until you reconnect it with Connect Browser."
        confirmLabel="Revoke All Tokens"
        busy={busy}
        onConfirm={handleRevokeAll}
        onCancel={() => setConfirmRevoke(false)}
      />
    </div>
  );
}
