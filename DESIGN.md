# DESIGN.md — Bloomberg Terminal skin

Methodology from VoltAgent/awesome-design-md (DESIGN.md spec); visual language
inspired by the Bloomberg Professional terminal: black canvas, amber functions,
security-yellow tickers, dense monospace grids. (Independent homage — not
affiliated with Bloomberg L.P.)

## 1. Visual Theme & Atmosphere

A professional trading terminal. Pure-black canvas, zero marketing whitespace,
everything reachable by function code. Data first, chrome invisible, latency felt
as instant. Uppercase micro-headers, square panels, tabular numerals everywhere.

## 2. Color Palette & Roles

- **Terminal Black** `#030304` — app canvas
- **Panel** `#0c0c0e` — cards, panels; **Panel 2** `#121214` — raised/hover
- **Grid** `#26262b` — 1px borders, table rules
- **Text** `#f5f5f4` — primary; **Sub** `#a1a1aa` — secondary; **Faint** `#8a8a93` —
  dimmest text tier. Never below this: it measures 5.7:1 on the panel, so even
  9px footnotes stay readable. If a label needs to recede, shrink it or drop a
  tier to `--grid` — do not invent a darker grey.
- **Amber** `#ffa028` — functions, headers, primary actions, focus rings
- **Amber Deep** `#b26a00` — hover states, dim accents
- **Security Yellow** `#ffb000` — ticker symbols (Bloomberg shows securities yellow)
- **Up Green** `#00d664` — advances, bullish (▲)
- **Down Red** `#ff453a` — declines, bearish (▼)
- Links in body copy: amber (`--link`). Red/green strictly directional.
- **Light theme** re-keys the SAME tokens; no rule may read a raw hex for chrome.
  `:root[data-theme="light"]` in globals.css is the entire list. Dark stays the
  default — this is a terminal. Three decisions make it an instrument rather
  than a document:
  1. **The accent is split in two.** A colour cannot be a 4.5:1 text colour on
     white *and* a fill that takes black ink — those land on opposite sides of
     the same luminance. `--amber` is the TEXT tier (`#9c4a08`, a burnt orange,
     deliberately NOT the brown a naive darken produces); `--amber-hi` stays
     `#ffa028` for solid fills with `#24160a` ink at 8.6:1. Same split for
     security-yellow (`--sec` / `--sec-hi`) and for direction (`--green` /
     `--on-dir`). Any surface that inverts inverts as a PAIR.
  2. **The chrome is the darker band.** On black, canvas and chrome separate by
     lightness; on white that pair is invisible, so the relationship inverts —
     `--bg` goes to a cool `#eceef3` and `--chrome` goes *deeper* (`#dfe3ea`) so
     the command bar, tape, function keys and status bar frame the workspace.
  3. **Colour comes from tint, not saturation.** The accent has to stay
     text-safe, so warmth is carried by 4–12% washes over the surface.
  Every light value is measured against all FOUR surfaces it can land on —
  `--panel`, `--bg`, `--track` and `--chrome` — and the worst of the four is the
  number quoted in the block. A colour that clears AA on a card and fails on the
  recessed strip inside a panel has not cleared it.
- Light-only treatments live in ONE `:root[data-theme="light"]` finishes block
  at the end of globals.css (plot paper, focus rings, float elevation, hover
  strength). Tokens handle colour; that block handles everything a light
  surface needs and a dark one must not have. Do not scatter new light-only
  rules — put them there.
- `color-scheme` follows the theme so UA scrollbars, caret, text selection and
  form interiors are not left dark under a light terminal.

## 3. Typography Rules

- **Everything**: `"IBM Plex Mono", ui-monospace, "Cascadia Mono", Consolas, monospace`
- tabular-nums globally; uppercase 11–12px micro-headers with 0.08em tracking
- Display (security header): 28–34px, 700, ticker in Security Yellow
- Body/data: 13–14px. Never use rounded/geometric sans for data.

## 4. Component Stylings

### Command bar (top, sticky)
- Black `#030304`, bottom border amber-at-40%; prompt `>` in amber
- Input: transparent bg, no border, uppercase mono, amber caret
- Right side: live clock (mono), `FEED ● LIVE` green dot, function tag
- Enter = `<GO>`: `RELIANCE GP` → loads security + function

### Function table (module index)
- Dense rows, 13px mono; columns: `FNC | DESK | DESCRIPTION`
- Header row: 11px uppercase amber, bottom border amber-at-40%
- Row hover: `rgba(255,160,40,0.07)` + ticker-yellow function code
- Selected/active row: left 2px amber bar

