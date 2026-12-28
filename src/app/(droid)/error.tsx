"use client";

import { useEffect } from "react";
import { sendSignal } from "@/lib/signals";

// Inside the phone shell, so the tab bar stays usable when one screen fails.
export default function DroidError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { sendSignal({ kind: "error", name: error.message, stack: error.stack }); }, [error]);
  return (
    <div className="dx-state" role="alert">
      <div className="dx-state-t">THIS SCREEN STOPPED WORKING</div>
      <div className="dx-state-d">YOUR SAVED WORK IS NOT AFFECTED.</div>
      <button className="dx-btn" onClick={reset}>TRY AGAIN</button>
    </div>
  );
}
