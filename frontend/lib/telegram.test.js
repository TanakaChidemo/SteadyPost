import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { telegramView, telegramHandle } from "./telegram.js";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const link = (minutesLeft) => ({
  url: "https://t.me/steadypost_bot?start=abc",
  expiresAt: new Date(NOW + minutesLeft * 60000).toISOString(),
});

describe("telegramView", () => {
  it("waits for the status", () => {
    assert.deepEqual(telegramView(null, null, NOW), { kind: "loading" });
  });

  it("offers a retry when the status couldn't be fetched, rather than saying there's no bot", () => {
    assert.deepEqual(telegramView({ failed: true }, null, NOW), { kind: "error" });
    assert.deepEqual(telegramView({ failed: true }, link(5), NOW), { kind: "error" });
  });

  it("says when the server has no bot", () => {
    assert.deepEqual(telegramView({ configured: false, linked: false }, null, NOW), { kind: "unavailable" });
  });

  it("shows a linked account, even if the bot was switched off since", () => {
    const status = { configured: false, linked: true, username: "rosie", linkedAt: "2026-12-20T09:00:00Z" };
    assert.deepEqual(telegramView(status, null, NOW), { kind: "linked", username: "rosie", since: "2026-12-20T09:00:00Z" });
  });

  it("waits on a link that still works, and says when it ran out", () => {
    const status = { configured: true, linked: false };
    assert.equal(telegramView(status, link(5), NOW).kind, "waiting");
    assert.deepEqual(telegramView(status, link(-1), NOW), { kind: "unlinked", expired: true });
    assert.deepEqual(telegramView(status, null, NOW), { kind: "unlinked", expired: false });
  });

  it("linking wins over a link that's still out", () => {
    assert.equal(telegramView({ configured: true, linked: true }, link(5), NOW).kind, "linked");
  });
});

describe("telegramHandle", () => {
  it("names the account", () => {
    assert.equal(telegramHandle("rosie"), "@rosie");
    assert.equal(telegramHandle(null), "your Telegram account");
  });
});
