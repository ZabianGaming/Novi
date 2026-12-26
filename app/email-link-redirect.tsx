"use client";
import { useEffect } from "react";
import { emailLinkCallback } from "@/modules/accounts/email-link";

/** Finishes invitation and password links that Supabase returns to the site root. */
export function EmailLinkRedirect() {
  useEffect(() => {
    const callback = emailLinkCallback(window.location.href);
    if (callback) window.location.replace(callback);
  }, []);
  return null;
}
