import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  hasPostContent,
  nextHourLocal,
  postSnippet,
  postThumb,
  postTime,
  postTitleFor,
  scheduleError,
  visibleItems,
} from "./postList.js";

const PHOTO = "https://res.cloudinary.com/demo/image/upload/a.jpg";
const VIDEO = "https://res.cloudinary.com/demo/video/upload/b.mp4";
const now = new Date(2026, 11, 15, 9, 30);

describe("postTitleFor", () => {
  it("uses the campaign's name, else the default title", () => {
    assert.equal(postTitleFor({ name: " Winter menu " }), "Winter menu");
    assert.equal(postTitleFor(null), "Untitled Post");
    assert.equal(postTitleFor({ name: "  " }), "Untitled Post");
  });
});

describe("hasPostContent", () => {
  it("needs text or media", () => {
    assert.equal(hasPostContent("Hello", []), true);
    assert.equal(hasPostContent("  ", [PHOTO]), true);
    assert.equal(hasPostContent(" \n ", []), false);
    assert.equal(hasPostContent("", undefined), false);
  });
});

describe("postSnippet", () => {
  it("is the text on one line, shortened", () => {
    assert.equal(postSnippet({ content: { body: "Fresh\n\nbread   today" } }), "Fresh bread today");
    const long = postSnippet({ content: { body: "a".repeat(200) } }, 20);
    assert.equal(long.length, 20);
    assert.ok(long.endsWith("…"));
  });
  it("says what a post without text holds", () => {
    assert.equal(postSnippet({ content: { body: "", mediaUrls: [PHOTO] } }), "Photo only");
    assert.equal(postSnippet({ content: { mediaUrls: [VIDEO] } }), "Video only");
    assert.equal(postSnippet({ content: { mediaUrls: [PHOTO, VIDEO] } }), "2 photos or videos");
    assert.equal(postSnippet({ content: {} }), "No text yet");
  });
});

describe("postThumb", () => {
  it("is the first photo, skipping videos", () => {
    assert.equal(postThumb({ content: { mediaUrls: [VIDEO, PHOTO] } }), PHOTO);
    assert.equal(postThumb({ content: { mediaUrls: [VIDEO] } }), null);
    assert.equal(postThumb({}), null);
  });
});

describe("postTime", () => {
  it("says when a post is scheduled for, was published or last changed", () => {
    assert.equal(
      postTime({ status: "scheduled", scheduledAt: new Date(2026, 11, 15, 18, 0) }, now),
      "For Today, 18:00"
    );
    assert.equal(postTime({ status: "published", publishedAt: new Date(2026, 11, 15, 6, 30) }, now), "Published 3h ago");
    assert.equal(postTime({ status: "draft", updatedAt: new Date(2026, 11, 13, 9, 0) }, now), "Updated 2d ago");
    assert.equal(postTime({ status: "draft" }, now), "");
  });
});

describe("visibleItems", () => {
  const items = [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}` }));
  it("shows the first few and counts the rest", () => {
    const { shown, hidden } = visibleItems(items, 3);
    assert.deepEqual(shown.map((i) => i.id), ["p1", "p2", "p3"]);
    assert.equal(hidden, 2);
  });
  it("shows everything after See more, or when there are few", () => {
    assert.equal(visibleItems(items, 3, true).shown.length, 5);
    assert.deepEqual(visibleItems(items.slice(0, 2), 3), { shown: items.slice(0, 2), hidden: 0 });
  });
  it("always shows the open or linked post", () => {
    const { shown, hidden } = visibleItems(items, 3, false, "p5");
    assert.deepEqual(shown.map((i) => i.id), ["p1", "p2", "p3", "p5"]);
    assert.equal(hidden, 1);
    assert.equal(visibleItems(items, 3, false, "p2").shown.length, 3);
  });
});

describe("scheduling", () => {
  it("suggests the next whole hour", () => {
    assert.equal(nextHourLocal(now), "2026-12-15T10:00");
    assert.equal(nextHourLocal(new Date(2026, 11, 31, 23, 10)), "2027-01-01T00:00");
  });
  it("accepts only a time in the future", () => {
    assert.equal(scheduleError("", now), "Pick a date and time");
    assert.equal(scheduleError("nonsense", now), "Pick a date and time");
    assert.equal(scheduleError("2026-12-15T09:00", now), "Pick a time in the future");
    assert.equal(scheduleError("2026-12-15T10:00", now), null);
  });
});
