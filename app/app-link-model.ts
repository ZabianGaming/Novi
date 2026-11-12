type ClickFacts = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean };

/** Whether a click should become in-app navigation instead of the browser default. */
export function handlesInApp(event: ClickFacts, anchor: { target: string; hasAttribute(name: string): boolean }, href: string, location: { origin: string; href: string }) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return false;
  try { return new URL(href, location.href).origin === location.origin; } catch { return false; }
}
