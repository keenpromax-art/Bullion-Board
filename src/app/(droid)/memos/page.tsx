import { Suspense } from "react";
import Memos from "@/droid/screens/Memos";

export const metadata = { title: "NOTES — Bullion Droid" };

export default function Page() {
  return (
    <Suspense>
      <Memos />
    </Suspense>
  );
}
