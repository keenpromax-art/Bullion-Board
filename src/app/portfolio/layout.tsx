import { pageMeta } from "@/lib/site";

export const metadata = pageMeta("/portfolio");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
