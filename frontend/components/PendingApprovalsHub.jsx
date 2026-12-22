"use client";

import React, { useEffect, useState } from "react";
import { api } from "../lib/apiClient";
import { useAppStore } from "../lib/store";
import { SignInPrompt } from "./SignInPrompt";
import { CheckIcon, RefreshIcon, SpinnerIcon, XIcon } from "./Icons";

export function PendingApprovalsHub() {
  const { authReady, user, addToast } = useAppStore();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState([]);
  const [workspaceCount, setWorkspaceCount] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const [commentById, setCommentById] = useState({});

  async function loadPending() {
    if (!authReady || !user) return;
    setLoading(true);
    try {
      const data = await api.approvals.listPending();
      setItems(data.items || []);
      setWorkspaceCount(data.workspaceCount || 0);
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to load pending approvals");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user]);

  async function handleAction(postId, action) {
    const comment = (commentById[postId] || "").trim();
    if (action === "request_changes" && !comment) {
      return addToast("error", "Add a comment explaining what needs to change");
    }
    setBusyId(postId);
    try {
      await api.approvals.actOnPending(postId, { action, comment });
      setItems((prev) => prev.filter((item) => item.id !== postId));
      addToast(
        "success",
        action === "approve"
          ? "Post approved"
          : action === "request_changes"
          ? "Sent back for changes"
          : "Post rejected"
      );
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to apply approval action");
    } finally {
      setBusyId(null);
    }
  }

  if (authReady && !user) {
    return (
      <SignInPrompt
        title="Pending Approvals"
        description="Sign in to review pending posts across all workspaces you own."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-fg tracking-tight">Pending Approvals</h1>
          <p className="text-xs text-muted mt-1">
            Review posts awaiting sign-off across all {workspaceCount} workspace(s) you own.
          </p>
        </div>

        <button
          type="button"
          onClick={loadPending}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface border border-line text-xs font-semibold text-fg hover:border-indigo-500/50 transition self-start"
        >
          <RefreshIcon className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {loading && items.length === 0 ? (
        <div className="p-10 rounded-2xl bg-surface border border-line flex items-center justify-center gap-2 text-xs text-muted">
          <SpinnerIcon className="w-4 h-4 animate-spin" />
          <span>Loading pending approvals...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="p-10 rounded-2xl bg-surface border border-line text-center space-y-2">
          <p className="text-sm font-semibold text-fg">All caught up</p>
          <p className="text-xs text-muted">
            No posts are currently awaiting your approval across your owned workspaces.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((post) => {
            const busy = busyId === post.id;
            return (
              <div
                key={post.id}
                className="p-4 rounded-2xl bg-surface border border-line space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 font-semibold text-accent-fg">
                      {post.workspaceName}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-canvas border border-line uppercase font-semibold text-fg">
                      {post.channel}
                    </span>
                    {post.campaignName && (
                      <span className="px-2 py-0.5 rounded bg-canvas border border-line text-muted">
                        Campaign: {post.campaignName}
                      </span>
                    )}
                    <span className="text-subtle">by {post.authorName}</span>
                  </div>
                  {post.scheduledAt && (
                    <span className="text-subtle">
                      Scheduled: {new Date(post.scheduledAt).toLocaleString()}
                    </span>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-bold text-fg">
                    {post.content?.title || "Untitled Post"}
                  </h3>
                  <p className="text-xs text-fg whitespace-pre-wrap mt-1 leading-relaxed">
                    {post.content?.body}
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-line">
                  <input
                    type="text"
                    value={commentById[post.id] || ""}
                    onChange={(e) =>
                      setCommentById((prev) => ({ ...prev, [post.id]: e.target.value }))
                    }
                    placeholder="Optional note (required for Request Changes)..."
                    className="flex-1 px-3 py-1.5 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAction(post.id, "approve")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckIcon className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAction(post.id, "request_changes")}
                      className="px-3 py-1.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs font-semibold hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      Request Changes
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAction(post.id, "reject")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <XIcon className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
