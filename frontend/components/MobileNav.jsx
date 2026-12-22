"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppStore } from "../lib/store";
import { can } from "../lib/roles";
import { NAV_ITEMS } from "./Sidebar";

/**
 * The app's pages as a tab bar along the bottom on phones, where the sidebar
 * is hidden. It sits above the iPhone home indicator.
 */
export function MobileNav() {
  const pathname = usePathname();
  const { user, currentWorkspace, setAuthModalOpen } = useAppStore();
  const visibleItems = NAV_ITEMS.filter((item) => !item.permission || !user || can(currentWorkspace, item.permission));

  return (
    <nav
      aria-label="Main"
      className="md:hidden fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <ul className={`grid ${visibleItems.length >= 6 ? "grid-cols-6" : "grid-cols-5"}`}>
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const active = item.href === "/dashboard" ? pathname === "/dashboard" : pathname?.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={(e) => {
                  // Signed out, pages that need an account ask you to sign in.
                  if (item.signIn && !user) {
                    e.preventDefault();
                    setAuthModalOpen(true);
                  }
                }}
                className={`flex flex-col items-center justify-center gap-1 h-14 text-[10px] font-medium transition ${
                  active ? "text-accent-fg" : "text-subtle hover:text-fg"
                }`}
              >
                <span className={`flex items-center justify-center w-10 h-6 rounded-full ${active ? "bg-accent-soft" : ""}`}>
                  <Icon className="w-[18px] h-[18px]" />
                </span>
                <span className="truncate max-w-full px-1">{item.short}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
