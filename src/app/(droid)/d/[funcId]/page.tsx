import DeskBridge from "@/droid/screens/DeskBridge";

export const metadata = { title: "Desk — Bullion Droid" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ funcId: string }>;
  searchParams: Promise<{ symbol?: string }>;
}) {
  const { funcId } = await params;
  const sp = await searchParams;
  const symbol = sp.symbol ? decodeURIComponent(sp.symbol) : undefined;
  return <DeskBridge funcId={decodeURIComponent(funcId)} initialSymbol={symbol} />;
}
