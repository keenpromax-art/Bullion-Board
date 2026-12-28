import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MODULE_MAP, resolveFuncId } from "@/lib/modules";
import { OG_IMAGE, SITE_NAME } from "@/lib/site";

type Props = { params: Promise<{ id: string }>; children: React.ReactNode };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const m = MODULE_MAP[resolveFuncId((await params).id)];
  if (!m) return {};
  return { title: m.label, description: m.description, alternates: { canonical: m.route }, openGraph: { title: `${m.label} · ${SITE_NAME}`, description: m.description, url: m.route, images: [OG_IMAGE] } };
}

export default async function Layout({ params, children }: Props) {
  if (!MODULE_MAP[resolveFuncId((await params).id)]) notFound();
  return children;
}
