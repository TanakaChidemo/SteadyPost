import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { metricsView } from "./postMetrics.js";

const snapshot = (at, extra = {}) => ({ captureTime: at, reach: 40, likes: 3, comments: 1, shares: 0, ...extra });

describe("metricsView", () => {
  it("has nothing to show before any attempt", () => {
    assert.deepEqual(metricsView(null, null), { kind: "none" });
  });

  it("shows real and sandbox numbers, labelled", () => {
    const real = snapshot("2026-12-10T10:00:00Z");
    assert.deepEqual(metricsView(real, null), { kind: "real", metrics: real });
    const sandbox = snapshot("2026-12-10T10:00:00Z", { simulated: true });
    assert.deepEqual(metricsView(sandbox, null), { kind: "simulated", metrics: sandbox });
  });

  it("says why when the platform refused and there is no snapshot", () => {
    assert.deepEqual(metricsView(null, { reason: "Needs a permission", at: "2026-12-10T10:00:00Z" }), {
      kind: "unavailable",
      reason: "Needs a permission",
      last: null,
    });
  });

  it("prefers the newer of a refusal and a snapshot", () => {
    const older = snapshot("2026-12-10T09:00:00Z");
    const newer = snapshot("2026-12-10T11:00:00Z");
    const error = { reason: "Needs a permission", at: "2026-12-10T10:00:00Z" };
    assert.equal(metricsView(older, error).kind, "unavailable");
    assert.equal(metricsView(older, error).last, older);
    assert.equal(metricsView(newer, error).kind, "real");
  });

  it("treats a refusal without a time as current", () => {
    assert.equal(metricsView(snapshot("2026-12-10T09:00:00Z"), { reason: "x" }).kind, "unavailable");
  });
});
