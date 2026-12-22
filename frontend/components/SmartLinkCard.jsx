"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "../lib/apiClient";
import { SMART_LINK_MODES } from "../lib/inquiries";
import { LinkIcon, ArrowUpRightIcon, CheckIcon } from "./Icons";

/**
 * Displays and configures a post's Smart Link (F25) inside the Content Studio.
 * Every saved post automatically gets a Smart Link regardless of channel.
 */
export function SmartLinkCard({
  postId,
  postStatus = "draft",
  initialSmartLink = null,
  canManage = false,
  canReadInquiries = false,
  hasGbpSelected = false,
  onInsertIntoCaption,
  onUseAsGbpCta,
  onToast,
}) {
  const [link, setLink] = useState(initialSmartLink);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  const [mode, setMode] = useState(initialSmartLink?.mode || "form");
  const [ctaLabel, setCtaLabel] = useState(initialSmartLink?.ctaLabel || "");
  const [actionTarget, setActionTarget] = useState(initialSmartLink?.actionTarget || "");
  const [destinationUrl, setDestinationUrl] = useState(initialSmartLink?.destinationUrl || "");
  const [enabled, setEnabled] = useState(initialSmartLink?.enabled !== false);

  useEffect(() => {
    if (!postId) {
      setLink(null);
      return;
    }
    let active = true;
    setLoading(true);
    api.smartLinks
      .getForPost(postId)
      .then((res) => {
        if (!active) return;
        setLink(res);
        setMode(res.mode || "form");
        setCtaLabel(res.ctaLabel || "");
        setActionTarget(res.actionTarget || "");
        setDestinationUrl(res.destinationUrl || "");
        setEnabled(res.enabled !== false);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [postId]);

  if (!postId) {
    return (
      <div className="p-3 rounded-lg bg-canvas/70 border border-line text-[11px] text-muted flex items-center gap-2">
        <LinkIcon className="w-3.5 h-3.5 text-accent-fg shrink-0" />
        <span>
          Save this draft to get its <strong>Smart Link</strong> — a hosted inquiry, order &amp; Telegram lead page tracked automatically.
        </span>
      </div>
    );
  }

  async function copyUrl() {
    if (!link?.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      onToast?.("success", "Smart link copied");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast?.("error", "Could not copy link");
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.smartLinks.updateForPost(postId, {
        mode,
        ctaLabel,
        actionTarget,
        ...(mode === "redirect" ? { destinationUrl } : {}),
        enabled,
      });
      setLink(updated);
      setEditing(false);
      onToast?.("success", "Smart link settings updated");
    } catch (err) {
      onToast?.("error", err.response?.data?.error || "Could not update smart link");
    } finally {
      setSaving(false);
    }
  }

  const modeLabel = SMART_LINK_MODES.find((m) => m.id === (link?.mode || "form"))?.label || "Inquiry & order form";

  return (
    <div className="p-3 rounded-lg bg-canvas/70 border border-line space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <LinkIcon className="w-3.5 h-3.5 text-accent-fg shrink-0" />
          <span className="text-xs font-semibold text-fg">Smart Link &amp; Lead Capture</span>
          <span className="px-1.5 py-0.5 rounded bg-accent-soft text-[10px] font-semibold text-accent-fg">
            {modeLabel}
          </span>
          {link?.enabled === false && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              Paused
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          {link && (
            <span className="text-subtle font-mono">
              {link.clickCount || 0} clicks · {link.totalConversions || 0} leads
            </span>
          )}
          {canManage && link && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="font-semibold text-accent-fg hover:underline"
            >
              {editing ? "Close" : "Configure"}
            </button>
          )}
        </div>
      </div>

      {loading && !link ? (
        <div className="h-7 rounded bg-surface-2 animate-pulse" />
      ) : link ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 rounded bg-surface border border-line text-[11px] text-fg font-mono">
              {link.url}
            </code>
            <button
              type="button"
              onClick={copyUrl}
              className="px-2.5 py-1.5 rounded bg-surface border border-line hover:border-accent/50 text-[11px] font-semibold text-fg transition flex items-center gap-1"
            >
              {copied ? <CheckIcon className="w-3 h-3 text-emerald-500" /> : null}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
            {postStatus === "published" ? (
              <a
                href={`${link.url}?preview=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded bg-surface border border-line hover:border-accent/50 text-[11px] font-semibold text-accent-fg transition flex items-center gap-0.5"
              >
                <span>Preview</span>
                <ArrowUpRightIcon className="w-3 h-3" />
              </a>
            ) : (
              <span
                title="Public landing page becomes reachable once this post is published"
                className="px-2.5 py-1.5 rounded bg-surface-2 border border-line text-[11px] font-medium text-subtle"
              >
                Live on publish
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {onInsertIntoCaption && (
              <button
                type="button"
                onClick={() => onInsertIntoCaption(link.url)}
                className="px-2 py-1 rounded bg-indigo-600/15 hover:bg-indigo-600/25 border border-indigo-500/30 text-accent-fg font-semibold transition"
              >
                + Insert link into caption
              </button>
            )}
            {hasGbpSelected && onUseAsGbpCta && (
              <button
                type="button"
                onClick={() => onUseAsGbpCta(link.url)}
                className="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 font-semibold transition"
              >
                Use as GBP CTA URL
              </button>
            )}
            {canReadInquiries && (link.inquiryCount > 0 || link.totalConversions > 0) && (
              <Link
                href={`/dashboard/inquiries?postId=${encodeURIComponent(postId)}`}
                className="ml-auto font-semibold text-accent-fg hover:underline"
              >
                View {link.inquiryCount || link.totalConversions} inquiries →
              </Link>
            )}
          </div>

          {editing && canManage && (
            <form onSubmit={handleSave} className="pt-2.5 mt-1 border-t border-line space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-medium text-muted mb-1">Landing page mode</label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg"
                  >
                    {SMART_LINK_MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-muted mb-1">Custom heading (optional)</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={ctaLabel}
                    onChange={(e) => setCtaLabel(e.target.value)}
                    placeholder="e.g. Reserve your weekend loaf"
                    className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle"
                  />
                </div>
              </div>

              {(mode === "telegram" || mode === "call") && (
                <div>
                  <label className="block text-[10px] font-medium text-muted mb-1">
                    {mode === "telegram"
                      ? "Telegram username override (optional — defaults to Business Profile)"
                      : "Phone number override (optional — defaults to Business Profile)"}
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={actionTarget}
                    onChange={(e) => setActionTarget(e.target.value)}
                    placeholder={mode === "telegram" ? "@yourbusiness" : "+1 555 010 1234"}
                    className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle"
                  />
                </div>
              )}

              {mode === "redirect" && (
                <div>
                  <label className="block text-[10px] font-medium text-muted mb-1">Destination URL</label>
                  <input
                    type="url"
                    required
                    value={destinationUrl}
                    onChange={(e) => setDestinationUrl(e.target.value)}
                    placeholder="https://yourbusiness.com/offer"
                    className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle"
                  />
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-[11px] text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="rounded border-line"
                  />
                  <span>Link active</span>
                </label>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold disabled:opacity-60 transition"
                >
                  {saving ? "Saving…" : "Save link settings"}
                </button>
              </div>
            </form>
          )}
        </>
      ) : null}
    </div>
  );
}
