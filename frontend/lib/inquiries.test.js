import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildContactHref,
  formatConversionRate,
  formatCurrencyValue,
  insertLinkIntoCaption,
  normalizeTelegramUsername,
} from "./inquiries.js";

describe("inquiries helpers", () => {
  it("normalizes Telegram usernames from handles and t.me URLs", () => {
    assert.equal(normalizeTelegramUsername("@SteadyPost_Bot"), "SteadyPost_Bot");
    assert.equal(normalizeTelegramUsername("https://t.me/harare_bakery?text=hi"), "harare_bakery");
    assert.equal(normalizeTelegramUsername("http://telegram.me/my_shop/"), "my_shop");
    assert.equal(normalizeTelegramUsername("   "), "");
  });

  it("builds safe mailto, tel, and Telegram follow-up hrefs", () => {
    assert.equal(buildContactHref("email", "orders@example.com"), "mailto:orders@example.com");
    assert.equal(buildContactHref("email", "not-an-email"), null);
    assert.equal(buildContactHref("phone", "+263 77 123 4567"), "tel:+263771234567");
    assert.equal(buildContactHref("call", "123"), null);
    assert.equal(buildContactHref("telegram", "@rudo_moyo"), "https://t.me/rudo_moyo");
    assert.equal(buildContactHref("telegram", "ab"), null);
  });

  it("formats currency and conversion rates cleanly", () => {
    assert.equal(formatCurrencyValue(null), "—");
    assert.equal(formatCurrencyValue(120), "$120");
    assert.equal(formatCurrencyValue(45.5), "$45.50");
    assert.equal(formatConversionRate(3, 10), "30%");
    assert.equal(formatConversionRate(1, 0), "0%");
  });

  it("appends Smart Link URL to captions without duplicating", () => {
    const url = "http://localhost:3000/p/abc12345";
    assert.equal(insertLinkIntoCaption("Fresh loaves today!", url), `Fresh loaves today!\n\n${url}`);
    assert.equal(insertLinkIntoCaption(`Order here: ${url}`, url), `Order here: ${url}`);
    assert.equal(insertLinkIntoCaption("", url), url);
  });
});
