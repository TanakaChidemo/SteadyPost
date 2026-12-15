"use client";

import React from "react";
import { FacebookIcon, InstagramIcon, TwitterIcon, LinkedInIcon, GoogleIcon } from "./Icons";
import { connectedPlatformKeys } from "../lib/platforms";

const PLATFORM_META = {
  facebook: { label: "Facebook", icon: FacebookIcon, color: "text-blue-500" },
  instagram: { label: "Instagram", icon: InstagramIcon, color: "text-pink-500" },
  twitter: { label: "Twitter / X", icon: TwitterIcon, color: "text-sky-500" },
  linkedin: { label: "LinkedIn", icon: LinkedInIcon, color: "text-blue-600 dark:text-blue-400" },
  gbp: { label: "Google Business", icon: GoogleIcon, color: "text-amber-500" },
};

/**
 * A business's connected platforms: one icon each and, in green, how many.
 * Platforms that aren't connected aren't shown; with none, nothing is shown
 * unless `emptyText` is given.
 */
export function ConnectedPlatforms({ platforms, emptyText = null, className = "" }) {
  const keys = connectedPlatformKeys(platforms);
  if (keys.length === 0) {
    return emptyText ? <span className={`text-[10px] text-subtle ${className}`}>{emptyText}</span> : null;
  }
  const names = keys.map((k) => PLATFORM_META[k].label).join(", ");
  return (
    <span
      className={`inline-flex items-center gap-1.5 ${className}`}
      title={`Connected: ${names}`}
      aria-label={`${keys.length} connected ${keys.length === 1 ? "platform" : "platforms"}: ${names}`}
    >
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {keys.map((key) => {
          const { icon: Icon, color } = PLATFORM_META[key];
          return <Icon key={key} className={`w-3.5 h-3.5 ${color}`} />;
        })}
      </span>
      <span
        aria-hidden="true"
        className="min-w-[1.125rem] h-[1.125rem] px-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold flex items-center justify-center tabular-nums"
      >
        {keys.length}
      </span>
    </span>
  );
}
