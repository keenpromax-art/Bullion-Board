import { FAQ, PAGES, SITE_DESC, SITE_NAME, SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

// A plain-text summary for AI answer engines (llmstxt.org).
export function GET() {
  const text = [
    `# ${SITE_NAME}`, `> ${SITE_DESC}`,
    "## Pages", ...Object.entries(PAGES).map(([p, x]) => `- [${x.title}](${SITE_URL}${p}): ${x.desc}`),
    "## Questions", ...FAQ.map(([q, a]) => `### ${q}\n${a}`),
  ].join("\n\n");
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
