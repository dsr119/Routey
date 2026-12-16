"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Tabs under a page title, like Employees, Crews and Time under Team.
export default function SubNav({ label, links }: { label: string; links: { href: string; label: string }[] }) {
  const path = usePathname();
  const current = links
    .filter((l) => path === l.href || path.startsWith(l.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav className="tabs" aria-label={label}>
      {links.map((l) => (
        <Link key={l.href} href={l.href} aria-current={l.href === current ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
