"use client";
import { useEffect } from "react";
import { reportClientError } from "../client-errors";
import { TvRecoveryScreen } from "./recovery-screen";
export default function TvError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    reportClientError({ code: "web.page_crash", category: "web", severity: "error", message: error.message || "A TV page crashed while loading.",
      subject: typeof location === "undefined" ? null : location.pathname, detail: { name: error.name, digest: error.digest ?? null, tv: true } });
  }, [error]);
  return <TvRecoveryScreen />;
}
