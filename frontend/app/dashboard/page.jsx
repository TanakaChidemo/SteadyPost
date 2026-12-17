"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAppStore } from "../../lib/store";
import { api } from "../../lib/apiClient";
import { can } from "../../lib/roles";
import {
  STATUS_LABELS,
  dashboardStats,
  firstName,
  formatWhen,
  greeting,
  needsAttention,
  postHref,
  postLabel,
  statusTone,
  timeAgo,
} from "../../lib/dashboard";
import { PLATFORM_ORDER } from "../../lib/platforms";
import {
  InstagramIcon,
  FacebookIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
  LayersIcon,
  PlusIcon,
  SendIcon,
  ClockIcon,
  CalendarIcon,
  CheckIcon,
  AlertIcon,
} from "../../components/Icons";

const QUICK_PLATFORMS = [
  { id: "instagram", label: "Instagram", icon: InstagramIcon, color: "text-pink-500" },
  { id: "facebook", label: "Facebook", icon: FacebookIcon, color: "text-blue-500" },
  { id: "twitter", label: "Twitter / X", icon: TwitterIcon, color: "text-sky-500" },
  { id: "linkedin", label: "LinkedIn", icon: LinkedInIcon, color: "text-blue-600 dark:text-blue-400" },
  { id: "gbp", label: "Google Business", icon: GoogleIcon, color: "text-amber-500" },
];

const CHANNEL_ICONS = {
  instagram: QUICK_PLATFORMS[0],
  facebook: QUICK_PLATFORMS[1],
  twitter: QUICK_PLATFORMS[2],
  linkedin: QUICK_PLATFORMS[3],
  gbp: QUICK_PLATFORMS[4],
  google_business: QUICK_PLATFORMS[4],
};

const STAT_ICONS = { drafts: LayersIcon, awaiting: ClockIcon, scheduled: CalendarIcon, published: SendIcon };

const TONE_CLASSES = {
  neutral: "bg-surface-2 text-muted border-line",
  accent: "bg-accent-soft text-accent-fg border-accent/25",
  warning: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
  success: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
  danger: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
};

const STAT_TONES = { drafts: "neutral", awaiting: "warning", scheduled: "accent", published: "success" };

const RECENT_LIMIT = 20;

