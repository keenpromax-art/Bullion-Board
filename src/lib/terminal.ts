// Terminal function codes + command parser.
// Every module gets a short FNC mnemonic (like GP, FA, DCF). The command bar
// accepts `TICKER FNC`, `FNC`, `TICKER`, e.g. `RELIANCE GP <GO>`.

import { MODULE_MAP, MERGED_IDS } from "./modules";
import { normalizeTicker } from "./utils";

export const FUNC_CODES: Record<string, string> = {
  "1": "TI", "2": "CH", "3": "MC", "4": "CMP", "5": "PTS", "6": "MJ",
  "7": "XGB", "8": "OF", "9": "FC", "10": "AM", "11": "FA", "12": "FS",
  "13": "SC", "14": "DUP", "15": "FOR", "16": "SA", "17": "PROF",
  "18": "DCF", "19": "LBO", "20": "HI", "21": "GI", "22": "RSK",
  "23": "RR", "24": "GV", "25": "RG", "26": "VT", "27": "PR",
  "28": "FMF", "29": "FR", "30": "MRV", "31": "MCA", "32": "OV",
  "33": "GRK", "34": "SNS", "35": "SCA", "36": "AGRK", "37": "NH",
  "38": "ECO", "39": "HDS", "40": "DVD", "41": "BD", "42": "XL",
  "43": "DOCS", "44": "FSHT", "45": "NBFC", "46": "LM", "47": "WIRE",
  "48": "ARB", "49": "BBL", "51": "WIKI", "52": "SV",
  "53": "TOP", "54": "AE", "55": "HYB", "56": "TRF", "57": "PORT",
  "58": "SWARM", "59": "NOD", "60": "NET", "61": "RL", "62": "HMM",
  "63": "RRA", "64": "LINK", "65": "NEW", "66": "AI", "67": "SCR",
   "68": "BT", "69": "ARENA", "70": "STRAT", "71": "TASK",
   "72": "EDT",
   "73": "PRED", "74": "SWING", "75": "DIP",
  "76": "SEASNB", "77": "SMANB", "78": "CORRNB", "79": "SAFENB", "80": "MOVNB",
  "81": "VOLNB", "82": "SECBNB", "83": "IPONB", "84": "NBTERM",
  "101": "HOLD", "102": "ALRT", "103": "COMP", "104": "CORR",
  "105": "SEAS", "106": "EVTS", "107": "BRTH",   "108": "CALC", "109": "PRE",
  "110": "OC", "111": "IND", "112": "ANR", "113": "CAST", "114": "NEXUS",
  "115": "BOOK", "116": "WLD", "117": "FIL", "118": "POLD",
  // Fixed Income division (120–132). Aliases below share a target desk:
  // TBILL→122, DUR/DV01→125, SPREAD→123, FRA→126, FIRISK→129,
  // GLOBAL→130. Primary codes stay 1:1 for funcCode() display.
  "120": "FI", "121": "YCRV", "122": "GSEC", "123": "CORP",
  "124": "CREDIT", "125": "BVAL", "126": "SWAP", "127": "AUCTION",
  "128": "MM", "129": "FIPORT", "130": "GFI", "131": "FIRESEARCH", "132": "FIRV",
  "133": "CAL", "134": "XPRT", "135": "SCRN", "136": "RISK", "137": "MON",
  "138": "FXCM", "139": "FUND", "140": "FLOW", "141": "SRC", "142": "FOP",
};

export const CODE_TO_ID: Record<string, string> = Object.fromEntries(
  Object.entries(FUNC_CODES).map(([id, code]) => [code.toUpperCase(), id])
);

// Function aliases — all resolve through the same registry and autocomplete.
Object.assign(CODE_TO_ID, {
  TBILL: "122", SDL: "122", DUR: "125", DV01: "125", SPREAD: "123",
  FRA: "126", FIRISK: "129", GLOBAL: "130", FIXEDINCOME: "120",
  CARRY: "132", ROLL: "132", LIQ: "128", TREPS: "128",
});

export function funcCode(id: string): string {
  return FUNC_CODES[id] ?? id;
}

export interface ParsedCommand {
  ticker: string | null;
  funcId: string | null;
  unknown: string | null;
}

function looksLikeTicker(tok: string): boolean {
  const t = tok.toUpperCase();
  if (t.startsWith("^")) return true;
  if (t.includes("=")) return /^[A-Z0-9^.=/-]+(=X|=F)?$/.test(t);
  if (/-USD$/.test(t)) return true;
  // Global Yahoo symbols: bare US (AAPL, BRK.B/BRK-B), NSE/BSE (.NS/.BO),
  // LSE (.L), Xetra/Euronext (.DE/.PA/.AS/.MI), Tokyo (.T), HK/AX/TO/KS...
  if (/^[A-Z0-9&.=-]+(\.[A-Z]{1,4})?$/.test(t) && /[A-Z]/.test(t)) return true;
  return false;
}

export function parseCommand(raw: string): ParsedCommand {
  const tokens = raw
    .toUpperCase()
    .replace(/<GO>|<EQUITY>|<HELP>/g, " ")
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  let ticker: string | null = null;
  let funcId: string | null = null;
  let unknown: string | null = null;
  for (const tok of tokens) {
    if (!funcId && CODE_TO_ID[tok]) {
      funcId = CODE_TO_ID[tok];
      continue;
    }
    if (!ticker && looksLikeTicker(tok)) {
      ticker = normalizeTicker(tok);
      continue;
    }
    if (!unknown) unknown = tok;
  }
  // Retired IDs (21/69/74) fold into their surviving equivalents.
  if (funcId) funcId = MERGED_IDS[funcId] ?? funcId;
  return { ticker, funcId, unknown };
}
