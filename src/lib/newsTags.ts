// Tags news headlines to NSE tickers by company name. Pure.
//
// A wrong tag is worse than no tag, so a name must appear whole and
// capitalised, the longest name wins ("State Bank of India" is never also
// "Bank of India"), and one-word names that are also ordinary English are
// matched only when written beside a share-market word.

export interface TagListing { symbol: string; name: string }

/** Names headlines use that differ from the registered one. */
const ALIASES: Record<string, string[]> = {
  RELIANCE: ["RIL", "Reliance Industries", "Reliance"], TCS: ["TCS", "Tata Consultancy"], HINDUNILVR: ["HUL"], LT: ["L&T", "Larsen & Toubro", "Larsen and Toubro"],
  "M&M": ["M&M", "Mahindra & Mahindra"], SBIN: ["SBI"], HDFCBANK: ["HDFC Bank"], ICICIBANK: ["ICICI Bank"], KOTAKBANK: ["Kotak Bank", "Kotak Mahindra Bank"],
  SUNPHARMA: ["Sun Pharma"], DRREDDY: ["Dr Reddy's", "Dr Reddy"], HCLTECH: ["HCL Tech", "HCLTech"], ETERNAL: ["Zomato"], PAYTM: ["Paytm"], INDIGO: ["IndiGo"],
  NYKAA: ["Nykaa"], POLICYBZR: ["Policybazaar", "PB Fintech"], LICI: ["LIC"], HAL: ["HAL"], BEL: ["BEL"], IOC: ["Indian Oil", "IOC"], ONGC: ["ONGC"], BPCL: ["BPCL", "Bharat Petroleum"],
  HINDPETRO: ["HPCL", "Hindustan Petroleum"], TATASTEEL: ["Tata Steel"], JSWSTEEL: ["JSW Steel"], MARUTI: ["Maruti Suzuki", "Maruti"], BHARTIARTL: ["Bharti Airtel", "Airtel"],
  IDEA: ["Vodafone Idea"], ADANIENT: ["Adani Enterprises"], ADANIPORTS: ["Adani Ports"], JIOFIN: ["Jio Financial"], PNB: ["PNB"], IRCTC: ["IRCTC"], IRFC: ["IRFC"], RVNL: ["RVNL"],
  VAML: ["Vedanta Aluminium"], ABB: ["ABB"], BHEL: ["BHEL"], TMPV: ["Tata Motors PV", "Tata Motors Passenger"], TMCV: ["Tata Motors CV", "Tata Motors"], NESTLEIND: ["Nestle"],
  GAIL: ["GAIL"], NTPC: ["NTPC"], POWERGRID: ["Power Grid"], COALINDIA: ["Coal India"], SUZLON: ["Suzlon"], MOTHERSON: ["Motherson"], LTIM: ["LTIMindtree"], MCX: ["MCX shares", "MCX stock"],
  BSE: ["BSE shares", "BSE stock", "BSE share"], CDSL: ["CDSL"], CIPLA: ["Cipla"], ULTRACEMCO: ["UltraTech"], BAJAJFINSV: ["Bajaj Finserv"], WAAREEENER: ["Waaree Energies"], APOLLOHOSP: ["Apollo Hospitals"],
};
/** Registered one-word names that a headline can use as ordinary words. */
const COMMON = new Set("AMAL ANMOL ANTARCTICA ARCHIES ARVIND ASHIMA ATUL BLACKBUCK CUPID ENGINEERS ETHOS GLOSTER GOODLUCK INSECTICIDES KAYA KHAITAN LEAP LINC MARSONS MAZDA MIDWEST NILE RAYMOND REDTAPE SAFARI SIGNPOST SINGER SKIPPER SONAM SUPERHOUSE SURAJ SYMPHONY TAKE TRIDENT VIPUL WHEELS YOGI ACE ALPHA APEX ARROW ART ASTRAL ATLAS ATOM AURUM BLISS BRAND CAPITAL CENTURY CLASSIC COMFORT CORE CREATIVE CREDIT CROWN DELTA DIGITAL DYNAMIC EIH ELITE EMPIRE ENERGY ETERNAL EVEREADY EXCEL FOCUS FUSION FUTURE GLOBAL GLOBE GOLD HERITAGE HORIZON IDEAL IMPACT INDIGO INFINITY INSPIRE JOCIL LIBERTY LOTUS MAX MARKET MARKETS METRO MODERN MONARCH NATIONAL NEXT NOVA OPTIMUS ORIENT ORIENTAL PARAS PARTNER PEARL PHOENIX PIONEER PLATINUM PRAKASH PREMIER PRIME PROGRESS PULSE RAINBOW RATNA REGENCY RELIABLE REPRO RITES ROYAL SAGAR SIGMA SIGNATURE SILVER SMART SOLAR STAR SUMMIT SUN SUPREME SURYA SWAN TARGET TIGER TITAN TOTAL TRENT TRIUMPH UNICORN UNIQUE UNITED UNIVERSAL VENUS VICTORIA VISION WELCOME WINDSOR WONDER ZENITH".split(" "));
/** Bodies and groups whose names contain a listed company's. Matched first, tagged never. */
const NOT_LISTED = ["Reserve Bank of India", "Adani Group", "Tata Group", "Reliance Retail", "Reliance Jio", "Reliance Foundation", "Vedanta Resources", "Wipro Consumer", "Nestle SA", "Bank of India Mutual Fund"];
const SUFFIX = /[\s,.]+(limited|ltd|\(india\)|india|company|co|corporation|corp|the|and company|& company)\.?$/i;
const TAIL = /\s+(industries|enterprises|services|laboratories|solutions|holdings|pharmaceuticals?|technologies)$/i;
const MARKET_WORD = /^(shares?|stock|q[1-4]|results|dividend|bonus|buyback)$/i;
const words = (s: string) => s.replace(/[’']s\b/g, "").match(/[A-Za-z0-9&]+(?:[.-][A-Za-z0-9&]+)*/g) ?? [];

export type Tagger = (text: string) => string[];

export function buildTagger(listings: TagListing[]): Tagger {
  // First word → candidate phrases, longest first.
  const index = new Map<string, Array<{ w: string[]; symbol: string; weak: boolean }>>();
  const taken = new Map<string, string>();
  const add = (phrase: string, symbol: string, weak = false) => {
    const w = words(phrase).map((x) => x.toLowerCase());
    const key = w.join(" ");
    if (!w.length || key.length < 3) return;
    const had = taken.get(key);
    if (had) return; // first claim wins: aliases, then full names, then short forms
    taken.set(key, symbol);
    index.set(w[0], [...(index.get(w[0]) ?? []), { w, symbol, weak }]);
  };
  for (const n of NOT_LISTED) if (!listings.some((l) => l.name.toLowerCase().startsWith(n.toLowerCase()))) add(n, "");
  const known = new Set(listings.map((l) => l.symbol));
  for (const [s, names] of Object.entries(ALIASES)) if (known.has(s)) for (const n of names) add(n, s);
  const cores = listings.map((l) => {
    let core = l.name.trim();
    for (let i = 0; i < 4 && SUFFIX.test(core); i++) core = core.replace(SUFFIX, "");
    return { s: l.symbol, core, full: l.name.replace(/[\s,.]+(limited|ltd)\.?$/i, "") };
  });
  for (const c of cores) if (words(c.full).length > 1) add(c.full, c.s);
  for (const c of cores) {
    const n = words(c.core).length;
    // A name cut down to words like "Bank of" or one short word is not a name.
    if (n >= 2 && !/\b(of|and|&)$/i.test(c.core)) add(c.core, c.s);
    else if (n === 1 && c.core.length >= 4) add(c.core, c.s, COMMON.has(c.core.toUpperCase()));
  }
  for (const c of cores) {
    const short = c.core.replace(TAIL, "");
    if (short !== c.core && words(short).length >= 2) add(short, c.s);
  }
  for (const list of index.values()) list.sort((a, b) => b.w.length - a.w.length);

  return (text) => {
    const raw = words(text), low = raw.map((x) => x.toLowerCase()), out: string[] = [];
    for (let i = 0; i < raw.length; i++) {
      if (!/^[A-Z0-9]/.test(raw[i])) continue;
      const hit = index.get(low[i])?.find((c) => c.w.every((x, k) => low[i + k] === x)
        && (c.w.length > 1 || !/^[A-Z&]{2,5}$/.test(c.w[0].toUpperCase()) || raw[i] !== low[i])
        && (!c.weak || MARKET_WORD.test(raw[i + 1] ?? "")));
      if (!hit) continue;
      const s = `${hit.symbol}.NS`;
      if (hit.symbol && !out.includes(s)) out.push(s);
      i += hit.w.length - 1;
    }
    return out;
  };
}
