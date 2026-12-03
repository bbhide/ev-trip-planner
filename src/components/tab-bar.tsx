"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CarIcon, ListIcon, PersonIcon, RouteIcon } from "./icons";

const TABS = [
  { href: "/", label: "Plan", Icon: RouteIcon },
  { href: "/trips", label: "Trips", Icon: ListIcon },
  { href: "/garage", label: "Garage", Icon: CarIcon },
  { href: "/you", label: "You", Icon: PersonIcon },
];

export function TabBar() {
  const path = usePathname();
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map(({ href, label, Icon }) => {
        const active = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link key={href} href={href} className="tab" aria-current={active ? "page" : undefined}>
            <Icon />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
