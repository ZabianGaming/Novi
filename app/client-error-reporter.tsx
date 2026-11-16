"use client";
import { useEffect } from "react";
import { installClientErrorReporting } from "./client-errors";

/** Records crashes and unhandled errors for Settings > Diagnostics, and sends reports left by a previous crash. */
export function ClientErrorReporter() {
  useEffect(() => installClientErrorReporting(window), []);
  return null;
}
