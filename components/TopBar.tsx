"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/actions/auth";
import { RouteMark } from "@/components/Brand";

export default function TopBar({
  title,
  links,
}: {
  title: string;
  links: { href: string; label: string }[];
}) {
  const path = usePathname();
  // The longest matching link is the current page, so /owner/clients/4 marks Clients.
  const current = links
    .filter((l) => path === l.href || path.startsWith(l.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href={links[0]?.href ?? "/"} className="brand">
          <RouteMark />
          <span>{title}</span>
        </Link>
        <nav className={`topnav ${links.length <= 1 ? "logout-solo" : ""}`} aria-label="Main">
          {links.length > 1 &&
            links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={l.href === current ? "page" : undefined}>
                {l.label}
              </Link>
            ))}
          <form action={logout}>
            <button>Log out</button>
          </form>
        </nav>
      </div>
    </header>
  );
}
