/* Bullion Droid service worker (hand-rolled — no next-pwa).
   Rules, in order of data honesty:
   - /api/*  → NETWORK ONLY. A cached tape would show stale prices as if live.
   - HTML navigations → network-first. Offline, or with no answer in 3 seconds,
     the saved copy of that path opens instead; offline only, /home is the last
     resort. The HTML holds no prices, so a saved page is never a stale tape.
   - /_next/static and icons → cache-first (immutable by content hash).
   Dev is never cached (registration only happens in production). */

const PAGES = "bullion-droid-pages-v6";
const FILES = "bullion-droid-files-v6";
const SHELL = "/home";
const ALERTS = "bb-alerts"; // written by src/lib/alertRunner.ts
const KEEP = [PAGES, FILES, ALERTS];
const MAX_PAGES = 40;
const MAX_FILES = 300; // several builds' worth, so old ones do not pile up on the phone
const SLOW_MS = 3000;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(PAGES).then((cache) => cache.addAll([SHELL, "/manifest.webmanifest"]).catch(() => undefined))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)))),
      // The page request starts while this worker is still waking up.
      self.registration.navigationPreload ? self.registration.navigationPreload.enable().catch(() => undefined) : undefined,
    ]).then(() => self.clients.claim())
  );
});

/** Save a copy, then drop the oldest entries past the limit. */
async function save(name, req, res, max) {
  try {
    const cache = await caches.open(name);
    await cache.put(req, res);
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
  } catch {
    /* storage full or blocked: the page still opens from the network */
  }
}

async function openPage(event) {
  const req = event.request;
  const network = (async () => {
    const res = (await event.preloadResponse) || (await fetch(req));
    if (res.ok) event.waitUntil(save(PAGES, req, res.clone(), MAX_PAGES));
    return res;
  })();
  event.waitUntil(network.catch(() => undefined));
  const slow = new Promise((done) => setTimeout(done, SLOW_MS));
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
    return (await caches.match(req)) || (await network);
  } catch {
    return (await caches.match(req)) || (await caches.match(SHELL)) || Response.error();
  }
}

async function openFile(event) {
  const req = event.request;
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) event.waitUntil(save(FILES, req, res.clone(), MAX_FILES));
  return res;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Live tape: never answer a data request from cache.
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") return event.respondWith(openPage(event));

  // Hashed build assets + icons: cache first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) event.respondWith(openFile(event));
});

// Daily opening-score ping: Android Chrome wakes the SW when the user has
// periodic sync armed, so the 09:00 IST score lands without a push worker.
self.addEventListener("periodicsync", (event) => {
  if (event.tag !== "openping-daily") return;
  event.waitUntil(
    fetch("/api/opening", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("opening failed"))))
      .then((j) => {
        const op = j && j.predict;
        if (!op) throw new Error("opening shape");
        const call = { GREEN: "GAP UP", RED: "GAP DOWN", FLAT: "STAND ASIDE", NO_DATA: "NO CALL" }[op.verdict] || op.verdict || "—";
        const edge = typeof op.edge === "number" && isFinite(op.edge) ? (op.edge >= 0 ? "+" : "") + op.edge.toFixed(2) : "—";
        const gap = typeof op.expectedGapPct === "number" && isFinite(op.expectedGapPct) ? (op.expectedGapPct >= 0 ? "+" : "") + op.expectedGapPct.toFixed(2) + "%" : "—";
        const conf = typeof op.confidence === "number" && isFinite(op.confidence) ? Math.round(op.confidence * 100) + "%" : "—";
        return self.registration.showNotification("OPENING CALL: " + call, {
          body: "SCORE " + edge + " · EXP GAP " + gap + " · CONF " + conf + " · MODULE 109",
          tag: "openping-daily",
          renotify: true,
        });
      })
      .catch(() => undefined)
  );
});

// Price and day-move alerts while the app is closed. Chrome on Android wakes
// this for an installed app, at times it picks, often once or twice a day.
self.addEventListener("periodicsync", (event) => {
  if (event.tag !== "alerts-check") return;
  event.waitUntil(checkAlerts().catch(() => undefined));
});

async function checkAlerts() {
  const cache = await caches.open(ALERTS);
  const stored = await cache.match("/__alerts/list");
  if (!stored) return;
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const list = (await stored.json()).filter((a) => !a.expires || a.expires >= today);
  const old = await cache.match("/__alerts/hits");
  const hits = old ? await old.json() : [];
  for (const symbol of [...new Set(list.map((a) => a.symbol))]) {
    const r = await fetch("/api/quote?symbol=" + encodeURIComponent(symbol), { cache: "no-store" }).catch(() => null);
    const q = r && r.ok ? await r.json() : null;
    const px = q && q.regularMarketPrice, pct = q && q.regularMarketChangePercent;
    if (!(px > 0) || q.resolvedFrom) continue; // never another ticker's price
    for (const a of list.filter((x) => x.symbol === symbol && !hits.some((h) => h.id === x.id && h.who === x.who))) {
      const on = a.kind === "above" ? px >= a.value : a.kind === "below" ? px <= a.value
        : typeof pct !== "number" ? false : a.kind === "pct_up" ? pct >= a.value : pct <= -a.value;
      if (!on) continue;
      const detail = "LAST " + px.toLocaleString("en-IN") + (typeof pct === "number" ? " · " + (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%" : "");
      hits.push({ id: a.id, who: a.who, detail, ts: Date.now() });
      await self.registration.showNotification(a.title, { body: detail, tag: "bb-alert-" + a.id });
    }
  }
  await cache.put("/__alerts/hits", new Response(JSON.stringify(hits)));
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) return c.focus();
      }
      return clients.openWindow("/home");
    })
  );
});
