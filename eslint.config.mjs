import next from "eslint-config-next/core-web-vitals";

const config = [
  { ignores: [".next/**", "node_modules/**", "public/sw.js", "test-results/**", "playwright-report/**"] },
  ...next,
  {
    // Saved data belongs to a profile. A direct call would mix two people's data.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/profiles.ts"],
    rules: {
      "no-restricted-globals": ["error", { name: "localStorage", message: "Use userStorage from @/lib/profiles." }],
      "no-restricted-properties": ["error", { object: "window", property: "localStorage", message: "Use userStorage from @/lib/profiles." }],
    },
  },
  {
    rules: {
      // React Compiler rules. The app does not use the compiler.
      ...Object.fromEntries(["set-state-in-effect", "refs", "purity", "immutability", "preserve-manual-memoization", "static-components", "use-memo", "globals", "error-boundaries", "set-state-in-render", "incompatible-library", "config", "gating", "unsupported-syntax", "component-hook-factories"].map((r) => [`react-hooks/${r}`, "off"])),
      "react/no-unescaped-entities": "off", // Quotes in prose are fine.
      // Desk links reload on purpose: each desk starts from a clean page.
      "@next/next/no-html-link-for-pages": "off",
    },
  },
];
export default config;
