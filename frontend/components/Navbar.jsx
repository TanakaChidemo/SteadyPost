"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppStore } from "../lib/store";
import { can } from "../lib/roles";
import { SparklesIcon, PlusIcon } from "./Icons";
import { WorkspaceSelector } from "./WorkspaceSelector";
import { BusinessProfileModal } from "./BusinessProfileModal";
import { OnboardingWizard } from "./OnboardingWizard";
import { UserMenu } from "./UserMenu";
import { ThemeToggle } from "./ThemeToggle";

export function Navbar() {
  // "New Post" only on Home: the Content Studio is where posts are written,
  // Campaigns has its own planner, and the other pages aren't about posting.
  const showNewPost = usePathname() === "/dashboard";
  const {
    user,
    setAuthModalOpen,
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

  useEffect(() => {
    if (needsOnboarding && !onboarding) openOnboarding("complete");
    // Only re-check when the workspace or its status changes, not on close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsOnboarding, workspaceId]);

  return (
    <>
      {/* The bar's contents share the page's width: the logo sits over the
          sidebar and everything else over the page, with the same padding. */}
      <header className="sticky top-0 z-30 w-full border-b border-line bg-surface/85 backdrop-blur-md">
        <div className="max-w-[1600px] mx-auto h-16 flex items-center">
          <div className="md:w-64 shrink-0 pl-4 pr-2 md:pr-4">
            <Link href="/dashboard" className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center shadow-sm shadow-indigo-500/30">
                <SparklesIcon className="w-5 h-5 text-white" />
              </span>
              <span className="hidden sm:inline font-bold text-lg text-fg tracking-tight">SteadyPost</span>
            </Link>
          </div>

          <div className="flex-1 min-w-0 flex items-center justify-between gap-3 px-2 sm:px-6 lg:px-8">
            {/* Workspace / Business Venture Selector */}
            <div className="min-w-0">{user && <WorkspaceSelector />}</div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {/* New Post, on Home only (signed out, it asks you to sign in instead; viewers can't write posts). */}
              {showNewPost && (!user || can(currentWorkspace, "post.write")) && (
                <Link
                  href="/dashboard/content"
                  onClick={(e) => {
                    if (!user) {
                      e.preventDefault();
                      setAuthModalOpen(true);
                    }
                  }}
                  className="flex items-center gap-1.5 h-9 px-3 sm:px-4 rounded-lg gradient-brand text-white text-xs font-semibold shadow-sm shadow-indigo-500/25 hover:opacity-95 transition"
                >
                  <PlusIcon className="w-4 h-4" />
                  <span className="hidden sm:inline">New post</span>
                </Link>
              )}

              <ThemeToggle />

              {/* User Account / Auth */}
              {user ? (
                <div className="pl-2 sm:pl-3 border-l border-line">
                  <UserMenu showBusinessProfile />
                </div>
              ) : (
                <button
                  onClick={() => setAuthModalOpen(true)}
                  className="text-xs h-9 px-3.5 rounded-lg bg-surface-2 border border-line hover:border-subtle text-fg font-semibold transition"
                >
                  Sign in
                </button>
              )}
            </div>
          </div>
        </div>
      </header>
    <BusinessProfileModal />
    <OnboardingWizard />
    </>
  );
}
