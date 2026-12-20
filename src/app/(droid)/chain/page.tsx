import { Suspense } from "react";
import Chain from "@/droid/screens/Chain";

export const metadata = { title: "OPTION CHAIN — Bullion Droid" };

export default function Page() {
  return (
    <Suspense>
      <Chain />
    </Suspense>
  );
}
