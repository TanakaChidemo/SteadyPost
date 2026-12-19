import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_VARIANT_COUNT,
  VARIANT_COUNTS,
  canAttach,
  createLabel,
  cssAspectRatio,
  defaultAspectRatio,
  describeImageError,
  imageDataUrls,
  newVariantSlots,
  secondsLeft,
} from "./aiImages.js";

describe("defaultAspectRatio", () => {
  it("is portrait when the post only goes to Instagram", () => {
    assert.equal(defaultAspectRatio(["instagram"]), "4:5");
    assert.equal(defaultAspectRatio(["Instagram", "instagram"]), "4:5");
  });
  it("is square for anything else, or nothing chosen", () => {
    assert.equal(defaultAspectRatio(["instagram", "facebook"]), "1:1");
    assert.equal(defaultAspectRatio(["facebook"]), "1:1");
    assert.equal(defaultAspectRatio([]), "1:1");
    assert.equal(defaultAspectRatio(undefined), "1:1");
  });
});

describe("cssAspectRatio", () => {
  it("turns w:h into a CSS ratio, falling back to square", () => {
    assert.equal(cssAspectRatio("4:5"), "4 / 5");
    assert.equal(cssAspectRatio("16:9"), "16 / 9");
    assert.equal(cssAspectRatio("junk"), "1 / 1");
    assert.equal(cssAspectRatio(null), "1 / 1");
  });
});

describe("imageDataUrls", () => {
  it("keeps only image data URLs", () => {
    assert.deepEqual(
      imageDataUrls(["data:image/png;base64,AA", "data:video/mp4;base64,AA", "https://x/y.jpg", null]),
      ["data:image/png;base64,AA"]
    );
    assert.deepEqual(imageDataUrls(undefined), []);
  });
});

describe("newVariantSlots", () => {
  it("makes waiting slots with keys unique to the round", () => {
    const slots = newVariantSlots(3, "r1");
    assert.deepEqual(slots, [
      { key: "r1-0", status: "waiting" },
      { key: "r1-1", status: "waiting" },
      { key: "r1-2", status: "waiting" },
    ]);
  });
});

describe("describeImageError", () => {
  it("lists the guardrail reasons and stops the round when the prompt is blocked", () => {
    const out = describeImageError({
      response: {
        status: 422,
        data: {
          code: "GUARDRAILS_BLOCKED",
          error: "This description breaks the business's brand guardrails, so no image was made.",
          guardrails: { violations: [{ message: 'Image prompt contains restricted term or claim: "StoreY".' }] },
        },
      },
    });
    assert.equal(out.blocked, true);
    assert.equal(out.stop, true);
    assert.deepEqual(out.reasons, ['Image prompt contains restricted term or claim: "StoreY".']);
  });
  it("stops on rate limits and bad requests, but not on a one-off failure", () => {
    assert.equal(describeImageError({ response: { status: 429, data: {} } }).stop, true);
    assert.equal(describeImageError({ response: { status: 400, data: { error: "Describe the image" } } }).message, "Describe the image");
    const flaky = describeImageError({ response: { status: 502, data: { error: "The image service failed" } } });
    assert.equal(flaky.stop, false);
    assert.equal(flaky.message, "The image service failed");
    assert.equal(describeImageError({ code: "ECONNABORTED" }).stop, false);
    assert.equal(describeImageError(new Error("x")).message, "Couldn't make this image. Try again.");
  });
});

describe("describeImageError: waiting for the free service", () => {
  it("says how long to wait when the image service asks for it", () => {
    const out = describeImageError({
      response: { status: 429, data: { code: "PROVIDER_RATE_LIMITED", retryAfterSeconds: 26, error: "wait" } },
    });
    assert.equal(out.retryAfterSeconds, 26);
  });
  it("doesn't wait on our own limit, or for too long", () => {
    assert.equal(describeImageError({ response: { status: 429, data: { code: "RATE_LIMITED", retryAfterSeconds: 26 } } }).retryAfterSeconds, null);
    assert.equal(describeImageError({ response: { status: 429, data: { code: "PROVIDER_RATE_LIMITED", retryAfterSeconds: 600 } } }).retryAfterSeconds, null);
    assert.equal(describeImageError({ response: { status: 429, data: { code: "PROVIDER_RATE_LIMITED" } } }).retryAfterSeconds, null);
  });
});

describe("secondsLeft", () => {
  it("rounds up and never goes below zero", () => {
    assert.equal(secondsLeft(10_500, 0), 11);
    assert.equal(secondsLeft(0, 5_000), 0);
  });
});

describe("canAttach", () => {
  it("refuses duplicates and a full post", () => {
    assert.deepEqual(canAttach(["a"], "a"), { ok: false, reason: "already" });
    assert.deepEqual(canAttach(["a", "b", "c", "d"], "e", 4), { ok: false, reason: "full" });
    assert.deepEqual(canAttach([], "a"), { ok: true, reason: null });
  });
});

describe("how many images", () => {
  it("offers 1 to 4 and makes one by default", () => {
    assert.deepEqual(VARIANT_COUNTS, [1, 2, 3, 4]);
    assert.equal(DEFAULT_VARIANT_COUNT, 1);
  });
  it("labels the Create button for one image or several", () => {
    assert.equal(createLabel(1), "Create image");
    assert.equal(createLabel(3), "Create 3 images");
  });
});

describe("describeImageError when the account can't pay or the key is refused", () => {
  it("stops the round instead of trying the remaining options", () => {
    for (const code of ["PROVIDER_NO_CREDIT", "PROVIDER_AUTH"]) {
      const out = describeImageError({ response: { status: 502, data: { code, error: "No credit" } } });
      assert.equal(out.stop, true);
      assert.equal(out.message, "No credit");
    }
  });
});
