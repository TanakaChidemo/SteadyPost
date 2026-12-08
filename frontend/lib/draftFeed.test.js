import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  draftContent,
  draftId,
  draftTargets,
  feedFor,
  feedPlatforms,
  gbpPreview,
  initials,
  isVideoUrl,
  normalizePlatformId,
  platformLabel,
  safeMediaIndex,
} from "./draftFeed.js";

const ACCOUNTS = [
  { id: "acc_ig", platform: "instagram", displayName: "tide_pool_cafe" },
  { id: "acc_fb1", platform: "facebook", displayName: "Tide Pool Cafe" },
  { id: "acc_fb2", platform: "Facebook", displayName: "Tide Pool Catering" },
  { id: "acc_x", platform: "x", displayName: "tidepool" },
  { id: "acc_gbp", platform: "google_business", displayName: "Tide Pool, Main St" },
];

describe("normalizePlatformId / platformLabel", () => {
  it("maps aliases and casing to the studio's ids", () => {
    assert.equal(normalizePlatformId("Google_Business"), "gbp");
    assert.equal(normalizePlatformId("google"), "gbp");
    assert.equal(normalizePlatformId(" X "), "twitter");
    assert.equal(normalizePlatformId("Facebook"), "facebook");
    assert.equal(normalizePlatformId(undefined), "");
  });

  it("labels platforms explicitly rather than capitalising ids", () => {
    assert.equal(platformLabel("gbp"), "GBP");
    assert.equal(platformLabel("linkedin"), "LinkedIn");
    assert.equal(platformLabel("x"), "Twitter / X");
  });
});

describe("isVideoUrl", () => {
  it("recognises video data URLs", () => {
    assert.equal(isVideoUrl("data:video/mp4;base64,AAA"), true);
    assert.equal(isVideoUrl("data:image/png;base64,AAA"), false);
  });

  it("is false for anything that is not a string", () => {
    assert.equal(isVideoUrl(undefined), false);
    assert.equal(isVideoUrl(null), false);
    assert.equal(isVideoUrl({ url: "data:video" }), false);
  });
});

describe("safeMediaIndex", () => {
  it("keeps an index that still exists", () => {
    assert.equal(safeMediaIndex(1, 2), 1);
  });

  it("falls back to the first item when media was removed", () => {
    assert.equal(safeMediaIndex(2, 2), 0);
    assert.equal(safeMediaIndex(-1, 2), 0);
    assert.equal(safeMediaIndex(0, 0), 0);
    assert.equal(safeMediaIndex(undefined, 3), 0);
  });
});

describe("draftId / draftContent", () => {
  it("prefers id over _id", () => {
    assert.equal(draftId({ id: "post_1", _id: "post_old" }), "post_1");
    assert.equal(draftId({ _id: "post_2" }), "post_2");
  });

  it("reads text and media from content, with fallbacks", () => {
    assert.deepEqual(
      draftContent({ content: { title: "Launch", body: "Hi", mediaUrls: ["a.png"] } }),
      { title: "Launch", body: "Hi", mediaUrls: ["a.png"] }
    );
    assert.deepEqual(draftContent({ title: "flat fields are ignored" }), {
      title: "Untitled post",
      body: "",
      mediaUrls: [],
    });
  });
});

describe("draftTargets", () => {
  it("uses the draft's connected target accounts", () => {
    const draft = { channel: "facebook", targetAccountIds: ["acc_fb2", "acc_x", "acc_gone"] };
    assert.deepEqual(draftTargets(draft, ACCOUNTS), [
      { platform: "facebook", account: ACCOUNTS[2] },
      { platform: "twitter", account: ACCOUNTS[3] },
    ]);
  });

  it("falls back to socialAccountId when no target is connected", () => {
    const draft = { channel: "facebook", targetAccountIds: ["acc_gone"], socialAccountId: "acc_fb2" };
    assert.deepEqual(draftTargets(draft, ACCOUNTS), [{ platform: "facebook", account: ACCOUNTS[2] }]);
  });

  it("falls back to the first connected account on the channel", () => {
    const draft = { channel: "google_business", targetAccountIds: [] };
    assert.deepEqual(draftTargets(draft, ACCOUNTS), [{ platform: "gbp", account: ACCOUNTS[4] }]);
  });

  it("still shows a draft under its channel when nothing is connected", () => {
    assert.deepEqual(draftTargets({ channel: "linkedin" }, ACCOUNTS), [{ platform: "linkedin", account: null }]);
    assert.deepEqual(draftTargets({ channel: "linkedin" }), [{ platform: "linkedin", account: null }]);
  });

  it("does not put a draft under platforms it doesn't target", () => {
    const draft = { channel: "twitter", targetAccountIds: ["acc_x"] };
    assert.deepEqual(
      draftTargets(draft, ACCOUNTS).map((t) => t.platform),
      ["twitter"]
    );
  });
});

describe("feedPlatforms / feedFor", () => {
  const drafts = [
    { id: "p1", channel: "facebook", targetAccountIds: ["acc_fb2"] },
    { id: "p2", channel: "x", socialAccountId: "acc_x" },
    { id: "p3", channel: "instagram", targetAccountIds: ["acc_ig", "acc_fb1"] },
  ];

  it("lists the targeted platforms in switcher order", () => {
    assert.deepEqual(feedPlatforms(drafts, ACCOUNTS), ["instagram", "facebook", "twitter"]);
    assert.deepEqual(feedPlatforms([], ACCOUNTS), []);
    assert.deepEqual(feedPlatforms(), []);
  });

  it("pairs each draft with the account it targets on that platform", () => {
    const feed = feedFor("facebook", drafts, ACCOUNTS);
    assert.deepEqual(
      feed.map(({ draft, account }) => [draft.id, account.displayName]),
      [
        ["p1", "Tide Pool Catering"],
        ["p3", "Tide Pool Cafe"],
      ]
    );
  });
});

describe("initials", () => {
  it("takes up to two initials from the display name", () => {
    assert.equal(initials("Tide Pool Cafe"), "TP");
    assert.equal(initials("tide_pool_cafe"), "TP");
    assert.equal(initials("tidepool"), "TI");
    assert.equal(initials(""), "");
    assert.equal(initials(undefined), "");
  });
});

describe("gbpPreview", () => {
  it("is null without saved options", () => {
    assert.equal(gbpPreview(undefined), null);
  });

  it("reads nested event, offer and call-to-action fields", () => {
    assert.deepEqual(
      gbpPreview({
        topicType: "EVENT",
        event: { title: "Open day", schedule: { startDate: { year: 2026, month: 12, day: 1 }, endDate: "2026-12-02" } },
        offer: { couponCode: "SAVE10" },
        callToAction: { actionType: "BOOK" },
      }),
      {
        topicType: "EVENT",
        eventTitle: "Open day",
        startDate: "2026-12-01",
        endDate: "2026-12-02",
        couponCode: "SAVE10",
        redeemUrl: "",
        terms: "",
        ctaAction: "BOOK",
      }
    );
  });
});
