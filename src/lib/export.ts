// Export kit (XPRT): one path from a table on screen to CSV, a spreadsheet
// paste, XLSX or PNG. Every file carries its source and fetch time. No
// dependency: the XLSX writer emits the few OOXML parts Excel needs.

export interface ExportTable {
  /** File stem and sheet name. */
  name: string;
  head: string[];
  rows: unknown[][];
  source: string;
  /** When the data was fetched, ms epoch. Null prints as not recorded. */
  fetchedAt: number | null;
}

export type ExportFormat = "csv" | "copy" | "xlsx";

export function stampText(ts: number | null): string {
  return ts ? new Date(ts).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "NOT RECORDED";
}

function fileStem(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "table";
  return `${s}-${new Date().toISOString().slice(0, 10)}`;
}

/** "₹1,234.5" → 1234.5, "+2.1%" → 2.1 with pct, anything else stays text. */
export function parseCell(v: unknown): { num: number; pct: boolean } | null {
  if (typeof v === "number") return isFinite(v) ? { num: v, pct: false } : null;
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/−/g, "-");
  const m = /^([+-]?)₹?\s?([+-]?)((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?|\.\d+)(\s?%)?$/.exec(s);
  if (!m || (m[1] && m[2])) return null;
  // Leading zeros mean a code, not a quantity.
  if (/^0\d/.test(m[3])) return null;
  const n = Number(m[3].replace(/,/g, ""));
  if (!isFinite(n)) return null;
  return { num: m[1] === "-" || m[2] === "-" ? -n : n, pct: !!m[4] };
}

// A spreadsheet runs text that starts with = + - @ as a formula. News titles
// and typed notes reach these files, so such text gets a leading apostrophe.
export function safeText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return isFinite(v) ? String(v) : "";
  const s = String(v);
  return /^[=+\-@\t\r]/.test(s) && s !== "-" && !parseCell(s) ? `'${s}` : s;
}

function footer(t: ExportTable): string[][] {
  return [["SOURCE", t.source], ["FETCHED", stampText(t.fetchedAt)], ["EXPORTED", stampText(Date.now())]];
}

