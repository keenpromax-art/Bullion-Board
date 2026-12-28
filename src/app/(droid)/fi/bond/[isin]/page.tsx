"use client";

import { use } from "react";
import { BondDetail } from "@/droid/screens/FixedIncome";

export default function Page({ params }: { params: Promise<{ isin: string }> }) {
  return <BondDetail isin={decodeURIComponent(use(params).isin)} />;
}
