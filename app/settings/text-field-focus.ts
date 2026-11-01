import type { MouseEvent } from "react";

/** Keep accessible labels without opening the keyboard from surrounding copy. */
export function preventIndirectTextFieldFocus(event: MouseEvent<HTMLElement>) {
  const target = event.target;
  if (!(target instanceof Element) || target.closest("input,textarea,select,button,a")) return;
  const control = target.closest("label")?.control;
  if (control instanceof HTMLTextAreaElement || control instanceof HTMLInputElement &&
    !["checkbox", "radio", "range", "file", "color", "button", "reset", "submit", "image", "hidden"].includes(control.type)) {
    event.preventDefault();
  }
}
