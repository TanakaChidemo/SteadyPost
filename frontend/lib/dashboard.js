// What the dashboard overview shows, worked out from GET /posts/summary and
// the posts list.

/** "Good morning" / "Good afternoon" / "Good evening" for the local time. */
export function greeting(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

/** The first word of a name; one typed in capitals is shown as "Chidemo", not "CHIDEMO". */
export function firstName(name) {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  if (first.length > 1 && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return first.charAt(0) + first.slice(1).toLowerCase();
  }
  return first;
}

/**
 * The four stat cards. Drafts include posts sent back with changes requested,
 * since they're with the writer again.
 */
export function dashboardStats(summary) {
  const counts = summary?.counts || {};
  const n = (status) => counts[status] || 0;
  const published30 = summary?.publishedLast30Days || 0;
  return [
    { key: "drafts", label: "Drafts", value: n("draft") + n("changes_requested"), hint: "Being written" },
    { key: "awaiting", label: "Awaiting approval", value: n("pending_approval"), hint: "Sent to the owner" },
    { key: "scheduled", label: "Scheduled", value: n("scheduled"), hint: "Queued to go out" },
    {
      key: "published",
      label: "Published",
      value: n("published"),
      hint: `${published30} in the last 30 days`,
    },
  ];
}

export const STATUS_LABELS = {
  draft: "Draft",
  pending_approval: "Awaiting approval",
  changes_requested: "Changes requested",
  approved: "Approved",
  scheduled: "Scheduled",
  publishing: "Publishing",
  published: "Published",
  failed: "Failed",
  rejected: "Rejected",
};

/** Colour family for a status pill: one of neutral, accent, warning, success, danger. */
export function statusTone(status) {
  switch (status) {
    case "published":
      return "success";
    case "approved":
    case "scheduled":
    case "publishing":
      return "accent";
    case "pending_approval":
    case "changes_requested":
      return "warning";
    case "failed":
    case "rejected":
      return "danger";
    default:
      return "neutral";
  }
}

// Why a post is on the to-do list, and the button that deals with it.
const TODO = {
  failed: { reason: "Didn't publish", action: "Retry" },
  changes_requested: { reason: "Changes requested", action: "Revise" },
  pending_approval: { reason: "Waiting for your approval", action: "Review" },
  approved: { reason: "Approved, ready to publish", action: "Publish" },
};

/**
 * Posts someone should act on, newest first. Approval and publishing items
 * only appear for people who can act on them.
 */
export function needsAttention(posts, { canReview = false, canPublish = false, limit = 5 } = {}) {
  const wanted = new Set(["failed", "changes_requested"]);
  if (canReview) wanted.add("pending_approval");
  if (canPublish) wanted.add("approved");
  return (posts || [])
    .filter((p) => wanted.has(p.status))
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
    .slice(0, limit)
    .map((p) => ({ ...p, ...TODO[p.status] }));
}

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "Today, 10:00", "Tomorrow, 18:30" or "Thu 17 Dec, 10:00" in local time. */
export function formatWhen(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (sameDay(date, now)) return `Today, ${time}`;
  if (sameDay(date, tomorrow)) return `Tomorrow, ${time}`;
  const day = date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${time}`;
}

/** "just now", "5m ago", "3h ago", "2d ago", then a date. */
export function timeAgo(value, now = new Date()) {
  const date = new Date(value);
  const seconds = Math.round((now - date) / 1000);
  if (Number.isNaN(seconds)) return "";
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** A post's title, or the start of its text when it only has the default title. */
export function postLabel(post, max = 70) {
  const title = post?.content?.title ?? post?.title;
  const body = (post?.content?.body ?? post?.body ?? "").trim();
  const useBody = (!title || title === "Untitled Post" || /^Quick Post \(/.test(title)) && body;
  const text = useBody ? body : title || "Untitled post";
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Where a post opens in the Content Studio: a draft opens in the editor, any
 * other post is found in the publishing pipeline.
 */
export function postHref(post) {
  if (!post?.id) return "/dashboard/content";
  const id = encodeURIComponent(post.id);
  return post.status === "draft" ? `/dashboard/content?draftId=${id}` : `/dashboard/content?postId=${id}`;
}
