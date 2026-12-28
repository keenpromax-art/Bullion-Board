// Separate people on one device. No server and no account: each profile's data
// sits in this browser under its own key prefix. A PIN hides a profile from the
// next person to pick up the device. It does not encrypt anything.
//
// The first profile has the id "" and uses the plain iss.* / bb.* keys, so
// everything saved before profiles existed belongs to it without being moved.
// The rest are stored as bbu:<id>:<key>.
//
// All app code reads and writes through `userStorage`. ESLint refuses
// localStorage anywhere else, because one direct call would mix two people.

export interface Profile {
  id: string;
  name: string;
  pin?: { salt: string; hash: string };
  /** Wrong PINs in a row, and when the next try is allowed (ms epoch). */
  fails?: number;
  waitUntil?: number;
}

export interface Registry {
  active: string;
  /** Someone pressed LOCK: every tab asks who is there. */
  locked?: boolean;
  list: Profile[];
}

export const REG_KEY = "bbprofile.v1"; // also read by the boot script in app/layout.tsx
const OPEN_KEY = "bbprofile.open"; // sessionStorage: the profile this tab has open
export const MAX_PROFILES = 6;
export const NAME_MAX = 18;
const TRIES = 5;
const WAIT_MS = 30_000;

export const APP_KEY = /^(iss|bb)[.:-]/;
const nsOf = (id: string) => (id ? `bbu:${id}:` : "");

/** Every key in this browser, all profiles. A copy, so callers may delete as they go. */
const rawKeys = (): string[] => Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i)!);

// ---------- the list of profiles ----------

export function readRegistry(): Registry {
  const fresh: Registry = { active: "", list: [{ id: "", name: "Me" }] };
  if (typeof window === "undefined") return fresh;
  try {
    const r = JSON.parse(window.localStorage.getItem(REG_KEY) ?? "null") as Registry | null;
    const list = Array.isArray(r?.list) ? r.list.filter((p) => p && typeof p.id === "string" && typeof p.name === "string") : [];
    if (!r || !list.length) return fresh;
    return { active: list.some((p) => p.id === r.active) ? r.active : list[0].id, locked: !!r.locked, list };
  } catch {
    return fresh;
  }
}

function saveRegistry(r: Registry): void {
  window.localStorage.setItem(REG_KEY, JSON.stringify(r));
}

const patch = (id: string, p: Partial<Profile>) => {
  const r = readRegistry();
  saveRegistry({ ...r, list: r.list.map((x) => (x.id === id ? { ...x, ...p } : x)) });
};

// ---------- the profile this page belongs to ----------

// Read once and kept until the page reloads. If another tab switches profile,
// late writes from this page still land with the person who made them.
let mine: string | null = null;
export function profileId(): string {
  if (typeof window === "undefined") return "";
  return (mine ??= readRegistry().active);
}

export const currentProfile = (): Profile => {
  const r = readRegistry();
  return r.list.find((p) => p.id === profileId()) ?? r.list[0];
};

/** Name a key, or a stored book, so that it belongs to this profile. */
export const ownKey = (key: string): string => nsOf(profileId()) + key;

/** The app's own name for a stored key, or null if it is another profile's. */
export function appKey(raw: string | null): string | null {
  if (raw === null) return null;
  const ns = nsOf(profileId());
  const k = raw.startsWith(ns) ? raw.slice(ns.length) : "";
  return APP_KEY.test(k) ? k : null;
}

let deleted = false; // this page's profile is gone: a late timer must not write it back

export const userStorage = {
  getItem: (key: string): string | null => window.localStorage.getItem(ownKey(key)),
  setItem(key: string, value: string): void {
    if (!deleted) window.localStorage.setItem(ownKey(key), value);
  },
  removeItem: (key: string): void => window.localStorage.removeItem(ownKey(key)),
  /** This profile's keys, by the names the app uses. */
  keys: (): string[] => rawKeys().map(appKey).filter((k): k is string => k !== null),
};

// ---------- opening and locking ----------

const openHere = (): string | null => {
  try { return sessionStorage.getItem(OPEN_KEY); } catch { return null; }
};
export const markOpen = (id: string): void => {
  try { sessionStorage.setItem(OPEN_KEY, id); } catch { /* asked again on the next page */ }
};

/** One profile with no PIN never sees the question, so nothing changes for it. */
export function mustAsk(r: Registry = readRegistry()): boolean {
  if (r.list.length < 2 && !r.list[0].pin) return false;
  return !!r.locked || openHere() !== r.active;
}

