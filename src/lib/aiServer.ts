// Every server call to a model goes through askModels(): it checks the input,
// trims it to the model's context window, and moves to the next model when one is
// busy, gone or silent.

import { AI_GUARD, DEFAULT_MODEL, FALLBACK_MODELS, type ChatMessage, type FreeModel } from "./ai";
import { log } from "./log";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

const MODELS_URL = "https://openrouter.ai/api/v1/models";
const MAX_TRIES = 6;

function shortName(id: string): string {
  return id.replace(/:free$/, "").split("/").pop()!.replace(/-it$/, "").replace(/-preview$/, "").toUpperCase();
}

/** Free models OpenRouter serves today, biggest context first. The list is public and needs no key. */
export async function freeCatalogue(): Promise<FreeModel[]> {
  const r = await fetch(MODELS_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000), next: { revalidate: 21_600 } });
  if (!r.ok) throw new Error(`openrouter ${r.status}`);
  const j = await r.json();
  const models = ((Array.isArray(j?.data) ? j.data : []) as any[])
    // Two tests: ":free" is the documented marker, but the price is what decides a bill.
    .filter((m) => typeof m?.id === "string" && m.id.endsWith(":free") && String(m?.pricing?.prompt) === "0" && String(m?.pricing?.completion) === "0")
    .map((m) => ({ id: m.id as string, name: shortName(m.id), context: Number.isFinite(Number(m?.context_length)) ? Number(m.context_length) : null }))
    .sort((a, b) => (b.context ?? 0) - (a.context ?? 0) || a.id.localeCompare(b.id));
  if (!models.length) throw new Error("openrouter returned no free models");
  return models;
}

export const AI_DOWN = "AI IS UNAVAILABLE RIGHT NOW. EVERY DATA DESK STILL WORKS. TRY AGAIN IN A MINUTE.";
const CUT = "\n[… CUT TO FIT THE MODEL …]\n";
const UNKNOWN_CONTEXT = 32_768;

export class AiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Rough and on the high side: about 3.5 letters a token, one token per other sign. */
export function estimateTokens(s: string): number {
  const wide = (s.match(/[^\x00-\x7f]/g) ?? []).length;
  return Math.ceil((s.length - wide) / 3.5) + wide;
}

export function cleanMessages(raw: unknown): ChatMessage[] {
  const ok = (Array.isArray(raw) ? raw : [])
    .filter((m): m is ChatMessage => !!m && ["system", "user", "assistant"].includes(m.role) && typeof m.content === "string" && m.content.trim() !== "")
    .map(({ role, content }) => ({ role, content }));
  if (!ok.some((m) => m.role === "user")) throw new AiError(400, "NO QUESTION WAS SENT");
  return ok;
}

function clip(s: string, tokens: number): string {
  if (estimateTokens(s) <= tokens) return s;
  // Keep both ends: a prompt opens with its subject and closes with its task.
  let keep = Math.max(0, Math.floor(s.length * (tokens / estimateTokens(s))) - CUT.length);
  let out = s;
  do {
    out = s.slice(0, Math.ceil(keep * 0.7)) + CUT + s.slice(s.length - Math.floor(keep * 0.3));
    keep = Math.floor(keep * 0.9);
  } while (keep > 0 && estimateTokens(out) > tokens);
  return out;
}

/** Drop the oldest turns first, then shorten what is left. System text and the last turn stay. */
export function fitMessages(messages: ChatMessage[], context: number, reserve: number): ChatMessage[] {
  const budget = Math.max(512, context - reserve);
  const size = (ms: ChatMessage[]) => ms.reduce((a, m) => a + estimateTokens(m.content) + 6, 0);
  let out = [...messages];
  while (size(out) > budget) {
    const i = out.findIndex((m, k) => m.role !== "system" && k < out.length - 1);
    if (i < 0) break;
    out.splice(i, 1);
  }
  if (size(out) > budget) {
    const share = Math.floor(budget / out.length) - 6;
    const spare = out.reduce((a, m) => a + Math.max(0, share - estimateTokens(m.content)), 0);
    const long = out.filter((m) => estimateTokens(m.content) > share).length;
    out = out.map((m) => ({ ...m, content: clip(m.content, share + Math.floor(spare / Math.max(1, long))) }));
  }
  return out;
}

/**
 * Models to try, in order. The server's key pays for free models only, so a caller
 * cannot run up a bill on it. `live` is null when the catalogue could not be read.
 */
export function modelsFor(asked: string | undefined, ownKey: boolean, live: FreeModel[] | null): FreeModel[] {
  const want = (asked || process.env.OPENROUTER_MODEL || DEFAULT_MODEL).trim();
  const allowed = ownKey || want.endsWith(":free") || want === process.env.OPENROUTER_MODEL;
  const known = [...(live ?? []), ...FALLBACK_MODELS];
  const usable = (id: string) => !live || !id.endsWith(":free") || live.some((m) => m.id === id);
  const ids = [...(allowed ? [want] : []), ...FALLBACK_MODELS.map((m) => m.id), ...(live ?? []).map((m) => m.id)];
  return [...new Set(ids)].filter(usable).slice(0, MAX_TRIES).map((id) => known.find((m) => m.id === id) ?? { id, name: id, context: null });
}