export function toCSV(t: ExportTable): string {
  const esc = (v: unknown) => {
    const s = safeText(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.head, ...t.rows, [], ...footer(t)].map((r) => r.map(esc).join(",")).join("\r\n");
}

export function toTSV(t: ExportTable): string {
  // A spreadsheet drops one pair of quotes around a pasted cell, which would
  // bare a formula inside them, so a cell that opens with a quote is escaped.
  const esc = (v: unknown) => {
    const s = safeText(v).replace(/[\t\r\n]+/g, " ");
    return s.startsWith('"') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.head, ...t.rows, [], ...footer(t)].map((r) => r.map(esc).join("\t")).join("\n");
}

// ---------- XLSX ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Store-only ZIP. Excel does not need the parts compressed. */
function zip(files: Array<[string, string]>): Uint8Array {
  const enc = new TextEncoder();
  const body: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const header = (isCentral: boolean) => {
      const v = new DataView(new ArrayBuffer(isCentral ? 46 : 30));
      let o = 0;
      const u16 = (x: number) => { v.setUint16(o, x, true); o += 2; };
      const u32 = (x: number) => { v.setUint32(o, x, true); o += 4; };
      u32(isCentral ? 0x02014b50 : 0x04034b50);
      if (isCentral) u16(20);
      u16(20); u16(0x0800); u16(0); u16(0); u16(0x21); // UTF-8 names, stored, 1980-01-01
      u32(crc); u32(data.length); u32(data.length); u16(nb.length); u16(0);
      if (isCentral) { u16(0); u16(0); u16(0); u32(0); u32(offset); }
      return new Uint8Array(v.buffer);
    };
    central.push(header(true), nb);
    body.push(header(false), nb, data);
    offset += 30 + nb.length + data.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let p = 0;
  for (const c of [...body, ...central, new Uint8Array(end.buffer)]) { out.set(c, p); p += c.length; }
  return out;
}

const xml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Row 0 is the frozen bold header. */
function sheetXml(rows: unknown[][]): string {
  const widths: number[] = [];
  const body = rows.map((r, ri) => {
    const cells = r.map((v, ci) => {
      const text = v === null || v === undefined ? "" : String(v);
      widths[ci] = Math.min(60, Math.max(widths[ci] ?? 8, text.length + 2));
      if (!text) return "";
      const ref = `${colName(ci)}${ri + 1}`;
      const n = ri === 0 ? null : parseCell(v);
      if (n) return `<c r="${ref}" s="${n.pct ? 2 : 0}"><v>${n.pct ? n.num / 100 : n.num}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${xml(text)}</t></is></c>`;
    }).join("");
    return `<row r="${ri + 1}">${cells}</row>`;
  }).join("");
  const cols = Array.from(widths, (w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w ?? 10}" customWidth="1"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${body}</sheetData></worksheet>`;
}

const NS = "http://schemas.openxmlformats.org";
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
const STYLES = `${XML}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;

/** One workbook, one sheet per table, plus a SOURCE sheet. */
export function toXLSX(tables: ExportTable[]): Uint8Array {
  const used = new Set(["SOURCE"]);
  const names = tables.map((t) => {
    const base = t.name.replace(/[\\/?*[\]:']/g, " ").trim().slice(0, 27).trim().toUpperCase() || "TABLE";
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base} ${i}`;
    used.add(n);
    return n;
  });
  const src = [["SHEET", "SOURCE", "FETCHED", "EXPORTED"],
    ...tables.map((t, i) => [names[i], t.source, stampText(t.fetchedAt), stampText(Date.now())])];
  const sheets = [...tables.map((t) => sheetXml([t.head, ...t.rows])), sheetXml(src)];
  const all = [...names, "SOURCE"];
  const ct = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const rel = `${NS}/officeDocument/2006/relationships`;
  return zip([
    ["[Content_Types].xml", `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/>${all.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${ct}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${XML}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${all.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${all.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${all.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, s]),
  ]);
}

// ---------- browser side ----------

export function saveBlob(blob: Blob, filename: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Returns the status line the button shows. */
export async function exportTables(fmt: ExportFormat, tables: ExportTable[], name = tables[0]?.name ?? "table"): Promise<string> {
  const rows = tables.reduce((a, t) => a + t.rows.length, 0);
  if (!rows) return "NOTHING TO EXPORT";
  const join = (f: (t: ExportTable) => string, nl: string) =>
    tables.map((t) => (tables.length > 1 ? `${t.name}${nl}${f(t)}` : f(t))).join(nl + nl);
  if (fmt === "copy") {
    await navigator.clipboard.writeText(join(toTSV, "\n"));
    return `${rows} ROWS COPIED`;
  }
  if (fmt === "csv") {
    // The BOM is what makes Excel read ₹ and names as UTF-8.
    saveBlob(new Blob(["\ufeff" + join(toCSV, "\r\n")], { type: "text/csv;charset=utf-8" }), `${fileStem(name)}.csv`);
  } else {
    saveBlob(new Blob([toXLSX(tables) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${fileStem(name)}.xlsx`);
  }
  return `${rows} ROWS · ${fmt.toUpperCase()}`;
}

/** Text of a cell. Inline pieces join as written; blocks get a space between. */
function cellText(el: Element): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) { parts.push(n.textContent ?? ""); return; }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    const tag = e.tagName.toLowerCase();
    if (tag === "svg") return;
    if (tag === "input" || tag === "select") { parts.push((e as HTMLInputElement).value); return; }
    const block = /^(div|p|li|button|br)$/.test(tag);
    if (block) parts.push(" ");
    e.childNodes.forEach(walk);
    if (block) parts.push(" ");
  };
  el.childNodes.forEach(walk);
  return parts.join("").replace(/\s+/g, " ").trim();
}

