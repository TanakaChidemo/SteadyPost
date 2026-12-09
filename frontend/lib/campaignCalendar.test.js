import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCalendarDays,
  groupPostsByDay,
  computeCampaignProgress,
  getDefaultDateRange,
} from "./campaignCalendar.js";

test("getDefaultDateRange returns a 7-day inclusive range starting tomorrow", () => {
  const base = new Date(2026, 11, 8, 10, 0, 0); // Dec 8, 2026
  const { startDate, endDate } = getDefaultDateRange(7, base);
  assert.equal(startDate, "2026-12-09");
  assert.equal(endDate, "2026-12-15");
});

test("buildCalendarDays returns full 7-day week rows covering the campaign range", () => {
  const days = buildCalendarDays("2026-12-09T09:00:00.000Z", "2026-12-15T23:59:59.000Z", []);
  assert.equal(days.length % 7, 0);
  assert.ok(days.length >= 7);
  const inRange = days.filter((d) => d.inCampaignRange);
  assert.ok(inRange.length >= 7);
});

test("groupPostsByDay groups scheduled posts chronologically and separates unscheduled posts", () => {
  const posts = [
    { id: "p2", scheduledAt: "2026-12-10T17:00:00.000Z" },
    { id: "p3", scheduledAt: null },
    { id: "p1", scheduledAt: "2026-12-10T09:00:00.000Z" },
    { id: "p4", scheduledAt: "2026-12-12T12:00:00.000Z" },
  ];
  const { byDay, unscheduled } = groupPostsByDay(posts);
  assert.equal(unscheduled.length, 1);
  assert.equal(unscheduled[0].id, "p3");

  const allGrouped = Object.values(byDay).flat();
  assert.equal(allGrouped.length, 3);
  assert.equal(allGrouped[0].id, "p1");
  assert.equal(allGrouped[1].id, "p2");
  assert.equal(allGrouped[2].id, "p4");
});

test("computeCampaignProgress computes approved/scheduled/published percentage", () => {
  assert.equal(computeCampaignProgress({ total: 0 }), 0);
  assert.equal(
    computeCampaignProgress({ total: 5, draft: 2, pending_approval: 1, approved: 1, scheduled: 1, published: 0 }),
    40
  );
  assert.equal(
    computeCampaignProgress({ total: 4, approved: 1, scheduled: 2, published: 1 }),
    100
  );
});
