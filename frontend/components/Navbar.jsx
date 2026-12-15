"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppStore } from "../lib/store";
import { can } from "../lib/roles";
import { SparklesIcon, PlusIcon, UsersIcon } from "./Icons";
import { WorkspaceSelector } from "./WorkspaceSelector";
import { BusinessProfileModal } from "./BusinessProfileModal";
import { OnboardingWizard } from "./OnboardingWizard";
import { UserMenu } from "./UserMenu";
import { ThemeToggle } from "./ThemeToggle";

export function Navbar() {
  const onContentStudio = usePathname() === "/dashboard/content";
  const {
    user,
    setAuthModalOpen,
    setAiModalOpen,
    socialAccounts,
    currentWorkspace,
    onboarding,
    onboardingDismissed,
    openOnboarding,
  } = useAppStore();

  // Send owners and editors of a workspace that hasn't been onboarded through
  // the wizard. Viewers can't save a profile, so they're left alone.
  const workspaceId = currentWorkspace?.id || currentWorkspace?._id;
  const needsOnboarding =
    Boolean(user && workspaceId) &&
    currentWorkspace.onboardingComplete === false &&
    ["owner", "editor"].includes(currentWorkspace.role) &&
    !onboardingDismissed.includes(workspaceId);

  // The channels pill counts the active profile's channels, so it needs one that's set up.
  const hasProfile = Boolean(user && workspaceId && currentWorkspace.onboardingComplete);

  useEffect(() => {
    if (needsOnboarding && !onboarding) openOnboarding("complete");
    // Only re-check when the workspace or its status changes, not on close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsOnboarding, workspaceId]);

  return (
    <>
      <header className="sticky top-0 z-30 h-16 w-full border-b border-line bg-surface/85 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="flex items-center gap-2.5 group">
            <div className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center shadow-sm shadow-indigo-500/30">
              <SparklesIcon className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-bold text-lg text-fg tracking-tight">SteadyPost</span>
              <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-accent-soft text-accent-fg border border-accent/25">
                PRO
              </span>
            </div>
          </Link>

          {/* Workspace / Business Venture Selector */}
          {user && <WorkspaceSelector />}
        </div>

      <div className="flex items-center gap-3">
        {/* Connected Channels Pill */}
        {hasProfile && (
          <Link
            href="/dashboard/accounts"
            className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-2 border border-line text-xs font-medium text-muted hover:text-fg transition"
          >
            <div className={`w-2 h-2 rounded-full ${socialAccounts.length ? "bg-emerald-500" : "bg-subtle"}`} />
            <span>
              {socialAccounts.length} {socialAccounts.length === 1 ? "channel" : "channels"} connected
            </span>
          </Link>
        )}

        {/* AI Assistant Quick Trigger (not for viewers: every AI action writes) */}
        {user && can(currentWorkspace, "ai.use") && (
          <button
            onClick={() => setAiModalOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-accent-soft border border-accent/25 text-accent-fg hover:border-accent/60 text-xs font-semibold transition"
          >
            <SparklesIcon className="w-4 h-4" />
            <span className="hidden sm:inline">Write with AI</span>
          </button>
        )}

        {/* Create Post Action (signed out, it asks you to sign in instead; viewers can't write posts).
            Hidden in the Content Studio, where it would only link to the page you're on. */}
        {!onContentStudio && (!user || can(currentWorkspace, "post.write")) && (
        <Link
          href="/dashboard/content"
          onClick={(e) => {
            if (!user) {
              e.preventDefault();
              setAuthModalOpen(true);
            }
          }}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg gradient-brand text-white text-xs font-semibold shadow-sm shadow-indigo-500/25 hover:opacity-95 transition"
        >
          <PlusIcon className="w-4 h-4" />
          <span>New Post</span>
        </Link>
        )}

        <ThemeToggle />

        {/* User Account / Auth */}
        {user ? (
          <div className="pl-2 border-l border-line">
            <UserMenu showBusinessProfile />
          </div>
        ) : (
          <button
            onClick={() => setAuthModalOpen(true)}
            className="text-xs px-3.5 py-2 rounded-lg bg-surface-2 border border-line hover:border-subtle text-fg font-semibold transition"
          >
            Sign In
          </button>
        )}
      </div>
    </header>
    <BusinessProfileModal />
    <OnboardingWizard />
    </>
  );
}
