const dev = process.env.NODE_ENV === "development";
const preview = process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production";

// 'unsafe-inline' scripts: Next's own boot scripts are inline, and a nonce would
// force every page to render per request. cdnjs serves the PDF reader; connect
// allows any https address because the reader can open a pasted PDF link.
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' blob: https:" + (dev ? " ws: http:" : ""),
  "worker-src 'self' blob: https://cdnjs.cloudflare.com",
  "frame-src 'self' https://nexus-chat-473.pages.dev",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The app ships no next/image; the optimizer endpoint is only attack surface.
  images: { unoptimized: true },
  // Pages hold no prices (those come from /api in the browser), so a stock or
  // desk opened again within five minutes needs no trip to the server.
  experimental: { staleTimes: { dynamic: 300 } },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          ...(preview ? [{ key: "X-Robots-Tag", value: "noindex" }] : []),
        ],
      },
      // Shared by every visitor for a moment, so a busy page asks the feed once.
      // Same age as the server's own memory of these prices, or younger.
      {
        source: "/api/:route(quote|history|market|breadth)",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=30, stale-while-revalidate=30" }],
      },
      { source: "/icons/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
    ];
  },
};

module.exports = nextConfig;
