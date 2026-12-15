"use client";

import React from "react";
import { FacebookIcon, InstagramIcon, TwitterIcon, LinkedInIcon, GoogleIcon } from "./Icons";
import { groupAccountsByPlatform } from "../lib/platforms";

export const PLATFORM_META = {
  facebook: { label: "Facebook", icon: FacebookIcon, color: "text-blue-500" },
  instagram: { label: "Instagram", icon: InstagramIcon, color: "text-pink-500" },
  twitter: { label: "Twitter / X", icon: TwitterIcon, color: "text-sky-500" },
  linkedin: { label: "LinkedIn", icon: LinkedInIcon, color: "text-blue-600 dark:text-blue-400" },
  gbp: { label: "Google Business", icon: GoogleIcon, color: "text-amber-500" },
};

/**
 * One box per connected platform, with the number of connected pages as a
 * badge in its corner, like an app notification. Hovering or focusing a box
 * lists the pages. Platforms with nothing connected aren't shown; with none
 * at all, nothing is, unless `emptyText` is given.
 */
export function ConnectedPlatforms({ accounts, emptyText = null, size = "md", className = "" }) {
  const groups = groupAccountsByPlatform(accounts);
  if (groups.length === 0) {
    return emptyText ? <span className={`text-[10px] text-subtle ${className}`}>{emptyText}</span> : null;
  }
  const box = size === "sm" ? "w-6 h-6" : "w-7 h-7";
  const iconSize = size === "sm" ? "w-3 h-3" : "w-3.5 h-3.5";
  return (
    <ul className={`flex items-center gap-2 ${className}`} aria-label="Connected platforms">
      {groups.map(({ key, names }) => {
        const { label, icon: Icon, color } = PLATFORM_META[key];
        const pages = `${names.length} ${names.length === 1 ? "page" : "pages"}`;
        return (
          <li key={key} className="relative group">
            <span
              tabIndex={0}
              aria-label={`${label}: ${pages} connected (${names.join(", ")})`}
              className={`${box} rounded-lg bg-surface-2 border border-line flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
            >
              <Icon className={`${iconSize} ${color}`} />
            </span>
            <span
              aria-hidden="true"
              className="absolute -top-1.5 -right-1.5 min-w-[1rem] h-4 px-1 rounded-full bg-emerald-500 text-white text-[9px] font-bold leading-none flex items-center justify-center ring-2 ring-surface tabular-nums"
            >
              {names.length}
            </span>
            {/* Which pages are connected, on hover or keyboard focus. */}
            <div
              role="tooltip"
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-full mt-2 z-50 hidden group-hover:block group-focus-within:block w-max max-w-[16rem] rounded-lg border border-line bg-surface shadow-xl shadow-black/20 px-3 py-2 text-left"
            >
              <p className="text-[11px] font-semibold text-fg">
                {label} · {pages} connected
              </p>
              <ul className="mt-1 space-y-0.5">
                {names.map((name, i) => (
                  <li key={`${name}-${i}`} className="text-[11px] text-muted truncate">
                    {name}
                  </li>
                ))}
              </ul>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
