"use client";

import { useEffect } from "react";
import InfoPage from "@/components/InfoPage";
import { sendSignal } from "@/lib/signals";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { sendSignal({ kind: "error", name: error.message, stack: error.stack }); }, [error]);
  return (
    <InfoPage title="This screen stopped working">
      <p role="alert">SOMETHING BROKE WHILE DRAWING THIS PAGE. YOUR SAVED WORK IS NOT AFFECTED.</p>
      {error.digest ? <p className="faint">REFERENCE {error.digest}</p> : null}
      <button className="btn" onClick={reset}>TRY AGAIN</button>
    </InfoPage>
  );
}
