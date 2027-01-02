"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "../lib/apiClient";
import { normalizePlatformId, platformLabel } from "../lib/draftFeed";
import { canEmbed, facebookEmbedSrc, livePostLink, livePostMode, publishPhase } from "../lib/livePost";
import { FeedPostPreview } from "./FeedPostPreview";
import { metricsView } from "../lib/postMetrics";
import { predictionVsActualSummary } from "../lib/engagementPrediction";

// How long to wait for Facebook's embed to load before showing our own card.
// Privacy extensions often block the frame without any error we can see.
const EMBED_TIMEOUT_MS = 8000;
// While a post is still publishing, how often and for how long to check on it.
const PUBLISH_POLL_MS = 1000;
const PUBLISH_WAIT_MS = 60000;

function Metrics({ latestMetrics, metricsError }) {
  const view = metricsView(latestMetrics, metricsError);
  if (view.kind === "none") {
    return <span className="text-[11px] text-subtle">No metrics collected yet.</span>;
  }
  if (view.kind === "unavailable") {
    return (
      <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200 space-y-0.5">
        <div className="font-semibold">Metrics unavailable</div>
        <div className="text-amber-800/80 dark:text-amber-200/80">{view.reason}</div>
      </div>
    );
  }
  const { metrics } = view;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg font-mono">
        <span>👁️ Reach <strong className="text-fg">{metrics.reach == null ? "—" : metrics.reach}</strong></span>
        <span>❤️ Likes <strong className="text-fg">{metrics.likes == null ? "—" : metrics.likes}</strong></span>
        <span>💬 Comments <strong className="text-fg">{metrics.comments == null ? "—" : metrics.comments}</strong></span>
        <span>🔁 Shares <strong className="text-fg">{metrics.shares == null ? "—" : metrics.shares}</strong></span>
      </div>
      <span className="block text-[10px] text-subtle">
        {view.kind === "simulated" ? "Sandbox numbers, not from the platform · " : ""}
        Collected {new Date(metrics.captureTime).toLocaleString()}
      </span>
    </div>
  );
}