### Panels
- bg `#0c0c0e`, `1px solid #26262b`, radius **3px** (terminal = square)
- Header: `▮` amber block + uppercase 12px amber title
- No shadows except active-desk glow `0 0 24px rgba(255,160,40,0.12)`

### Buttons
- Primary: bg amber `#ffa028`, black text, 3px radius, uppercase 13px 700
- Ghost: transparent, `#26262b` border, gray text; hover amber border + amber text
- Never pill, never gradient fills

### Badges
- 3px radius, mono 12px: UP green bg `rgba(0,214,100,0.14)`, DOWN red bg, FNC amber-outline

### Status bar (fixed bottom)
- 28px black bar, top border `#26262b`: `YAHOO FEED ● | 70 FUNC | SEC | CLOCK`
- 11px mono gray; body gets 36px bottom padding

## 5. Layout Principles
- Max width 1400px (terminals are wide), 12px gutters
- Left-aligned, grid-dense; stat strips of 4–6 cells, not hero cards
- Spacing: 4, 8, 12, 16, 24. Radius: 3px panels/buttons, 2px inputs.

## 6. Do's and Don'ts
- DO uppercase all headers; DO show function codes next to every desk
- DO keep every number tabular; DO right-align numeric columns
- DON'T use rounded cards, gradients, purple, or centered marketing heroes
- DON'T use red/green for anything but direction

## 7. Responsive
- <1024px: stat strips 2-col; function table keeps FNC+DESK, hides description
- Command bar collapses to prompt + input; clock hidden <640px
- Terminal workspace <1024px: force single-column stack (tiling presets collapse to 1-up); panels lose native resize; workbar hint hidden
- Terminal workspace <640px: command line shows prompt + input + GO only (clock/feed/focus-tag hidden); ticker tape shortens to 40s loop; function-key bar becomes horizontal scroll strip; panel close/max icons keep 40px hit areas
- Supported widths: 320px to 2560px. The page itself never scrolls sideways; a wide table scrolls in its own box
- ≥1800px: desk pages widen to 92vw, capped at 1880px
- <1024px: each stacked workspace tile is 280–640px tall and the stack scrolls; status-bar pop-ups anchor to the screen
- ≤640px: desk-page command bar takes two rows (brand and actions, then the command field)
- Touch: controls are at least 36px tall (44px in Droid)
- A plot with text or dots in a fixed viewBox uses `PlotSvg`, so lettering keeps its size at every width

## 8. Agent Prompt Guide
- "Bloomberg terminal: bg #030304, panel #0c0c0e, amber #ffa028 functions, yellow #ffb000 securities, IBM Plex Mono, 3px radius, dense uppercase grids."

