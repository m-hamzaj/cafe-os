"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/owner", label: "Insights" },
  { href: "/owner/sales", label: "Sales" },
  { href: "/owner/menu", label: "Menu" },
  { href: "/owner/inventory", label: "Inventory" },
  { href: "/owner/purchasing", label: "Purchasing" },
  { href: "/owner/expenses", label: "Expenses" },
];

export default function OwnerNav() {
  const pathname = usePathname();
  return (
    <nav className="flex shrink-0 gap-1 overflow-x-auto text-sm">
      {NAV.map((n) => {
        const active = n.href === "/owner" ? pathname === "/owner" : pathname.startsWith(n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? "page" : undefined}
            className={`shrink-0 rounded-full px-3.5 py-1.5 transition-colors ${
              active ? "bg-brand font-medium text-accent-ink" : "text-muted hover:bg-clay/25 hover:text-ink"
            }`}
          >
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
