"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayersIcon,
  CalendarIcon,
  SparklesIcon,
  UsersIcon,
  InstagramIcon,
  FacebookIcon,
  TeamIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
  StoreIcon,
} from "./Icons";
import { useAppStore } from "../lib/store";
import { api } from "../lib/apiClient";
import { can } from "../lib/roles";

// `signIn`: signed out, the link asks you to sign in instead of opening the page.
const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayersIcon },
  { href: "/dashboard/campaigns", label: "Campaigns", icon: CalendarIcon, badge: "AI", signIn: true },
  { href: "/dashboard/content", label: "Content Studio", icon: SparklesIcon, badge: "AI", signIn: true },
  { href: "/dashboard/accounts", label: "Social Accounts", icon: UsersIcon, signIn: true },
  { href: "/dashboard/team", label: "Team", icon: TeamIcon, signIn: true },
];

export function Sidebar() {
  const pathname = usePathname();
  const {
    authReady,
    token,
    user,
    setAuthModalOpen,
    socialAccounts,
    setSocialAccounts,
    currentWorkspace,
    setBusinessProfileOpen,
  } = useAppStore();

  // The sidebar is mounted on every dashboard page. Re-fetches social accounts
  // when auth is ready or when the user switches to a different business venture.
  useEffect(() => {
    if (!authReady || !user) return;
    api.socialAccounts
      .list()
      .then(setSocialAccounts)
      .catch(() => {});
  }, [authReady, token, user, currentWorkspace, setSocialAccounts]);

  // Opens `action` when signed in; otherwise asks you to sign in.
  const requireSignIn = (action) => (e) => {
    if (user) return action?.(e);
    e.preventDefault();
    setAuthModalOpen(true);
  };

  const isConnected = (platform) => socialAccounts.some((a) => a.platform === platform);

  const channels = [
    { key: "instagram", label: "Instagram", icon: InstagramIcon, color: "text-pink-500" },
    { key: "facebook", label: "Facebook", icon: FacebookIcon, color: "text-blue-500" },
    { key: "twitter", label: "Twitter / X", icon: TwitterIcon, color: "text-sky-500" },
    { key: "linkedin", label: "LinkedIn", icon: LinkedInIcon, color: "text-blue-600 dark:text-blue-400" },
    { key: "gbp", label: "Google Business", icon: GoogleIcon, color: "text-amber-500", altKey: "google_business" },
  ].map((ch) => ({ ...ch, active: isConnected(ch.key) || (ch.altKey ? isConnected(ch.altKey) : false) }));
  const connectedCount = channels.filter((ch) => ch.active).length;

  const itemBase = "flex items-center justify-between px-3 py-2.5 rounded-lg text-[13px] font-medium transition-colors";
  const itemIdle = "text-muted hover:bg-surface-2 hover:text-fg";

  return (
    <aside className="w-64 shrink-0 border-r border-line bg-surface/60 p-4 flex flex-col justify-between hidden md:flex md:sticky md:top-16 md:self-start h-[calc(100vh-4rem)] overflow-y-auto">
      <div className="space-y-6">
        <div>
          <p className="px-3 text-[11px] font-semibold tracking-wider text-subtle uppercase">Menu</p>
          <nav className="mt-2 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname?.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={item.signIn ? requireSignIn() : undefined}
                  aria-current={isActive ? "page" : undefined}
                  className={`${itemBase} ${isActive ? "bg-accent-soft text-accent-fg" : itemIdle}`}
                >
                  <div className="flex items-center gap-3">
                    <Icon className={`w-4 h-4 ${isActive ? "text-accent-fg" : "text-subtle"}`} />
                    <span>{item.label}</span>
                  </div>
                  {item.badge && (
                    <span className="px-1.5 py-0.5 rounded-md bg-accent/15 text-[10px] font-semibold text-accent-fg">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}

            {/* Business Profile Trigger: only for people who can edit it */}
            {(!user || can(currentWorkspace, "profile.update")) && (
            <button
              onClick={requireSignIn(() => setBusinessProfileOpen(true))}
              className={`w-full text-left ${itemBase} ${itemIdle}`}
            >
              <div className="flex items-center gap-3">
                <StoreIcon className="w-4 h-4 text-subtle" />
                <span>Business Profile</span>
              </div>
              <span className="px-1.5 py-0.5 rounded-md bg-surface-2 border border-line text-[10px] font-semibold text-subtle">
                Setup
              </span>
            </button>
            )}
          </nav>
        </div>

        {/* Connected Channels Summary Widget */}
        <div className="p-3.5 rounded-xl bg-surface border border-line">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-fg">
              Channels <span className="text-subtle font-medium">{connectedCount}/{channels.length}</span>
            </span>
            <Link
              href="/dashboard/accounts"
              onClick={requireSignIn()}
              className="text-[11px] font-semibold text-accent-fg hover:underline"
            >
              Manage
            </Link>
          </div>
          <ul className="space-y-2">
            {channels.map((ch) => {
              const Icon = ch.icon;
              return (
                <li key={ch.key} className="flex items-center justify-between text-xs text-muted">
                  <div className="flex items-center gap-2">
                    <Icon className={`w-3.5 h-3.5 ${ch.color}`} />
                    <span className={ch.active ? "text-fg" : undefined}>{ch.label}</span>
                  </div>
                  <span
                    className={`w-2 h-2 rounded-full ${ch.active ? "bg-emerald-500" : "bg-line"}`}
                    aria-label={ch.active ? "Connected" : "Not connected"}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {/* AI Publishing Status Banner */}
      <div className="p-3.5 rounded-xl bg-accent-soft/70 border border-accent/20 text-xs">
        <div className="flex items-center gap-2 text-accent-fg font-semibold mb-1">
          <SparklesIcon className="w-3.5 h-3.5" />
          <span>AI Engine Active</span>
        </div>
        <p className="text-[11px] text-muted leading-relaxed">
          Cross-platform repurposing and automated caption generation enabled.
        </p>
      </div>
    </aside>
  );
}
