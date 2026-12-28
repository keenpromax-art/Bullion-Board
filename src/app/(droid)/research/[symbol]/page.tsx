import ResearchMode from "@/droid/screens/ResearchMode";

export const metadata = { title: "Research Mode — Bullion Droid" };

export default async function Page({ params }: { params: Promise<{ symbol: string }> }) {
  return <ResearchMode symbol={decodeURIComponent((await params).symbol)} />;
}
