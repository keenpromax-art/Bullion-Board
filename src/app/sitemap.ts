import type { MetadataRoute } from "next";
import { MODULES, resolveFuncId } from "@/lib/modules";
import { PAGES, SITE_URL } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const desks = MODULES.filter((m) => !m.hidden && m.route === `/module/${m.id}` && resolveFuncId(m.id) === m.id).map((m) => m.route);
  return ["", ...Object.keys(PAGES), ...desks].map((p) => ({ url: `${SITE_URL}${p}` }));
}
