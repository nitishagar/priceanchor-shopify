import { dashboard } from "@wix/dashboard";
import { useCallback } from "react";

export type ToastKind = "success" | "error";

// Dashboard toasts through the Wix SDK, degrading to the console when the
// SDK channel is unavailable (so a toast can never break a page).
export function useDashboardToast(): {
  notify: (message: string, kind?: ToastKind) => void;
} {
  const notify = useCallback((message: string, kind: ToastKind = "success") => {
    try {
      dashboard.showToast({ message, type: kind });
    } catch {
      console.warn(`toast (${kind}): ${message}`);
    }
  }, []);
  return { notify };
}