// The post as it appears on its platform once published (#29): Facebook's own
// embedded post where possible, otherwise our card with the real text and media.
export function PublishedPostPanel({
  postId,
  socialAccounts = [],
  canRefreshMetrics = false,
  canReadInquiries = false,
  onClose,
}) {
  const [live, setLive] = useState(null);
  const [error, setError] = useState(null);
  // "waiting" while the post is still publishing; the panel opens as soon as
  // Publish Now is clicked, before the platform has confirmed the post.
  const [waiting, setWaiting] = useState(true);
  const [preferEmbed, setPreferEmbed] = useState(false);
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const [embedFailed, setEmbedFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const started = Date.now();
    setLive(null);
    setError(null);
    setWaiting(true);
    setPreferEmbed(false);
    setEmbedLoaded(false);
    setEmbedFailed(false);

    const fail = (message) => {
      if (cancelled) return;
      setWaiting(false);
      setError(message);
    };

    async function check() {
      try {
        const status = await api.publish.getStatus(postId);
        if (cancelled) return;
        const phase = publishPhase(status?.status);
        if (phase === "failed") return fail(status.errorMessage || "Publishing failed.");
        if (phase === "waiting") {
          if (Date.now() - started > PUBLISH_WAIT_MS) {
            return fail("Still publishing after a minute. Check its status in the publishing pipeline.");
          }
          timer = setTimeout(check, PUBLISH_POLL_MS);
          return;
        }
        const data = await api.posts.live(postId);
        if (cancelled) return;
        setWaiting(false);
        setLive(data);
      } catch (err) {
        fail(err.response?.data?.error || err.message || "Could not load the post");
      }
    }

    check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [postId]);

  const mode = livePostMode(live, { preferEmbed, embedFailed });

  useEffect(() => {
    if (mode !== "embed" || embedLoaded) return undefined;
    const timer = setTimeout(() => setEmbedFailed(true), EMBED_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [mode, embedLoaded]);

  async function refreshMetrics() {
    setRefreshing(true);
    try {
      const data = await api.posts.refreshMetrics(postId);
      setLive((prev) => ({
        ...prev,
        latestMetrics: data.latestMetrics,
        latestPrediction: data.latestPrediction ?? prev?.latestPrediction ?? null,
        metricsError: data.metricsError,
      }));
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Could not refresh metrics");
    } finally {
      setRefreshing(false);
    }
  }

  const platform = normalizePlatformId(live?.channel);
  const account = socialAccounts.find((a) => a.id === live?.socialAccountId);
  const link = livePostLink(live);

  return (
    <div className="p-4 rounded-2xl bg-surface border border-line space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-fg whitespace-nowrap">
          Published post{live ? ` · ${platformLabel(platform)}` : ""}
        </h2>
        <div className="flex items-center gap-3 whitespace-nowrap">
          {link && (
            <a
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-semibold text-accent-fg hover:text-accent-fg"
            >
              {link.label} ↗
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] font-semibold text-muted hover:text-fg"
          >
            Back to draft view
          </button>
        </div>
      </div>

      {error && (
        <div className="p-2 rounded bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-700 dark:text-rose-300">{error}</div>
      )}

      {!live && !error && (
        <div className="rounded-md bg-canvas border border-line py-10 text-center text-xs text-subtle animate-pulse">
          {waiting ? "Publishing… the post will appear here as soon as it's live." : "Loading the published post…"}
        </div>
      )}

      {mode === "simulated" && (
        <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-700 dark:text-amber-300">
          Simulated publish: this went through the sandbox, so there is no real post to show. Here is how it would look.
        </div>
      )}

      {mode === "embed" && (
        <div className="rounded-md bg-white overflow-hidden flex justify-center">
          <iframe
            key={live.permalinkUrl}
            src={facebookEmbedSrc(live.permalinkUrl)}
            title={`Facebook post by ${account?.displayName || "your Page"}`}
            width="500"
            height="560"
            className="w-full max-w-[500px] border-0"
            scrolling="no"
            allow="encrypted-media; clipboard-write; web-share"
            onLoad={() => setEmbedLoaded(true)}
          />
        </div>
      )}

      {(mode === "card" || mode === "simulated") && (
        <div className="rounded-md bg-canvas border border-line p-4 space-y-2">
          {mode === "card" && embedFailed && (
            <p className="text-[11px] text-subtle">
              Facebook&apos;s embed didn&apos;t load (it may be blocked by a browser extension). Showing the
              post&apos;s content instead.
            </p>
          )}
          <FeedPostPreview
            platform={platform}
            accountName={account?.displayName}
            body={live.content?.body}
            mediaUrls={live.content?.mediaUrls}
          />
        </div>
      )}

      {canEmbed(live) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-subtle">
            {mode === "embed"
              ? "Shown by Facebook. Says \"no longer available\"? Facebook hides posts from apps in Development mode."
              : "This is the post's content as published."}
          </span>
          <button
            type="button"
            onClick={() => {
              setEmbedLoaded(false);
              setEmbedFailed(false);
              setPreferEmbed(mode !== "embed");
            }}
            className="font-semibold text-accent-fg hover:text-accent-fg"
          >
            {mode === "embed" ? "Show post content" : "Show Facebook's embed"}
          </button>
        </div>
      )}

      {live && (
        <div className="space-y-2 pt-1">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <Metrics latestMetrics={live.latestMetrics} metricsError={live.metricsError} />
            </div>
            {canRefreshMetrics && (
              <button
                type="button"
                onClick={refreshMetrics}
                disabled={refreshing}
                className="px-2.5 py-1 rounded bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-accent-fg text-[11px] font-semibold transition self-start sm:self-auto disabled:opacity-60"
              >
                {refreshing ? "Collecting…" : "Refresh metrics"}
              </button>
            )}
          </div>
          {live.smartLink && (
            <div className="p-2.5 rounded-lg bg-canvas border border-line space-y-1.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-fg">Smart Link Conversions (F25)</span>
                <div className="flex items-center gap-2.5">
                  <a
                    href={`${live.smartLink.url}?preview=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-accent-fg hover:underline"
                  >
                    Preview landing page ↗
                  </a>
                  {canReadInquiries && (
                    <Link
                      href={`/dashboard/inquiries?postId=${encodeURIComponent(postId)}`}
                      className="font-semibold text-accent-fg hover:underline"
                    >
                      Inquiries →
                    </Link>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-muted">
                <span>Clicks <strong className="text-fg">{live.smartLink.clickCount || 0}</strong></span>
                <span>Form leads <strong className="text-fg">{live.smartLink.formSubmissionCount || 0}</strong></span>
                <span>Telegram/Call <strong className="text-fg">{live.smartLink.actionClickCount || 0}</strong></span>
              </div>
            </div>
          )}
          {(() => {
            const forecast = predictionVsActualSummary(live.latestPrediction);
            if (!forecast) return null;
            return (
              <div className="p-2 rounded bg-canvas border border-line flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2">
                  <span aria-hidden="true">📈</span>
                  <span className="font-semibold text-fg">F06 Forecast vs. Actual</span>
                  <span className="text-[10px] font-mono text-muted">{forecast.modelVersion}</span>
                </div>
                <div className="flex items-center gap-3 font-mono">
                  <span className="text-muted">
                    Predicted: <strong className="text-fg">{forecast.predicted}</strong>
                  </span>
                  {forecast.hasActual && (
                    <span className="text-muted">
                      Actual: <strong className="text-fg">{forecast.actual}</strong>
                    </span>
                  )}
                  <span
                    className={`font-semibold ${
                      !forecast.hasActual
                        ? "text-subtle"
                        : forecast.outperformed
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    {forecast.deltaLabel}
                  </span>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
