/** Where to go after sign-in. In-app navigation requests carry vinext's `_rsc`
 * cache-busting parameter, which must not leak into a full page load. */
export function returnTo(request: { nextUrl: { pathname: string; search: string } }) {
  const search = new URLSearchParams(request.nextUrl.search);
  search.delete("_rsc");
  const query = search.toString();
  return `${request.nextUrl.pathname}${query ? `?${query}` : ""}`;
}
