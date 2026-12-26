/**
 * Where to finish a Supabase email link that opened a page other than the
 * callback, or null when the address is not one. Emails sent from the Supabase
 * dashboard always return to the Site URL root, with the session or the error
 * in the fragment, instead of `/auth/callback`.
 */
export function emailLinkCallback(href: string): string | null {
  const url = new URL(href);
  if (url.pathname === "/auth/callback") return null;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const session = fragment.has("access_token") && fragment.has("refresh_token") && ["invite", "recovery"].includes(fragment.get("type") || "");
  const failure = fragment.has("error_code") && fragment.has("error_description");
  return session || failure ? `/auth/callback?next=%2Faccount%2Fsetup${url.hash}` : null;
}
