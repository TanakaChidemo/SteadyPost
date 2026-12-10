"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAppStore } from "../../lib/store";
import { api } from "../../lib/apiClient";
import { can } from "../../lib/roles";
import {
  SparklesIcon,
  InstagramIcon,
  FacebookIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
  LayersIcon,
  PlusIcon,
  ArrowUpRightIcon,
  SendIcon,
} from "../../components/Icons";

const QUICK_PLATFORMS = [
  { id: "instagram", label: "Instagram", icon: InstagramIcon, color: "text-pink-400" },
  { id: "facebook", label: "Facebook", icon: FacebookIcon, color: "text-blue-500" },
  { id: "twitter", label: "Twitter / X", icon: TwitterIcon, color: "text-sky-400" },
  { id: "linkedin", label: "LinkedIn", icon: LinkedInIcon, color: "text-blue-400" },
  { id: "gbp", label: "Google Business", icon: GoogleIcon, color: "text-amber-400" },
];

export default function DashboardOverviewPage() {
  const {
    user,
    authReady,
    token,
    currentWorkspace,
    drafts,
    setDrafts,
    socialAccounts,
    addToast,
    setAiModalOpen,
    setAuthModalOpen,
  } = useAppStore();
  // Only the owner publishes; editors write in the studio and send posts for
  // approval; viewers only look (F10). Signed-out visitors see the composer
  // and are asked to sign in.
  const canPublish = !user || can(currentWorkspace, "post.publish");
  const canWrite = !user || can(currentWorkspace, "post.write");

  const [quickPost, setQuickPost] = useState("");
  const [quickPlatform, setQuickPlatform] = useState("instagram");
  const [isPublishing, setIsPublishing] = useState(false);

  useEffect(() => {
    // Wait for auth to be resolved (token restored from localStorage) so this
    // doesn't fire before login and silently 401, leaving stats stuck at 0.
    if (authReady && user) loadData();
  }, [authReady, token, user, currentWorkspace]);

  // Signed out, links into the studio ask you to sign in instead.
  function requireSignIn(e) {
    if (user) return;
    e.preventDefault();
    setAuthModalOpen(true);
  }

  async function loadData() {
    try {
      const draftItems = await api.posts.list({ status: "draft" });
      setDrafts(draftItems);
    } catch (err) {
      // fallback
    }
  }

  const connectedChannelNames = Array.from(
    new Set(
      socialAccounts.map((a) => {
        if (a.platform === "gbp" || a.platform === "google_business") return "GBP";
        if (a.platform === "twitter") return "Twitter / X";
        if (a.platform === "linkedin") return "LinkedIn";
        return a.platform.charAt(0).toUpperCase() + a.platform.slice(1);
      })
    )
  );

  async function handleQuickPublish() {
    if (!user) return setAuthModalOpen(true);
    if (!quickPost.trim()) return addToast("error", "Write some text to publish");
    setIsPublishing(true);
    try {
      // A business post published through /posts/:id/publish-now, so it shows
      // in the pipeline with its history and metrics (F10).
      const matchedAccount = socialAccounts.find(
        (a) => a.platform === quickPlatform || (quickPlatform === "gbp" && a.platform === "google_business")
      );
      const post = await api.posts.create({
        title: `Quick Post (${quickPlatform})`,
        body: quickPost,
        channel: matchedAccount?.platform || quickPlatform,
        ...(matchedAccount ? { socialAccountId: matchedAccount.id } : {}),
      });
      const { postId } = await api.posts.publishNow(post.id);
      const result = await api.publish.waitForResult(postId || post.id);
      if (result.status === "published") {
        addToast("success", `🚀 Published to ${quickPlatform}!`);
        setQuickPost("");
      } else {
        addToast("error", `Failed to publish to ${quickPlatform}: ${result.errorMessage || "Publishing did not complete"}`);
      }
      loadData();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to publish");
    } finally {
      setIsPublishing(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Welcome Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">
            {user ? `Welcome back, ${user.name} 👋` : "Welcome to SteadyPost"}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {user
              ? "Here is what is happening across your social channels today."
              : "Sign in to see what's happening across your social channels."}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {user && canWrite && (
            <button
              onClick={() => setAiModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-purple-950/60 border border-purple-500/40 text-purple-300 text-xs font-semibold hover:border-purple-400 transition"
            >
              <SparklesIcon className="w-4 h-4 text-purple-400" />
              <span>Write with AI</span>
            </button>
          )}
          {canWrite && (
            <Link
              href="/dashboard/campaigns"
              onClick={requireSignIn}
              className="flex items-center gap-1.5 px-4 py-2 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 transition"
            >
              <PlusIcon className="w-4 h-4" />
              <span>New Campaign</span>
            </Link>
          )}
        </div>
      </div>

      {/* KPI Stats Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <span>Total Audience Reach</span>
            <span className="text-emerald-400 font-semibold flex items-center gap-0.5">
              +18.4% <ArrowUpRightIcon className="w-3 h-3" />
            </span>
          </div>
          <div className="text-2xl font-bold text-white">24,850</div>
          <p className="text-[11px] text-slate-500">Across connected networks</p>
        </div>

        <div className="p-5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <span>Drafts in Studio</span>
            <span className="text-slate-400 font-semibold">{drafts.length} total</span>
          </div>
          <div className="text-2xl font-bold text-white">{drafts.length}</div>
          <p className="text-[11px] text-slate-500">Ready for editing and review</p>
        </div>

        <div className="p-5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <span>Channels Connected</span>
            <span className="text-emerald-400 font-semibold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> 100% Synced
            </span>
          </div>
          <div className="text-2xl font-bold text-white">{socialAccounts.length} Active</div>
          <p className="text-[11px] text-slate-500">
            {connectedChannelNames.length > 0
              ? connectedChannelNames.join(", ")
              : "Instagram, Facebook, X, LinkedIn, GBP"}
          </p>
        </div>
      </div>

      {/* Quick Composer: owner only. Editors are pointed to the studio. */}
      {!canPublish && canWrite && (
        <div className="p-5 rounded-lg bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-400">
            Write posts in the Content Studio and send them to the owner for approval. Only the owner publishes.
          </p>
          <Link href="/dashboard/content" className="text-xs text-indigo-400 hover:text-indigo-300 font-semibold shrink-0">
            Open Content Studio →
          </Link>
        </div>
      )}
      {canPublish && (
      <div className="grid grid-cols-1 gap-6">
        <div className="p-5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <LayersIcon className="w-4 h-4 text-indigo-400" />
              <span>Quick Composer</span>
            </h3>
            <div className="flex items-center gap-1.5">
              {QUICK_PLATFORMS.map((p) => {
                const Icon = p.icon;
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={p.label}
                    onClick={() => setQuickPlatform(p.id)}
                    className={`p-1.5 rounded border transition ${
                      quickPlatform === p.id
                        ? `bg-slate-800 border-indigo-500/50 ${p.color}`
                        : "bg-slate-950 border-slate-800 text-slate-600 hover:text-slate-400"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                );
              })}
            </div>
          </div>

          <textarea
            rows={4}
            value={quickPost}
            onChange={(e) => setQuickPost(e.target.value)}
            placeholder={`Draft a quick update for ${quickPlatform}...`}
            className="w-full px-4 py-3 rounded-md bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 font-sans"
          />

          <div className="flex items-center justify-between pt-1">
            <Link
              href="/dashboard/content"
              onClick={requireSignIn}
              className="text-xs text-indigo-400 hover:text-indigo-300 font-semibold"
            >
              Open Full Studio with Live Preview →
            </Link>

            <div className="flex items-center gap-2">
              <button
                onClick={handleQuickPublish}
                disabled={isPublishing}
                className="px-4 py-1.5 rounded gradient-brand text-white text-xs font-semibold hover:opacity-95 transition flex items-center gap-1.5"
              >
                <SendIcon className="w-3.5 h-3.5" />
                <span>{isPublishing ? "Publishing..." : "Publish Now"}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
