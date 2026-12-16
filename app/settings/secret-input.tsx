"use client";

import { InputHTMLAttributes, useRef, useState } from "react";
import styles from "./settings.module.css";

type SecretInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** Names the field in the button's label, e.g. "SubDL API key". */
  label: string;
  /** Loads the saved value when the field is empty. Returns null when nothing can be shown. */
  reveal?: () => Promise<string | null>;
};

/**
 * A password field with an eye button that shows its text as plain, selectable
 * text and hides it again. A loaded saved value is marked with
 * `data-revealed-saved` until it is edited, so saving does not resubmit it.
 */
export function SecretInput({ label, reveal, onInput, ...input }: SecretInputProps) {
  const field = useRef<HTMLInputElement>(null);
  const loaded = useRef<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  async function toggle() {
    const element = field.current; if (!element) return;
    if (shown) {
      // Hiding a loaded value that was not edited puts the saved-credential dots back.
      if (element.dataset.revealedSaved !== undefined) { element.value = ""; delete element.dataset.revealedSaved; loaded.current = null; }
      setShown(false); return;
    }
    if (reveal && !element.value) {
      setBusy(true);
      try {
        const value = await reveal();
        if (value && !element.value) { element.value = value; element.dataset.revealedSaved = ""; loaded.current = value; }
      } finally { setBusy(false); }
    }
    setShown(true);
  }
  return <>
    <input {...input} ref={field} type={shown ? "text" : "password"} onInput={(event) => { if (event.currentTarget.value !== loaded.current) delete event.currentTarget.dataset.revealedSaved; onInput?.(event); }} />
    <button type="button" className={styles.revealSecret} onClick={() => void toggle()} disabled={busy} aria-pressed={shown} aria-label={`${shown ? "Hide" : "Show"} ${label}`} title={shown ? "Hide" : "Show"}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />
        {shown ? <path d="M4 4l16 16" /> : null}
      </svg>
    </button>
  </>;
}
