"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { AuthUser } from "@/lib/auth";
import { GoogleMark } from "./GoogleMark";

export function Header({ user }: { user: AuthUser | null }) {
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/session", { method: "DELETE" });
      window.location.assign("/connect");
    } finally {
      setSigningOut(false);
    }
  }

  const userLabel = user?.email || user?.name || "";
  const avatarLetter = userLabel ? userLabel.charAt(0).toUpperCase() : "R";

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="row" style={{ gap: "20px" }}>
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M5 9h14l-4-4" />
                <path d="M19 15H5l4 4" />
              </svg>
            </span>
            <span>Relay</span>
          </Link>
          <nav className="nav" aria-label="Main navigation">
            <Link
              href="/"
              className={`nav-link ${pathname === "/" || pathname.startsWith("/briefs") ? "active" : ""}`}
            >
              Dashboard
            </Link>
            <Link
              href="/new"
              className={`nav-link ${pathname === "/new" ? "active" : ""}`}
            >
              Paste Transcript
            </Link>
            <Link
              href="/connect"
              className={`nav-link ${pathname === "/connect" ? "active" : ""}`}
            >
              Connect Extension
            </Link>
          </nav>
        </div>

        <div className="user-bar">
          {user ? (
            <>
              <span className="user-chip" title={userLabel}>
                <span className="user-avatar" aria-hidden="true">
                  {avatarLetter}
                </span>
                <span className="user-email">{userLabel}</span>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleSignOut}
                disabled={signingOut}
              >
                {signingOut ? "Signing out..." : "Sign Out"}
              </button>
            </>
          ) : (
            <Link href="/connect" className="btn btn-primary btn-sm">
              <GoogleMark size={12} onDark />
              Sign In
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
