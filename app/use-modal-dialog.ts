import { useEffect, type RefObject } from "react";

/** Keep a native `<dialog>` modal state in step with `open`. */
export function useModalDialog(dialog: RefObject<HTMLDialogElement | null>, open: boolean) {
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [dialog, open]);
}
