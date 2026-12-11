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

  return (
    <aside className="w-64 shrink-0 border-r border-slate-800/80 bg-slate-950/60 p-4 flex flex-col justify-between hidden md:flex md:sticky md:top-16 md:self-start h-[calc(100vh-4rem)] overflow-y-auto">
      <div className="space-y-6">
        <div>
          <p className="px-3 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
            Platform Menu
          </p>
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
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-md text-xs font-medium transition-all ${
                    isActive
                      ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/30"
                      : "text-slate-400 hover:bg-slate-900/80 hover:text-slate-200"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Icon className={`w-4 h-4 ${isActive ? "text-indigo-400" : "text-slate-400"}`} />
                    <span>{item.label}</span>
                  </div>
                  {item.badge && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/30 text-[10px] font-semibold text-indigo-300">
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
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-900/80 hover:text-slate-200 transition-all text-left group"
            >
              <div className="flex items-center gap-3">
                <span className="text-sm">🏢</span>
                <span className="group-hover:text-indigo-300 transition">Business Profile</span>
              </div>
              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-slate-400 group-hover:text-slate-300">
                Setup
              </span>
            </button>
            )}
          </nav>
        </div>

        {/* Connected Channels Summary Widget */}
        <div className="p-3.5 rounded-lg bg-slate-900/60 border border-slate-800/80">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-slate-300">Active Channels</span>
            <Link
              href="/dashboard/accounts"
              onClick={requireSignIn()}
              className="text-[11px] text-indigo-400 hover:text-indigo-300"
            >
              Manage
            </Link>
          </div>
          <div className="space-y-2">
            {[
              { key: "instagram", label: "Instagram", icon: InstagramIcon, color: "text-pink-400" },
              { key: "facebook", label: "Facebook", icon: FacebookIcon, color: "text-blue-500" },
              { key: "twitter", label: "Twitter / X", icon: TwitterIcon, color: "text-sky-400" },
              { key: "linkedin", label: "LinkedIn", icon: LinkedInIcon, color: "text-blue-400" },
              { key: "gbp", label: "Google Business", icon: GoogleIcon, color: "text-amber-400", altKey: "google_business" },
            ].map((ch) => {
              const Icon = ch.icon;
              const active = isConnected(ch.key) || (ch.altKey ? isConnected(ch.altKey) : false);
              return (
                <div key={ch.key} className="flex items-center justify-between text-xs text-slate-400">
                  <div className="flex items-center gap-2">
                    <Icon className={`w-3.5 h-3.5 ${ch.color}`} />
                    <span>{ch.label}</span>
                  </div>
                  <span className={`w-2 h-2 rounded-full ${active ? "bg-emerald-400" : "bg-slate-700"}`} />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* AI Publishing Status Banner */}
      <div className="p-3.5 rounded-lg bg-gradient-to-br from-indigo-950/60 to-purple-950/60 border border-indigo-800/40 text-xs">
        <div className="flex items-center gap-2 text-indigo-300 font-semibold mb-1">
          <SparklesIcon className="w-3.5 h-3.5" />
          <span>AI Engine Active</span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Cross-platform repurposing and automated caption generation enabled.
        </p>
      </div>
    </aside>
  );
}
