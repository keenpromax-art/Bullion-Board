// The tagger loaded with NSE's own listing file. Server-side only.
import { buildTagger, type Tagger } from "./newsTags";
import { nseListings } from "./nserss";

let ready: { at: number; tag: Tagger } | null = null;

/** Null when NSE's list cannot be read: stories then go out untagged. */
export async function newsTagger(): Promise<Tagger | null> {
  if (ready && Date.now() - ready.at < 24 * 3600_000) return ready.tag;
  try {
    const list = await nseListings();
    return (ready = { at: Date.now(), tag: buildTagger(list) }).tag;
  } catch {
    return ready?.tag ?? null;
  }
}
