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

const LEGAL_LINKS = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
];

/**
 * The footer. It stays at the bottom of the window (`sticky`); its links
 * matter most on phones, where the sidebar is hidden. `sections` drops the
 * app links, for pages outside the dashboard such as Privacy and Terms.
 */
export function Footer({ sections = true }) {
  const { user, setAuthModalOpen } = useAppStore();

  const requireSignIn = (e) => {
    if (user) return;
    e.preventDefault();
    setAuthModalOpen(true);
  };

  return (
    <footer className="md:sticky md:bottom-0 z-20 border-t border-line bg-surface/90 backdrop-blur-md">
      {/* A fixed height on desktop: Home sizes itself to fit above it. On
          phones it ends the page, and the tab bar has the page links. */}
      <div className="px-4 sm:px-6 lg:px-8 py-3 md:py-0 md:h-11 flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-4 text-xs text-subtle">
        <div className="flex items-center gap-2.5">
          <span className="w-5 h-5 rounded-md gradient-brand flex items-center justify-center">
            <SparklesIcon className="w-3 h-3 text-white" />
          </span>
          <span className="font-semibold text-muted">SteadyPost</span>
          <span>© {new Date().getFullYear()}</span>
          <span className="hidden lg:inline">· Social media made steady for small businesses</span>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {sections &&
            LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={link.signIn ? requireSignIn : undefined}
                className="hidden md:inline hover:text-fg transition"
              >
                {link.label}
              </Link>
            ))}
          {sections && <span className="hidden md:inline w-px h-3 bg-line" aria-hidden="true" />}
          {LEGAL_LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="hover:text-fg transition">
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
