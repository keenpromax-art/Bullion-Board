import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Inter } from "next/font/google";
import "./desk-pre.css"; // before globals.css, whose .pre-* rules win a tie
import "./globals.css";
import "./styles/guided.css";
import "../droid/styles/droid.css";
import "./styles/profiles.css";
import { ExplainProvider } from "@/components/Explain";
import ProfileGate from "@/components/ProfileGate";
import RootServices from "@/components/RootServices";
import { ExperienceProvider } from "./experiences/ExperienceProvider";
import SiteSignals from "@/components/SiteSignals";
import { INDEXABLE, SITE_DESC, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/site";

// Served from this site, so a slow network makes no extra connection and no
// visitor address goes to a font host. Inter is for the guided screens only.
const plex = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap", preload: false });

// `viewportFit: "cover"` is what makes the env(safe-area-inset-*) values in
// globals.css resolve — without it they are all 0 and the Android gesture
// pill / notch eats the terminal status bar and function keys.
// No maximumScale: pinch-zoom stays available (accessibility).
export const viewport: Viewport = {
  themeColor: "#030304",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: `%s · ${SITE_NAME}` },
  description: SITE_DESC,
  applicationName: SITE_NAME,
  openGraph: { type: "website", siteName: SITE_NAME, title: SITE_TITLE, description: SITE_DESC, locale: "en_IN" },
  twitter: { card: "summary_large_image" },
  icons: { icon: [{ url: "/favicon.ico" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }], apple: "/icons/apple-180.png" },
  robots: INDEXABLE ? undefined : { index: false, follow: false },
};

/**
 * Resolve the theme BEFORE first paint.
 *
 * The provider only reads localStorage in an effect, so without this every
 * reader who chose light gets a full frame of terminal black first and then a
 * flash to white — on a trading terminal, where a reader glances at the screen
 * mid-session, that flash is genuinely uncomfortable rather than cosmetic. This
 * runs synchronously in <head>, before the body exists, and only ever writes one
 * attribute plus the browser-chrome colour.
 *
 * Kept deliberately tiny and defensive: it duplicates the provider's key and
 * resolution rule, so the two must agree. `system` resolves against the same
 * media query the provider uses. If anything throws — private mode, storage
 * blocked, an older browser — the `dark` fallback matches the server-rendered
 * attribute and the page simply stays on its default theme.
 *
 * It also hides the page while a profile has to be chosen (ProfileGate shows it
 * again), and reads the theme of the active profile. Its keys and its rule for
 * asking must match src/lib/profiles.ts.
 */
const BOOT = `(function(){var ns="";try{
var g=JSON.parse(localStorage.getItem("bbprofile.v1"));
if(g&&g.list&&g.list.length){ns=g.active?"bbu:"+g.active+":":"";
if((g.list.length>1||g.list[0].pin)&&(g.locked||sessionStorage.getItem("bbprofile.open")!==g.active))document.documentElement.dataset.locked="1";}
}catch(e){}try{
var k=ns+"bb.experience.theme.v1",v=JSON.parse(localStorage.getItem(k));
if(v!=="light"&&v!=="dark"&&v!=="system")return;
var r=v==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):v;
var d=document.documentElement;d.dataset.theme=r;
var m=document.querySelector('meta[name="theme-color"]');
if(m)m.setAttribute("content",r==="dark"?"#030304":"#dfe3ea");
}catch(e){}})();`;

// The Guided experience provider wraps the whole app so `data-exp` / `data-theme`
// are set on <html> for the token layer, and so any surface (page or panel) can
// ask which experience the reader is in.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-exp="pro" data-theme="dark" className={`${plex.variable} ${inter.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      </head>
      <body>
        <ProfileGate>
          <ExperienceProvider>
            <ExplainProvider>{children}</ExplainProvider>
          </ExperienceProvider>
          <RootServices />
          <SiteSignals />
        </ProfileGate>
      </body>
    </html>
  );
}
