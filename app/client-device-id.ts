const STORAGE_KEY = "novi-device-installation-id";
let sessionDeviceId: string | undefined;

/** Device identity needs secure randomness, not the newer randomUUID API. */
export function clientDeviceId() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && /^device_[a-f0-9]{32}$/.test(saved)) return saved;
  } catch { /* Some TV/private browsers disallow persistent storage. */ }

  if (!sessionDeviceId) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    sessionDeviceId = `device_${Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")}`;
  }
  try { localStorage.setItem(STORAGE_KEY, sessionDeviceId); }
  catch { /* Keep a stable identity for this page when persistence is blocked. */ }
  return sessionDeviceId;
}
