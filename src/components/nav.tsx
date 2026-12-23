"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandMark, CarIcon, CompassIcon, ListIcon, PersonIcon, RouteIcon } from "./icons";

const TABS = [
  { href: "/", label: "Plan", Icon: RouteIcon },
  { href: "/explore", label: "Explore", Icon: CompassIcon },
  { href: "/trips", label: "Trips", Icon: ListIcon },
  { href: "/garage", label: "Garage", Icon: CarIcon },
  { href: "/you", label: "You", Icon: PersonIcon },
];

/**
 * Navigation in two forms: a bar across the top on wide screens and a tab
 * bar at the bottom on phones. The stylesheet shows one or the other.
 */
export function Nav({ userName }: { userName: string }) {
  const path = usePathname();
  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <>
      <header className="topnav">
        <Link href="/" className="brand">
          <BrandMark />
          Charge Yatra
        </Link>
        <nav aria-label="Main">
          {TABS.slice(0, 4).map(({ href, label, Icon }) => (
            <Link key={href} href={href} className="toplink" aria-current={isActive(href) ? "page" : undefined}>
              <Icon />
              {label}
            </Link>
          ))}
        </nav>
        <Link href="/you" className="who" aria-current={isActive("/you") ? "page" : undefined}>
          <PersonIcon />
          {userName.split(" ")[0]}
        </Link>
      </header>
      <nav className="tabbar" aria-label="Main">
        {TABS.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className="tab" aria-current={isActive(href) ? "page" : undefined}>
            <Icon />
            <span>{label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
