"use client";

import { BondDetail } from "@/droid/screens/FixedIncome";

export default function Page({ params }: { params: { isin: string } }) {
  return <BondDetail isin={decodeURIComponent(params.isin)} />;
}
