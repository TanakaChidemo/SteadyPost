// Helpers for the Content Studio's short post lists (pipeline and drafts).
import { formatWhen, timeAgo } from "./dashboard.js";
import { isVideoUrl } from "./draftFeed.js";

/** The title saved on a post: its campaign's name, else the default. */
export const UNTITLED = "Untitled Post";
export function postTitleFor(campaign) {
  return campaign?.name?.trim() || UNTITLED;
}

/** A post has something to publish: text, a photo or video, or both. */
export function hasPostContent(body, mediaUrls = []) {
  return Boolean(String(body || "").trim()) || (mediaUrls || []).length > 0;
}

/** One line of a post's text for a list row, or what it holds when it has none. */
export function postSnippet(post, max = 90) {
  const body = String(post?.content?.body || "").replace(/\s+/g, " ").trim();
  if (body) return body.length > max ? `${body.slice(0, max - 1).trimEnd()}…` : body;
  const media = post?.content?.mediaUrls || [];
  if (media.length === 0) return "No text yet";
  const videos = media.filter(isVideoUrl).length;
  if (videos === media.length) return videos === 1 ? "Video only" : `${videos} videos`;
  return media.length === 1 ? "Photo only" : `${media.length} photos or videos`;
}

/** The first photo of a post, for a row's thumbnail; null when it has none. */
export function postThumb(post) {
  return (post?.content?.mediaUrls || []).find((url) => !isVideoUrl(url)) || null;
}

/** When a row's post was scheduled, published or last changed. */
export function postTime(post, now = new Date()) {
  if (post?.status === "scheduled" && post.scheduledAt) return `For ${formatWhen(post.scheduledAt, now)}`;
  if (post?.status === "published" && post.publishedAt) return `Published ${timeAgo(post.publishedAt, now)}`;
  const at = post?.updatedAt || post?.createdAt;
  return at ? `Updated ${timeAgo(at, now)}` : "";
}

/**
 * The first `limit` items, or all of them once "See more" is pressed. An item
 * whose id is `keepId` (an open or linked post) is always shown.
 */
export function visibleItems(items = [], limit = 3, showAll = false, keepId = null) {
  if (showAll || items.length <= limit) return { shown: items, hidden: 0 };
  const shown = items.slice(0, limit);
  const kept = keepId && !shown.some((i) => i.id === keepId) && items.find((i) => i.id === keepId);
  if (kept) shown.push(kept);
  return { shown, hidden: items.length - shown.length };
}

/** A datetime-local value for the next whole hour, the schedule's starting suggestion. */
export function nextHourLocal(now = new Date()) {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Why a picked publish time can't be used, or null when it can. */
export function scheduleError(value, now = new Date()) {
  if (!value) return "Pick a date and time";
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return "Pick a date and time";
  if (ts <= now.getTime()) return "Pick a time in the future";
  return null;
}
