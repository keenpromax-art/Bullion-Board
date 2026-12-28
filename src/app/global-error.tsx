"use client";

import { useEffect } from "react";
import { sendSignal } from "@/lib/signals";

// Last resort: the root layout itself failed, so no stylesheet can be assumed.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => { sendSignal({ kind: "error", name: error.message, stack: error.stack }); }, [error]);
  return (
    <html lang="en">
      <body style={{ background: "#030304", color: "#f5f5f4", fontFamily: "Consolas, monospace", padding: 24 }}>
        <h1 style={{ color: "#ffa028", fontSize: 20 }}>BULLION BOARD STOPPED WORKING</h1>
        <p role="alert">YOUR SAVED WORK IS NOT AFFECTED. RELOAD TO CARRY ON.</p>
        <button onClick={() => window.location.reload()} style={{ background: "#ffa028", color: "#000", border: 0, borderRadius: 3, padding: "10px 16px", fontWeight: 700 }}>RELOAD</button>
      </body>
    </html>
  );
}
