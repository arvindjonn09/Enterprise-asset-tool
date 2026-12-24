"use client";

import { useId, useRef, useState } from "react";
import { AccessibleDialog } from "@/components/shared/accessible-dialog";

export function useAdminConfirmation() {
  const titleId = useId();
  const descriptionId = useId();
  const resolve = useRef<((confirmed: boolean) => void) | null>(null);
  const [prompt, setPrompt] = useState<{ action: string; message: string } | null>(null);

  function confirmAction(action: string, message: string) {
    if (resolve.current) return Promise.resolve(false);
    return new Promise<boolean>(done => {
      resolve.current = done;
      setPrompt({ action, message });
    });
  }

  function settle(confirmed: boolean) {
    resolve.current?.(confirmed);
    resolve.current = null;
    setPrompt(null);
  }

  const confirmation = prompt && <AccessibleDialog labelledBy={titleId} close={() => settle(false)}
    className="admin-confirmation" backdropClassName="admin-confirmation-backdrop">
    <h2 id={titleId}>{prompt.action}?</h2>
    <p id={descriptionId}>{prompt.message}</p>
    <div className="admin-form-actions">
      <button type="button" aria-describedby={descriptionId} onClick={() => settle(false)}>Cancel</button>
      <button type="button" className="primary" aria-describedby={descriptionId} onClick={() => settle(true)}>{prompt.action}</button>
    </div>
  </AccessibleDialog>;

  return { confirmAction, confirmation };
}
