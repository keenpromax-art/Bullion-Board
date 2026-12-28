import { ImageResponse } from "next/og";
import { SITE_NAME, SITE_TITLE } from "@/lib/site";

export const alt = SITE_TITLE;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const DESKS = ["CHARTS", "OPTION CHAIN", "FUNDAMENTALS", "RISK", "SCREENERS", "MACRO", "NEWS"];

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#030304", color: "#f5f5f4", padding: 72, borderTop: "14px solid #ffa028" }}>
        <div style={{ display: "flex", color: "#ffa028", fontSize: 34, letterSpacing: 4 }}>NSE QUANT TERMINAL</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 124, color: "#ffb000", letterSpacing: -2 }}>{SITE_NAME.toUpperCase()}</div>
          <div style={{ display: "flex", fontSize: 40, color: "#a1a1aa", marginTop: 18 }}>Free research terminal for Indian equities</div>
        </div>
        <div style={{ display: "flex", gap: 14 }}>
          {DESKS.map((d) => <div key={d} style={{ display: "flex", border: "2px solid #26262b", background: "#0c0c0e", borderRadius: 3, padding: "12px 16px", fontSize: 21 }}>{d}</div>)}
        </div>
      </div>
    ),
    size
  );
}