/** Heading of the panel an element sits in, used to name its export. */
export function headingOf(el: Element): string {
  return el.closest(".panel, .dx-card, section")?.querySelector(".p-head, .dx-h, h2, h3")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

/** Read one rendered table. Null for layout tables with no data rows. */
export function readTable(table: HTMLTableElement, fallbackName: string, source: string, fetchedAt: number | null): ExportTable | null {
  const rows = Array.from(table.rows).map((r) =>
    Array.from(r.cells).flatMap((c) => [cellText(c), ...Array<string>(Math.max(0, c.colSpan - 1)).fill("")]));
  if (rows.length < 2) return null;
  const hasHead = !!table.tHead || Array.from(table.rows[0].cells).every((c) => c.tagName === "TH");
  const width = Math.max(...rows.map((r) => r.length));
  const head = hasHead ? rows[0] : Array.from({ length: width }, (_, i) => `COL ${i + 1}`);
  const name = table.caption?.textContent?.trim() || headingOf(table) || fallbackName;
  return { name: name.slice(0, 80), head, rows: hasHead ? rows.slice(1) : rows, source, fetchedAt };
}

// ---------- chart snapshot ----------

const SVG_PROPS = [
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray",
  "stroke-linecap", "stroke-linejoin", "opacity", "font-size", "font-weight", "text-anchor",
  "dominant-baseline", "letter-spacing", "display", "visibility", "stop-color", "stop-opacity",
];

/** SVG on screen → PNG with a title line and a source/time footer. */
export async function svgToPng(svg: SVGSVGElement, title: string, source: string, fetchedAt: number | null): Promise<Blob> {
  const box = svg.getBoundingClientRect();
  if (box.width < 2 || box.height < 2) throw new Error("CHART IS NOT VISIBLE");
  const view = svg.ownerDocument.defaultView ?? window;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...Array.from(svg.querySelectorAll("*"))];
  const to = [clone, ...Array.from(clone.querySelectorAll("*"))] as SVGElement[];
  // Colours are CSS variables, which do not exist inside a detached image.
  from.forEach((el, i) => {
    const cs = view.getComputedStyle(el);
    for (const p of SVG_PROPS) {
      const v = cs.getPropertyValue(p);
      if (v) to[i].style.setProperty(p, v);
    }
    to[i].style.setProperty("font-family", "Consolas, monospace");
  });
  if (!clone.getAttribute("viewBox")) clone.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(box.width));
  clone.setAttribute("height", String(box.height));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error("CHART DID NOT RENDER")); img.src = url; });
    const root = view.getComputedStyle(svg.ownerDocument.documentElement);
    const tok = (n: string, d: string) => root.getPropertyValue(n).trim() || d;
    const pad = 14, top = 30, bottom = 26, k = 2;
    const w = Math.max(box.width, 360) + pad * 2, h = box.height + top + bottom;
    const c = document.createElement("canvas");
    c.width = w * k; c.height = h * k;
    const g = c.getContext("2d");
    if (!g) throw new Error("NO CANVAS");
    g.scale(k, k);
    g.fillStyle = tok("--panel", "#030304");
    g.fillRect(0, 0, w, h);
    g.textBaseline = "middle";
    const line = (s: string, size: number, color: string, y: number) => {
      g.font = `${size}px "IBM Plex Mono", Consolas, monospace`;
      g.fillStyle = color;
      let t = s;
      while (t.length > 4 && g.measureText(t).width > w - pad * 2) t = `${t.slice(0, -2)}…`;
      g.fillText(t, pad, y);
    };
    line(title, 12, tok("--amber", "#ffa028"), top / 2);
    g.drawImage(img, pad, top, box.width, box.height);
    line(`${source} · FETCHED ${stampText(fetchedAt)}`, 9, tok("--sub", "#8a8a8a"), h - bottom / 2);
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("PNG FAILED"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportChart(svg: SVGSVGElement, title: string, source: string, fetchedAt: number | null): Promise<string> {
  saveBlob(await svgToPng(svg, title, source, fetchedAt), `${fileStem(title)}.png`);
  return "CHART SAVED · PNG";
}
