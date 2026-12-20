import { Skeleton } from "@/droid/ui/Pills";

// Shown the moment a row is tapped, while the next screen is on its way.
export default function Loading() {
  return <Skeleton rows={6} height={64} />;
}