export default function DashboardOverviewPage() {
  const {
    user,
    authReady,
    token,
    currentWorkspace,
    setDrafts,
    socialAccounts,
    addToast,
    setAuthModalOpen,
  } = useAppStore();
  // Only the owner publishes; editors write in the studio and send posts for
  // approval; viewers only look (F10). Signed-out visitors see the composer
  // and are asked to sign in.
  const canPublish = !user || can(currentWorkspace, "post.publish");
  const canWrite = !user || can(currentWorkspace, "post.write");
  const canReview = Boolean(user) && can(currentWorkspace, "post.review");

  const [quickPost, setQuickPost] = useState("");
  // The platform and page a quick post goes to. Only connected platforms can
  // be picked; the first connected one is picked to start with.
  const [quickPlatform, setQuickPlatform] = useState(null);
  const [quickAccountId, setQuickAccountId] = useState(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [summary, setSummary] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(false);
  // Set after mount, so the greeting and date use the visitor's clock, not the server's.
  const [now, setNow] = useState(null);
  const loadId = useRef(0);

  useEffect(() => setNow(new Date()), []);

  // Connected pages for each platform the quick post can go to.
  const accountsByPlatform = Object.fromEntries(PLATFORM_ORDER.map((key) => [key, []]));
  for (const account of socialAccounts) {
    const key = account.platform === "google_business" ? "gbp" : account.platform;
    accountsByPlatform[key]?.push(account);
  }
  const connectedKeys = PLATFORM_ORDER.filter((key) => accountsByPlatform[key].length > 0);
  const quickAccounts = quickPlatform ? accountsByPlatform[quickPlatform] : [];

  // Keep the quick post on a connected platform and page as accounts load or change.
  useEffect(() => {
    const platform = connectedKeys.includes(quickPlatform) ? quickPlatform : connectedKeys[0] || null;
    if (platform !== quickPlatform) setQuickPlatform(platform);
    const pages = platform ? accountsByPlatform[platform] : [];
    if (!pages.some((a) => a.id === quickAccountId)) setQuickAccountId(pages[0]?.id || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socialAccounts, quickPlatform]);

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
    // Switching business while a load is running: only the latest one counts.
    const id = ++loadId.current;
    setLoading(true);
    try {
      const [nextSummary, items, draftItems] = await Promise.all([
        api.posts.summary(),
        api.posts.list(),
        api.posts.list({ status: "draft" }),
      ]);
      if (id !== loadId.current) return;
      setSummary(nextSummary);
      setPosts(items);
      setDrafts(draftItems);
    } catch (err) {
      if (id === loadId.current) addToast("error", "Couldn't load your dashboard. Try refreshing the page.");
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }

  async function handleQuickPublish() {
    if (!user) return setAuthModalOpen(true);
    if (!quickPost.trim()) return addToast("error", "Write some text to publish");
    const matchedAccount = quickAccounts.find((a) => a.id === quickAccountId);
    if (!matchedAccount) return addToast("error", "Connect a channel before publishing");
    setIsPublishing(true);
    try {
      // A business post published through /posts/:id/publish-now, so it shows
      // in the pipeline with its history and metrics (F10).
      const post = await api.posts.create({
        title: `Quick Post (${quickPlatform})`,
        body: quickPost,
        channel: matchedAccount.platform,
        socialAccountId: matchedAccount.id,
      });
      const { postId } = await api.posts.publishNow(post.id);
      const result = await api.publish.waitForResult(postId || post.id);
      if (result.status === "published") {
        addToast("success", `🚀 Published to ${matchedAccount.displayName || quickPlatform}!`);
        setQuickPost("");
      } else {
        addToast("error", `Failed to publish to ${matchedAccount.displayName || quickPlatform}: ${result.errorMessage || "Publishing did not complete"}`);
      }
      loadData();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to publish");
    } finally {
      setIsPublishing(false);
    }
  }

  const stats = dashboardStats(summary);
  const awaiting = summary?.counts?.pending_approval || 0;
  const scheduled = summary?.counts?.scheduled || 0;
  const attention = needsAttention(posts, { canReview, canPublish: Boolean(user) && canPublish });
  const recent = posts.slice(0, RECENT_LIMIT);
  const upNext = summary?.upNext || [];
  const selectedPlatform = QUICK_PLATFORMS.find((p) => p.id === quickPlatform);
  const showNumbers = Boolean(user) && summary;

  const name = user ? firstName(user.name) : "";
  const title = user
    ? `${now ? greeting(now) : "Welcome back"}${name ? `, ${name}` : ""}`
    : "Welcome to SteadyPost";

  let subtitle = "Sign in to see what's happening across your social channels.";
  if (user && summary) {
    const parts = [];
    if (awaiting) {
      parts.push(`${awaiting} ${awaiting === 1 ? "post" : "posts"} ${canReview ? "waiting for your approval" : "awaiting approval"}`);
    }
    if (scheduled) parts.push(`${scheduled} scheduled to go out`);
    subtitle = parts.length ? `${parts.join(" and ")}.` : "You're all caught up.";
  } else if (user) {
    subtitle = "Here's what's happening across your social channels.";
  }

  return (
    // On desktop the page fills exactly the space between the navbar (4rem)
    // and the footer (2.75rem), less the page padding (4rem) and their two
    // 1px borders, so it never scrolls: long lists scroll inside their
    // panels instead. Very short windows fall back to scrolling (min-h).
    <div className="animate-fade-in flex flex-col gap-5 lg:h-[calc(100dvh-10.75rem-2px)] lg:min-h-[36rem]">
      {/* Header */}
      <header className="shrink-0 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-subtle">
            {[currentWorkspace?.name, now?.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })]
              .filter(Boolean)
              .join(" · ") || "\u00a0"}
          </p>
          <h1 className="mt-0.5 text-2xl font-bold text-fg tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
        </div>

        {canWrite && (
          <Link
            href="/dashboard/campaigns"
            onClick={requireSignIn}
            className="shrink-0 self-start sm:self-auto flex items-center gap-1.5 px-4 py-2.5 rounded-lg gradient-brand text-white text-sm font-semibold shadow-sm shadow-indigo-500/25 hover:opacity-95 transition"
          >
            <PlusIcon className="w-4 h-4" />
            <span>New campaign</span>
          </Link>
        )}
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem] gap-5">
        <div className="min-w-0 min-h-0 flex flex-col gap-5">
          <section aria-label="Post counts" className="shrink-0 grid grid-cols-2 xl:grid-cols-4 gap-3">
            {stats.map((stat) => {
              const Icon = STAT_ICONS[stat.key];
              return (
                <Link
                  key={stat.key}
                  href="/dashboard/content"
                  onClick={requireSignIn}
                  className="group px-4 py-3.5 rounded-2xl bg-surface border border-line hover:border-accent/40 hover:shadow-lg hover:shadow-black/5 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted truncate">{stat.label}</span>
                    <span className={`w-7 h-7 shrink-0 rounded-lg border flex items-center justify-center ${TONE_CLASSES[STAT_TONES[stat.key]]}`}>
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2 min-w-0">
                    <span className="text-2xl font-bold text-fg tabular-nums">
                      {showNumbers ? (
                        stat.value
                      ) : user && loading ? (
                        <span className="inline-block w-8 h-6 rounded-md bg-surface-2 animate-pulse align-middle" />
                      ) : (
                        "–"
                      )}
                    </span>
                    {showNumbers && <span className="text-[11px] text-subtle truncate">{stat.hint}</span>}
                  </div>
                </Link>
              );
            })}
          </section>

          {/* Takes the height that's left; each list scrolls inside its panel. */}
          <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* To do: what needs this person, with the button that deals with it. */}
            <Card title="To do" description="Posts that need someone to act." flush fill>
              {!user ? (
                <EmptyState text="Sign in to see what needs you." />
              ) : loading && !posts.length ? (
                <SkeletonRows count={2} />
              ) : attention.length === 0 ? (
                <EmptyState icon={CheckIcon} text="You're all caught up." />
              ) : (
                <ul className="divide-y divide-line">
                  {attention.map((post) => (
                    <li key={post.id} className="flex items-center gap-3 px-5 py-3.5">
                      <span
                        className={`w-7 h-7 shrink-0 rounded-lg border flex items-center justify-center ${TONE_CLASSES[statusTone(post.status)]}`}
                      >
                        <AlertIcon className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-fg truncate">{postLabel(post, 50)}</p>
                        <p className="text-xs text-muted truncate">{post.reason}</p>
                      </div>
                      <Link
                        href={postHref(post)}
                        className="shrink-0 px-2.5 py-1 rounded-md bg-surface-2 border border-line text-xs font-semibold text-fg hover:border-accent/50 transition"
                      >
                        {post.action}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {/* Up next */}
            <Card title="Up next" description="Scheduled posts, soonest first." flush fill>
              {!user ? (
                <EmptyState text="Sign in to see your schedule." />
              ) : loading && !summary ? (
                <SkeletonRows count={2} />
              ) : upNext.length === 0 ? (
                <EmptyState icon={CalendarIcon} text="Nothing scheduled yet." />
              ) : (
                <ul className="divide-y divide-line">
                  {upNext.map((post) => (
                    <li key={post.id}>
                      <Link
                        href={postHref({ ...post, status: "scheduled" })}
                        className="flex items-start gap-3 px-5 py-3.5 hover:bg-surface-2 transition"
                      >
                        <ChannelBadge channel={post.channel} />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-accent-fg">{now ? formatWhen(post.scheduledAt, now) : ""}</p>
                          <p className="text-sm text-fg truncate">{postLabel(post, 50)}</p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* Quick post: owner only. Editors are pointed to the studio. */}
          {!canPublish && canWrite && (
            <div className="shrink-0 p-5 rounded-2xl bg-surface border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-fg">Write in the Content Studio</h2>
                <p className="mt-1 text-sm text-muted">
                  Write posts there and send them to the owner for approval. Only the owner publishes.
                </p>
              </div>
              <Link
                href="/dashboard/content"
                className="shrink-0 px-4 py-2 rounded-lg bg-accent-soft border border-accent/25 text-accent-fg text-sm font-semibold hover:border-accent/50 transition"
              >
                Open Content Studio
              </Link>
            </div>
          )}

          {canPublish && (
            <Card
              title="Quick post"
              description="A short update, published straight away."
              className="shrink-0"
              action={
                <Link href="/dashboard/content" onClick={requireSignIn} className="text-xs font-semibold text-accent-fg hover:underline">
                  Open full studio →
                </Link>
              }
            >
              <div role="radiogroup" aria-label="Platform" className="flex flex-wrap gap-2">
                {QUICK_PLATFORMS.map((p) => {
                  const Icon = p.icon;
                  const count = accountsByPlatform[p.id]?.length || 0;
                  // Signed out, nothing is connected yet but the chips still show what's possible.
                  const connected = count > 0;
                  const selected = quickPlatform === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={Boolean(user) && !connected}
                      title={
                        connected
                          ? `${p.label}: ${accountsByPlatform[p.id].map((a) => a.displayName).join(", ")}`
                          : `${p.label} isn't connected`
                      }
                      onClick={() => setQuickPlatform(p.id)}
                      className={`flex items-center gap-1.5 pl-3 pr-2 py-1.5 rounded-full border text-xs font-medium transition ${
                        selected
                          ? "bg-accent-soft border-accent/40 text-fg"
                          : connected
                            ? "bg-surface border-line text-muted hover:text-fg hover:border-subtle"
                            : "bg-surface border-line text-subtle opacity-50 cursor-not-allowed"
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${connected ? p.color : ""}`} />
                      <span className="hidden sm:inline">{p.label}</span>
                      <span
                        className={`min-w-[1.125rem] h-[1.125rem] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums ${
                          connected ? "bg-emerald-500 text-white" : "bg-surface-2 text-subtle"
                        }`}
                        aria-label={`${count} connected ${count === 1 ? "page" : "pages"}`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Several pages on one platform: choose which one. */}
              {quickAccounts.length > 1 && (
                <label className="mt-3 flex items-center gap-2 text-xs text-muted">
                  <span>Post to</span>
                  <select
                    value={quickAccountId || ""}
                    onChange={(e) => setQuickAccountId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-canvas border border-line text-fg focus:outline-none focus:border-accent"
                  >
                    {quickAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {user && connectedKeys.length === 0 && (
                <p className="mt-3 text-xs text-muted">
                  No channels connected yet.{" "}
                  <Link href="/dashboard/accounts" className="font-semibold text-accent-fg hover:underline">
                    Connect one
                  </Link>{" "}
                  to post from here.
                </p>
              )}

              <textarea
                rows={2}
                value={quickPost}
                onChange={(e) => setQuickPost(e.target.value)}
                aria-label="Post text"
                placeholder={
                  quickPlatform
                    ? `What's new? This goes to ${quickAccounts.find((a) => a.id === quickAccountId)?.displayName || selectedPlatform?.label}…`
                    : "What's new?"
                }
                className="mt-3 w-full px-4 py-2.5 rounded-xl bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 resize-none transition"
              />

              <div className="mt-2 flex items-center justify-between gap-3">
                <span className="text-xs text-subtle tabular-nums">{quickPost.length} characters</span>
                <button
                  onClick={handleQuickPublish}
                  disabled={isPublishing || (Boolean(user) && !quickAccountId)}
                  className="px-4 py-2 rounded-lg gradient-brand text-white text-sm font-semibold shadow-sm shadow-indigo-500/25 hover:opacity-95 disabled:opacity-60 transition flex items-center gap-1.5"
                >
                  <SendIcon className="w-4 h-4" />
                  <span>{isPublishing ? "Publishing…" : "Publish now"}</span>
                </button>
              </div>
            </Card>
          )}
        </div>

        {/* Recent activity: the full height of the page, scrolling on its own. */}
        <aside className="min-w-0 min-h-0">
          <Card
            fill
            title="Recent activity"
            description="The latest changes to your posts."
            action={
              user && posts.length > 0 ? (
                <Link href="/dashboard/content" className="text-xs font-semibold text-accent-fg hover:underline">
                  View all →
                </Link>
              ) : null
            }
            flush
            bodyClassName="max-h-[28rem] lg:max-h-none"
          >
            {!user ? (
              <EmptyState text="Sign in to see your posts." />
            ) : loading && !posts.length ? (
              <SkeletonRows count={5} />
            ) : recent.length === 0 ? (
              <EmptyState text="No posts yet. Write one or plan a campaign." />
            ) : (
              <ul className="divide-y divide-line">
                {recent.map((post) => (
                  <li key={post.id}>
                    <Link
                      href={postHref(post)}
                      className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2 focus:bg-surface-2 focus:outline-none transition"
                    >
                      <ChannelBadge channel={post.channel} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-fg truncate">{postLabel(post)}</p>
                        <p className="text-xs text-subtle truncate">
                          {post.authorName ? `${post.authorName} · ` : ""}
                          {now ? timeAgo(post.updatedAt, now) : ""}
                        </p>
                      </div>
                      <StatusPill status={post.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}

/**
 * A dashboard panel. `flush` drops the body padding for edge-to-edge lists;
 * `fill` makes it as tall as its slot on desktop, its body scrolling inside.
 */
function Card({ title, description, action, flush = false, fill = false, className = "", bodyClassName = "", children }) {
  return (
    <section
      className={`rounded-2xl bg-surface border border-line overflow-hidden flex flex-col ${fill ? "lg:h-full lg:min-h-0" : ""} ${className}`}
    >
      <div className={`shrink-0 flex items-start justify-between gap-3 px-5 pt-4 ${flush ? "pb-3" : "pb-3"}`}>
        <div>
          <h2 className="text-sm font-semibold text-fg">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-subtle">{description}</p>}
        </div>
        {action}
      </div>
      <div
        className={`${flush ? "border-t border-line" : "px-5 pb-4"} ${
          fill ? "lg:flex-1 lg:min-h-0 overflow-y-auto" : ""
        } ${bodyClassName}`}
      >
        {children}
      </div>
    </section>
  );
}

function StatusPill({ status }) {
  return (
    <span className={`shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-medium ${TONE_CLASSES[statusTone(status)]}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

function ChannelBadge({ channel }) {
  const platform = CHANNEL_ICONS[channel];
  const Icon = platform?.icon || LayersIcon;
  return (
    <span
      title={platform?.label || channel}
      className="w-8 h-8 shrink-0 rounded-lg bg-surface-2 border border-line flex items-center justify-center"
    >
      <Icon className={`w-4 h-4 ${platform?.color || "text-subtle"}`} />
    </span>
  );
}

function EmptyState({ text, icon: Icon }) {
  return (
    <div className="px-5 py-8 flex flex-col items-center text-center gap-2">
      {Icon && (
        <span className="w-9 h-9 rounded-full bg-surface-2 border border-line flex items-center justify-center text-subtle">
          <Icon className="w-4 h-4" />
        </span>
      )}
      <p className="text-sm text-muted">{text}</p>
    </div>
  );
}

function SkeletonRows({ count = 3 }) {
  return (
    <ul className="divide-y divide-line" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-5 py-3.5">
          <span className="w-8 h-8 rounded-lg bg-surface-2 animate-pulse" />
          <span className="flex-1 space-y-1.5">
            <span className="block h-3 w-2/3 rounded bg-surface-2 animate-pulse" />
            <span className="block h-2.5 w-1/3 rounded bg-surface-2 animate-pulse" />
          </span>
        </li>
      ))}
    </ul>
  );
}
