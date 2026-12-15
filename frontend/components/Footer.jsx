"use client";

import React from "react";
import Link from "next/link";
import { useAppStore } from "../lib/store";
import { SparklesIcon } from "./Icons";

const LINKS = [
  { href: "/dashboard", label: "Home" },
  { href: "/dashboard/campaigns", label: "Campaigns", signIn: true },
  { href: "/dashboard/content", label: "Content Studio", signIn: true },
  { href: "/dashboard/accounts", label: "Social Accounts", signIn: true },
  { href: "/dashboard/team", label: "Team", signIn: true },
];

/**
 * The dashboard footer. Its links matter most on phones, where the sidebar
 * is hidden.
 */
export function Footer() {
  const { user, setAuthModalOpen } = useAppStore();

  const requireSignIn = (e) => {
    if (user) return;
    e.preventDefault();
    setAuthModalOpen(true);
  };

  return (
    <footer className="border-t border-line bg-surface/60">
      <div className="px-4 sm:px-6 lg:px-8 py-5 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-subtle">
        <div className="flex items-center gap-2.5">
          <span className="w-6 h-6 rounded-lg gradient-brand flex items-center justify-center">
            <SparklesIcon className="w-3.5 h-3.5 text-white" />
          </span>
          <span className="font-semibold text-muted">SteadyPost</span>
          <span>© {new Date().getFullYear()}</span>
          <span className="hidden sm:inline">· Social media made steady for small businesses</span>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={link.signIn ? requireSignIn : undefined}
              className="hover:text-fg transition"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