## 9. Terminal Shell (multi-panel workspace — `/terminal`)
- Full-viewport flex column (`100dvh`, internal scroll only): 36px command bar + 26px ticker tape + flex workspace + function-key bar + 26px status bar. No page scroll, no floating chrome.
- Command line: `>` amber prompt, security-yellow 13px uppercase input, right cluster = outlined fnc-tag (`ID · DESK` of focused panel) + `FEED · LIVE` green dot + clock `HH:MM:SS IST`. No logo, no GO button — Enter is `<GO>`. Live segmented echo under the caret: securities render yellow, function codes amber, `NEW` dim — typed text itself is transparent so colors show through. Successful `<GO>` flashes the bar green (action key), unknown commands flash red (cancel key). Syntax `<SYMBOL> <FNC> <GO>`; `FNC<GO>` reuses focused panel symbol; numeric IDs work too (`70<GO>`); shorthands `OCH` (option chain), `IND` (macro), `DIR`, `NOTE`; `SYMBOL<GO>` reopens last FNC for symbol else `DIR`. `MENU<GO>` = back to the function directory (the MENU key), `CANCEL<GO>` = close focused panel (the red key, confirms if last), `HELP`/`?` = this overlay (the HELP key). Plain Enter = replace focused panel; Shift+Enter or trailing `NEW` = new panel. Type `?` for the syntax overlay. History: Up/Down, 50 kept in localStorage. `` ` `` or Ctrl/Cmd+K focuses from anywhere; Esc clears + blurs.
- Autocomplete: fuzzy over watchlist symbols + every `modules.ts` function code; rows show CODE + DESK + CATEGORY; active row is solid amber with black text (menu highlight). Arrow keys + Enter/Tab to complete; mouse via onMouseDown (no blur race).
- Ticker tape: 26px, `1px solid grid` bottom rule only. 28s right-to-left loop, 11px items (symbol security-yellow, price mono, change green ▲ / red ▼). Hover pauses. Click dispatches `SYMBOL<GO>` to focused panel. Batched `/api/quote` at 60s (respects `QUOTE_TTL=60s`) — no push feed.
- Workspace grid: `1.3fr 1fr / 1fr 1fr` 4-up default, `6px` gap + padding. Layouts `1-up | 2-up | 2-H | 3-R | 3-L | 4-up` switch via status-bar select; `+ PANEL` adds a directory panel and focuses the command line. Nested split panes (shared left/right column width + independent top/bottom height per column, so all four quadrants resize separately) via amber dividers — drag with mouse or focus + arrow keys (Shift = big step); splits persist per layout, clamped 20–80%. Hard cap of 4 panels (`MAX_PANELS` in `workspaceStore.ts`): `NEW`/Shift+Enter/MENU-new/deep links reuse the focused panel at cap; duplicate/detach/`+ PANEL` are blocked with a notice; saved/imported workspaces trim to 4.
- Panels: `#0c0c0e` bg, `1px solid #26262b`, 3px radius. Header 28px `#121214`: `▮` amber + 11px amber function name + `|` + security-yellow ticker + spacer + 16px ▢/✕ icons (24px hit areas). Double-click header = maximize; right-click = Duplicate / Change function (inline `> SYM FNC` row under header) / Detach / Close. Focused panel: amber border + `0 0 24px rgba(255,160,40,0.12)` glow. Body: `10px 12px` padding, internal scroll — desks never assume viewport (no `100vh`, no fixed elements).
- In-panel content: micro-headers 11px amber with amber-at-40% bottom rule; tables 12px with right-aligned numerics, 10px amber headers (first column left), active-row left 2px amber bar; stat strips are `#121214` cards (10px label, 16px value); badges 10px.
- Function-key bar: full-width flex row, black bg, top grid border. Each key `flex:1 min-width:96px`, stacked `F-key` 9px amber / label 10px white / code 9px sub. Click or physical F-key (ignored while command line focused; browser-reserved keys fall back gracefully).
- Status bar: 26px, 10.5px gray uppercase segments — `YAHOO FEED · LIVE | N FUNC | M PANELS OPEN | WORKSPACE: <name> (click = save/load/rename/delete/export/import layouts) | DESKS: <chips, click = switch · double-click = rename · right-click = close · + = new> | FOCUS: FNC · DESK | layout select | + PANEL | ⚙ SET | ? TOUR | clock IST`. Virtual desktops (Linux-style, max 6 via `MAX_DESKTOPS`): each holds its own panels/layout/focus/splits, all autosaved together (key `bb.workspace.shell.v1`, migrates legacy `bb.workspace.active.v2` into desk 1); dirty `*` until saved. Default preset `MARKET OVERVIEW` ships a one-glance starter dashboard (macro board 111 + function menu DIR + Reliance technicals 1 + news wire 47). Full desks keep internal scroll only as an overflow fallback.
- First run: fresh browsers (no saved shell, tour never dismissed — key `bb.tour.seen.v1`) get a 7-step guided tour over the starter dashboard — command line, tape, panels, F-keys, status bar, dashboard — with an amber spotlight ring per step; SKIP/←/→/Esc supported, `? TOUR` in the status bar replays it anytime.
- Keyboard: single app-level listener; never hijacks typing inside inputs/textareas except command-line keys. Every control keyboard-operable with visible amber focus rings.
- Deep links (`/module/[id]`, `/ochain`, `/macro`, `/notes`, `/settings`) keep resolving; each shows `OPEN IN WORKSPACE ▸` + `TERMINAL ▦` and shares the same `DeskRenderer` used by `Panel` — no forked desk logic. Function-directory rows open desks directly (no per-row task submenu).
- Boards 133–142 (`CAL` `XPRT` `SCRN` `RISK` `MON` `FXCM` `FUND` `FLOW` `SRC` `FOP`) follow the desk anatomy with six stat cells. Signed money is green or red; fund and index names stay security-yellow only where they open something. Export buttons sit at the head of the table they export, and the file carries source and fetch time.
- Homage framing: independent visual/functional homage; no Bloomberg trademarks, logo, or wordmark anywhere; footer/about copy states non-affiliation.