/** Make a profile the active one. True when the page must reload to show it. */
export function openProfile(id: string): boolean {
  saveRegistry({ ...readRegistry(), active: id, locked: false });
  markOpen(id);
  return id !== profileId();
}

export function lockProfiles(): void {
  saveRegistry({ ...readRegistry(), locked: true });
  try { sessionStorage.removeItem(OPEN_KEY); } catch { /* the lock flag is enough */ }
}

// ---------- names ----------

/** Why a name cannot be used, or "" when it can. */
export function nameProblem(name: string, self?: string): string {
  const n = name.trim();
  if (!n) return "TYPE A NAME";
  if (n.length > NAME_MAX) return `USE ${NAME_MAX} LETTERS OR FEWER`;
  if (readRegistry().list.some((p) => p.id !== self && p.name.toLowerCase() === n.toLowerCase())) return "THAT NAME IS TAKEN";
  return "";
}

export const renameProfile = (id: string, name: string): void => patch(id, { name: name.trim() });

/** Add an empty profile and return its id. It is not opened yet. */
export function addProfile(name: string): string {
  const r = readRegistry();
  if (r.list.length >= MAX_PROFILES) throw new Error(`${MAX_PROFILES} PROFILES IS THE LIMIT`);
  const why = nameProblem(name);
  if (why) throw new Error(why);
  const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  saveRegistry({ ...r, list: [...r.list, { id, name: name.trim() }] });
  return id;
}

// ---------- PIN ----------

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function hashPin(pin: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 200_000 }, key, 256));
}

/** Browsers only offer the hashing on https and localhost. */
export const pinSupported = (): boolean => typeof crypto !== "undefined" && !!crypto.subtle;
export const pinOk = (pin: string): boolean => /^\d{4,8}$/.test(pin);

/** Set a PIN, or remove it with null. */
export async function setPin(id: string, pin: string | null): Promise<void> {
  if (pin === null) return patch(id, { pin: undefined, fails: 0, waitUntil: 0 });
  if (!pinOk(pin)) throw new Error("USE 4 TO 8 DIGITS");
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  patch(id, { pin: { salt, hash: await hashPin(pin, salt) }, fails: 0, waitUntil: 0 });
}

/** "" when the PIN is right, else what to tell the person. */
export async function tryPin(id: string, pin: string): Promise<string> {
  const find = () => readRegistry().list.find((x) => x.id === id);
  const p = find();
  if (!p?.pin) return "";
  const left = (p.waitUntil ?? 0) - Date.now();
  if (left > 0) return `TOO MANY TRIES. WAIT ${Math.ceil(left / 1000)} SECONDS`;
  if ((await hashPin(pin, p.pin.salt)) === p.pin.hash) {
    patch(id, { fails: 0, waitUntil: 0 });
    return "";
  }
  const fails = (find()?.fails ?? 0) + 1;
  if (fails < TRIES) { patch(id, { fails }); return "WRONG PIN"; }
  patch(id, { fails: 0, waitUntil: Date.now() + WAIT_MS });
  return `TOO MANY TRIES. WAIT ${WAIT_MS / 1000} SECONDS`;
}

// ---------- delete ----------

/** Uploaded PDFs live in IndexedDB, named with ownKey(). */
async function deleteBooks(ns: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await new Promise<void>((done) => {
    const q = indexedDB.open("bb-books", 1);
    q.onupgradeneeded = () => q.result.createObjectStore("files");
    q.onerror = () => done();
    q.onsuccess = () => {
      const tx = q.result.transaction("files", "readwrite"), files = tx.objectStore("files");
      const all = files.getAllKeys();
      all.onsuccess = () => {
        for (const k of all.result) if (typeof k === "string" && (ns ? k.startsWith(ns) : !k.startsWith("bbu:"))) files.delete(k);
      };
      tx.oncomplete = tx.onerror = () => { q.result.close(); done(); };
    };
  });
}

/** Remove one profile and all it saved. Afterwards the next person is asked for. */
export async function deleteProfile(id: string): Promise<void> {
  if (id === profileId()) deleted = true;
  const ns = nsOf(id);
  for (const k of rawKeys()) if (ns ? k.startsWith(ns) : APP_KEY.test(k)) window.localStorage.removeItem(k);
  await deleteBooks(ns);
  // The copy of its alerts that public/sw.js checks. The next open profile writes its own.
  if (typeof caches !== "undefined") await caches.delete("bb-alerts").catch(() => false);
  const r = readRegistry(), list = r.list.filter((p) => p.id !== id);
  if (!list.length) window.localStorage.removeItem(REG_KEY);
  else saveRegistry({ active: r.active === id ? list[0].id : r.active, locked: r.active === id || r.locked, list });
}
