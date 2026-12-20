// Line icons for the Droid chrome. Drawn here so they look the same on every
// Android font stack (text symbols and emoji do not).

const PATHS = {
  today: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  markets: "M4 20V4M4 20h16M7 15l4-5 3 3 5-7",
  watch: "M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.8 6.4 20l1.3-6.2L3 9.5l6.3-.7z",
  portfolio: "M3 8h18v12H3zM8 8V5h8v3M3 13h18",
  desks: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM16 16l5 5",
  ai: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  bell: "M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4",
  back: "M20 12H5M11 5l-7 7 7 7",
  calendar: "M4 6h16v15H4zM4 10h16M8 3v5M16 3v5",
  screener: "M3 5h18l-7 8v6l-4 2v-8z",
  news: "M4 5h13v15H4zM17 9h3v11h-3M7 9h7M7 13h7M7 16h4",
  chain: "M9 15l6-6M8 11l-3 3a3.5 3.5 0 0 0 5 5l3-3M16 13l3-3a3.5 3.5 0 0 0-5-5l-3 3",
  globe: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  fx: "M4 8h14l-3-3M20 16H6l3 3",
  funds: "M12 3v9h9a9 9 0 1 1-9-9zM16 3.5A9 9 0 0 1 20.5 8H16z",
  flows: "M4 7h10M11 4l3 3-3 3M20 17H10M13 14l-3 3 3 3",
  risk: "M12 4l9 16H3zM12 10v4M12 17v.5",
  settings: "M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4",
  bonds: "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5",
} as const;

export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
