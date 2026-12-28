"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

// Each desk is its own download, fetched when it is opened. A download can fail
// where a bundled desk could not (a dropped signal, or a new version going live
// under an open tab), so a failure is retried once and then stays inside the
// desk's own box.

function DeskWait() {
  return <p className="muted" role="status">LOADING DESK…</p>;
}

function DeskLost() {
  return (
    <div role="alert">
      <p className="neg">THIS DESK DID NOT DOWNLOAD. CHECK THE CONNECTION, THEN RELOAD.</p>
      <button className="ghost" onClick={() => window.location.reload()}>RELOAD</button>
    </div>
  );
}

export function lazyDesk<P>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  return dynamic<P>(
    () =>
      load()
        .catch(() => new Promise((r) => setTimeout(r, 800)).then(load))
        .catch(() => DeskLost as ComponentType<P>),
    { loading: DeskWait }
  );
}
