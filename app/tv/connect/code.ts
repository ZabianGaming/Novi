const key = "novi.tv.pairing-code.v1";
export function normalizePairingCode(value: string) {
  const raw = value.toUpperCase().replace(/[- ]/g, "");
  return /^[A-HJ-NP-Z2-9]{8}$/.test(raw) ? raw.slice(0, 4) + "-" + raw.slice(4) : "";
}
/** Fragments survive a login round trip without putting the code in HTTP URLs. */
export function pairingLoginHref(code: string) {
  const normalized = normalizePairingCode(code);
  return "/login?returnTo=%2Ftv%2Fconnect" + (normalized ? "#tv-code=" + normalized : "");
}
export function pairingLoginReturnTo(view: { location: { hash: string } }, returnTo: string) {
  if (returnTo !== "/tv/connect") return returnTo;
  const code = normalizePairingCode(new URLSearchParams(view.location.hash.slice(1)).get("tv-code") || "");
  return code ? "/tv/connect#code=" + code : returnTo;
}
interface CodeView {
  location: { hash: string; pathname: string; search: string };
  history: { replaceState(data: unknown, unused: string, url: string): void };
  sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}
export function rememberPairingCode(view: Pick<CodeView, "sessionStorage">, code: string) {
  try {
    const storage = view.sessionStorage;
    if (code) storage.setItem(key, JSON.stringify({ code, expiresAt: Date.now() + 300000 }));
    else storage.removeItem(key);
    return true;
  } catch { return false; /* Manual code entry still works when session storage is blocked. */ }
}
export function capturePairingCode(view: CodeView) {
  const fragment = view.location.hash;
  const scanned = normalizePairingCode(new URLSearchParams(fragment.slice(1)).get("code") || "");
  if (fragment) { try { view.history.replaceState(null, "", view.location.pathname + view.location.search); } catch { /* Fragments are never sent over HTTP. */ } }
  if (scanned) { rememberPairingCode(view, scanned); return scanned; }
  try {
    const saved = JSON.parse(view.sessionStorage.getItem(key) || "null");
    if (saved && saved.expiresAt > Date.now() && saved.expiresAt <= Date.now() + 300000) return normalizePairingCode(saved.code || "");
    view.sessionStorage.removeItem(key);
  } catch { /* Fall back to entering the backup code. */ }
  return "";
}
