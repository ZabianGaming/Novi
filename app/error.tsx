"use client";
import { useEffect } from "react";
import { reportClientError } from "./client-errors";

/** A page that crashed while rendering: recorded for Settings > Diagnostics, with a way back. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportClientError({ code: "web.page_crash", category: "web", severity: "error", message: error.message || "A page crashed while loading.",
      subject: typeof location === "undefined" ? null : location.pathname, detail: { name: error.name, digest: error.digest ?? null } });
  }, [error]);
  return (
    <main style={{ minHeight: "60vh", display: "grid", placeItems: "center", padding: "32px 16px", textAlign: "center" }}>
      <div style={{ maxWidth: 420 }}>
        <h1 style={{ fontSize: "1.5rem", marginBottom: 8 }}>This page couldn’t load</h1>
        <p style={{ opacity: 0.8, marginBottom: 20 }}>Novi recorded the problem. Try again, or go back to Home.</p>
        <div style={{ display: "flex", gap: 12, justifyContent: "center" }}>
          <button type="button" onClick={reset} style={{ padding: "10px 18px", borderRadius: 999, border: "1px solid currentColor", background: "transparent", color: "inherit", cursor: "pointer" }}>Try again</button>
          <a href="/" style={{ padding: "10px 18px", borderRadius: 999, border: "1px solid currentColor", color: "inherit", textDecoration: "none" }}>Home</a>
        </div>
      </div>
    </main>
  );
}
