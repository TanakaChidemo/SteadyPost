import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  dashboardStats,
  firstName,
  formatWhen,
  greeting,
  needsAttention,
  postLabel,
  statusTone,
  timeAgo,
} from "./dashboard.js";

const at = (h, m = 0) => new Date(2026, 11, 15, h, m);

describe("greeting", () => {
  it("follows the time of day", () => {
    assert.equal(greeting(at(4)), "Good evening");
    assert.equal(greeting(at(5)), "Good morning");
    assert.equal(greeting(at(11, 59)), "Good morning");
    assert.equal(greeting(at(12)), "Good afternoon");
    assert.equal(greeting(at(18)), "Good evening");
  });
});

describe("firstName", () => {
  it("takes the first word and softens all-capital names", () => {
    assert.equal(firstName("CHIDEMO TANAKA F"), "Chidemo");
    assert.equal(firstName("Rosie Baker"), "Rosie");
    assert.equal(firstName("deShawn"), "deShawn");
    assert.equal(firstName("  "), "");
    assert.equal(firstName(undefined), "");
    assert.equal(firstName("J"), "J");
  });
});

describe("dashboardStats", () => {
  it("counts drafts with posts sent back for changes", () => {
    const stats = dashboardStats({
      counts: { draft: 2, changes_requested: 1, pending_approval: 3, scheduled: 4, published: 9 },
      publishedLast30Days: 5,
    });
    assert.deepEqual(
      stats.map((s) => [s.key, s.value]),
      [["drafts", 3], ["awaiting", 3], ["scheduled", 4], ["published", 9]]
    );
    assert.equal(stats[3].hint, "5 in the last 30 days");
  });

  it("shows zeros when there's nothing yet", () => {
    assert.deepEqual(dashboardStats(null).map((s) => s.value), [0, 0, 0, 0]);
  });
});

describe("statusTone", () => {
  it("groups statuses into colours", () => {
    assert.equal(statusTone("published"), "success");
    assert.equal(statusTone("scheduled"), "accent");
    assert.equal(statusTone("pending_approval"), "warning");
    assert.equal(statusTone("failed"), "danger");
    assert.equal(statusTone("draft"), "neutral");
  });
});

describe("needsAttention", () => {
  const posts = [
    { id: "a", status: "failed", updatedAt: "2026-12-10T10:00:00Z" },
    { id: "b", status: "pending_approval", updatedAt: "2026-12-14T10:00:00Z" },
    { id: "c", status: "changes_requested", updatedAt: "2026-12-12T10:00:00Z" },
    { id: "d", status: "approved", updatedAt: "2026-12-13T10:00:00Z" },
    { id: "e", status: "draft", updatedAt: "2026-12-15T10:00:00Z" },
  ];

  it("shows the owner everything to act on, newest first", () => {
    const items = needsAttention(posts, { canReview: true, canPublish: true });
    assert.deepEqual(items.map((p) => p.id), ["b", "d", "c", "a"]);
    assert.equal(items[0].reason, "Waiting for your approval");
    assert.equal(items[0].action, "Review");
    assert.equal(items[1].action, "Publish");
    assert.equal(items[3].action, "Retry");
  });

  it("leaves approvals and publishing out for an editor", () => {
    assert.deepEqual(needsAttention(posts).map((p) => p.id), ["c", "a"]);
  });

  it("keeps to the limit", () => {
    assert.equal(needsAttention(posts, { canReview: true, canPublish: true, limit: 2 }).length, 2);
  });
});

describe("formatWhen", () => {
  const now = at(9);
  it("names today and tomorrow", () => {
    assert.equal(formatWhen(at(14, 30), now), "Today, 14:30");
    assert.equal(formatWhen(new Date(2026, 11, 16, 8, 5), now), "Tomorrow, 08:05");
  });
  it("gives the date further out", () => {
    assert.equal(formatWhen(new Date(2026, 11, 18, 10, 0), now), "Fri 18 Dec, 10:00");
  });
  it("is empty for a bad date", () => {
    assert.equal(formatWhen("nope", now), "");
  });
});

describe("timeAgo", () => {
  const now = at(12);
  it("counts back in friendly steps", () => {
    assert.equal(timeAgo(new Date(2026, 11, 15, 11, 59, 30), now), "just now");
    assert.equal(timeAgo(at(11, 55), now), "5m ago");
    assert.equal(timeAgo(at(9), now), "3h ago");
    assert.equal(timeAgo(new Date(2026, 11, 13, 12), now), "2d ago");
    assert.equal(timeAgo(new Date(2026, 10, 1, 12), now), "1 Nov");
  });
});

describe("postLabel", () => {
  it("uses the title when the post has a real one", () => {
    assert.equal(postLabel({ content: { title: "Sourdough Saturday", body: "Fresh bread" } }), "Sourdough Saturday");
  });
  it("uses the text for default or quick-post titles", () => {
    assert.equal(postLabel({ content: { title: "Untitled Post", body: "Fresh bread" } }), "Fresh bread");
    assert.equal(postLabel({ content: { title: "Quick Post (facebook)", body: "Hot rolls" } }), "Hot rolls");
    assert.equal(postLabel({ title: "Untitled Post", body: "From summary" }), "From summary");
  });
  it("shortens long text", () => {
    const label = postLabel({ content: { title: "", body: "a".repeat(100) } }, 10);
    assert.equal(label, "aaaaaaaaa…");
  });
});

import { postHref } from "./dashboard.js";

describe("postHref", () => {
  it("opens drafts in the editor and other posts in the pipeline", () => {
    assert.equal(postHref({ id: "post_1", status: "draft" }), "/dashboard/content?draftId=post_1");
    assert.equal(postHref({ id: "post_2", status: "pending_approval" }), "/dashboard/content?postId=post_2");
    assert.equal(postHref({ id: "post_3", status: "published" }), "/dashboard/content?postId=post_3");
  });
  it("falls back to the studio without an id", () => {
    assert.equal(postHref({}), "/dashboard/content");
    assert.equal(postHref(null), "/dashboard/content");
  });
});
