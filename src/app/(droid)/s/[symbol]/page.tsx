import Security from "@/droid/screens/Security";

export const metadata = { title: "Security — Bullion Droid" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<{ tab?: string; symbol?: string }>;
}) {
  const symbol = decodeURIComponent((await params).symbol);
  return <Security symbol={symbol} initialTab={(await searchParams).tab} />;
}