export interface AskOptions {
  apiKey?: string;
  model?: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number;
  origin?: string | null;
  signal?: AbortSignal;
  /** Return null to reject an answer and try the next model. */
  accept?: (text: string) => string | null;
  /** Tests shorten these. */
  attemptMs?: number;
  totalMs?: number;
}

export interface Answer { model: string; tried: string[]; ownKey: boolean; text: string; stream?: ReadableStream<Uint8Array> }

/** Read until the first visible word, so a silent stream can still fall through. */
async function primeStream(body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array> | null> {
  const reader = body.getReader(), dec = new TextDecoder(), held: Uint8Array[] = [];
  let seen = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return null;
    held.push(value);
    seen += dec.decode(value, { stream: true });
    if (/"content":\s*"(?!")/.test(seen)) break;
    if (/"error":\s*\{/.test(seen)) { void reader.cancel(); return null; }
  }
  return new ReadableStream({
    async pull(c) {
      const next = held.shift();
      if (next) return c.enqueue(next);
      try {
        const { done, value } = await reader.read();
        if (done) c.close(); else c.enqueue(value);
      } catch (e) { c.error(e); }
    },
    cancel: (why) => reader.cancel(why),
  });
}

export async function askModels(o: AskOptions & { stream?: boolean }): Promise<Answer> {
  const own = (o.apiKey ?? "").trim();
  const key = own || process.env.OPENROUTER_API_KEY || "";
  if (!key) throw new AiError(401, "NO OPENROUTER KEY. ADD YOUR OWN IN SETTINGS, OR SET OPENROUTER_API_KEY ON THE SERVER.");
  const messages: ChatMessage[] = [{ role: "system", content: AI_GUARD }, ...cleanMessages(o.messages)];
  const tried: string[] = [], end = Date.now() + (o.totalMs ?? 110_000);
  let refusal = "";

  const live = await freeCatalogue().catch(() => null);
  for (const { id: model, context: window } of modelsFor(o.model, !!own, live)) {
    let context = window ?? UNKNOWN_CONTEXT;
    // Free reasoning models can spend the whole answer allowance on thinking and
    // return no words, so thinking is off unless a model insists on it.
    let quiet = model.endsWith(":free");
    for (let go = 0; go < 3; go++) {
      const left = end - Date.now();
      if (left < 3000 && tried.length) break;
      if (!tried.includes(model)) tried.push(model);
      const ctl = new AbortController();
      const stop = () => ctl.abort();
      const timer = setTimeout(stop, Math.min(o.attemptMs ?? 50_000, left));
      o.signal?.addEventListener("abort", stop);
      try {
        const r = await fetch(OPENROUTER_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "HTTP-Referer": o.origin ?? "https://localhost", "X-Title": "Bullion Board" },
          signal: ctl.signal,
          body: JSON.stringify({ model, messages: fitMessages(messages, context, o.maxTokens), temperature: o.temperature, max_tokens: o.maxTokens, ...(quiet ? { reasoning: { enabled: false } } : {}), ...(o.stream ? { stream: true } : {}) }),
        });
        if (!r.ok) {
          const why = (await r.text()).slice(0, 300);
          log("warn", "ai_model_failed", { model, status: r.status, why });
          if (r.status === 401) throw new AiError(401, `OPENROUTER REJECTED ${own ? "YOUR KEY. CHECK IT IN SETTINGS." : "THE SERVER KEY."}`);
          if (r.status === 402) refusal = "THIS KEY HAS NO CREDIT LEFT";
          if (r.status === 400 && quiet && /reasoning/i.test(why)) { quiet = false; continue; }
          // A model may count tokens differently: try again with half the text.
          if (r.status === 400 && /context|token|too long/i.test(why)) { context /= 2; continue; }
          break;
        }
        if (o.stream) {
          const stream = r.body && (await primeStream(r.body));
          if (stream) return { model, tried, ownKey: !!own, text: "", stream };
          log("warn", "ai_model_failed", { model, status: 200, why: "no words in the stream" });
          break;
        }
        const j = await r.json();
        const raw = String(j?.choices?.[0]?.message?.content ?? "").trim();
        const text = o.accept ? o.accept(raw) : raw || null;
        if (text) return { model: j?.model ?? model, tried, ownKey: !!own, text };
        log("warn", "ai_model_failed", { model, status: 200, why: "empty or unusable answer" });
        break;
      } catch (e) {
        if (e instanceof AiError || o.signal?.aborted) throw e;
        log("warn", "ai_model_failed", { model, status: 0, why: e instanceof Error ? e.message : "network" });
        break;
      } finally {
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", stop);
      }
    }
  }
  throw new AiError(503, refusal || AI_DOWN);
}
