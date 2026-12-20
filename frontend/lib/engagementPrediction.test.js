import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compactMediaUrlsForPrediction,
  formatLabel,
  formatLiftPct,
  formatSlotShort,
  predictionVsActualSummary,
  scoreTier,
} from "./engagementPrediction.js";

describe("engagementPrediction helpers (F06)", () => {
  it("maps format keys to readable labels", () => {
    assert.equal(formatLabel("carousel"), "Multi-image carousel");
    assert.equal(formatLabel("gbp_offer"), "GBP Offer");
    assert.equal(formatLabel("custom_fmt"), "custom_fmt");
  });

  it("assigns expected score tiers", () => {
    assert.equal(scoreTier(82).tone, "emerald");
    assert.equal(scoreTier(62).tone, "indigo");
    assert.equal(scoreTier(45).tone, "amber");
    assert.equal(scoreTier(25).tone, "rose");
  });

  it("formats signed lift percentages cleanly", () => {
    assert.equal(formatLiftPct(18.44), "+18.4%");
    assert.equal(formatLiftPct(-6.2), "-6.2%");
    assert.equal(formatLiftPct(0), "0%");
  });

  it("formats recommended slot summaries", () => {
    assert.equal(
      formatSlotShort({ dayLabel: "Wednesday", windowLabel: "12:00–14:00", hour: 12 }),
      "Wed 12:00–14:00"
    );
  });

  it("summarizes predicted vs actual engagement before and after metrics arrive", () => {
    const pending = predictionVsActualSummary({
      modelVersion: "f06-prior-v1",
      predictedScore: 64.2,
      actualScore: null,
    });
    assert.equal(pending.hasActual, false);
    assert.equal(pending.deltaLabel, "Awaiting post metrics");

    const evaluated = predictionVsActualSummary({
      modelVersion: "f06-ridge-v1",
      predictedScore: 64.2,
      actualScore: 78.7,
    });
    assert.equal(evaluated.hasActual, true);
    assert.equal(evaluated.delta, 14.5);
    assert.equal(evaluated.outperformed, true);
    assert.equal(evaluated.deltaLabel, "+14.5 above forecast");
  });

  it("compacts base64 data URLs to lightweight media tokens", () => {
    assert.deepEqual(
      compactMediaUrlsForPrediction([
        "data:image/png;base64,iVBORw0KGgo=",
        "data:video/mp4;base64,AAAA",
        "https://cdn.test/img.jpg",
      ]),
      ["data:image/inline", "data:video/inline", "https://cdn.test/img.jpg"]
    );
  });
});
