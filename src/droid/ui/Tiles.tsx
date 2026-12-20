"use client";

// A four-across grid of shortcuts, shared by Today, Markets and Desks.

import Link from "next/link";
import Icon, { type IconName } from "./Icon";

export interface Tile { href: string; label: string; icon: IconName }

export const TOOL_TILES: Tile[] = [
  { href: "/screener", label: "Screener", icon: "screener" },
  { href: "/chain", label: "Option chain", icon: "chain" },
  { href: "/calendar", label: "Calendar", icon: "calendar" },
  { href: "/wire", label: "News wire", icon: "news" },
  { href: "/research", label: "Research", icon: "search" },
  { href: "/d/104", label: "Correlation", icon: "flows" },
  { href: "/d/136", label: "Risk", icon: "risk" },
  { href: "/d/111", label: "Macro", icon: "globe" },
];

export const ASSET_TILES: Tile[] = [
  { href: "/d/138", label: "FX & metals", icon: "fx" },
  { href: "/d/139", label: "Funds & ETFs", icon: "funds" },
  { href: "/d/140", label: "Flows", icon: "flows" },
  { href: "/fi", label: "Bonds", icon: "bonds" },
];

export default function Tiles({ items }: { items: Tile[] }) {
  return (
    <div className="dx-tiles">
      {items.map((t) => (
        <Link key={t.href} href={t.href} className="dx-tile">
          <Icon name={t.icon} />
          <span>{t.label}</span>
        </Link>
      ))}
    </div>
  );
}
