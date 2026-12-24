process.env.TELEGRAM_BOT_TOKEN = "test-bot-token";
process.env.TELEGRAM_WEBHOOK_SECRET = "test_webhook_secret";
process.env.TELEGRAM_BOT_USERNAME = "steadypost_test_bot";
// Anything that gets past the fetch stub below fails here instead of reaching Telegram.
process.env.TELEGRAM_API_BASE = "http://127.0.0.1:9";

const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const linkCodeModel = require("../src/models/telegramLinkCode.model");
const actionPromptModel = require("../src/models/actionPrompt.model");
const actionPrompts = require("../src/services/notifier/actionPrompts.service");
const notifier = require("../src/services/notifier");
const { REPLIES } = require("../src/services/telegram/bot");
const { WEBHOOK_PATH } = require("../src/services/telegram/webhook.service");

jest.setTimeout(30000);

/**
 * F11 (#24.1) acceptance bar: linking and unlinking, refused codes, the
 * webhook's secret header, unlinked users, and the Notifier's buttons, which
 * every later F11 card (and #27) decides through.
 */
describe("Telegram linking, webhook and Notifier", () => {
  const userIds = [];
  const workspaceIds = [];
  let rosie, bakery, kofi, barbers, viewer;
  let nextTelegramId = Date.now();
  let sent; // what the bot would have sent: [method, payload]

  async function person(name) {
    const user = await userModel.create({ email: `tg_${name}_${Date.now()}@example.com`, name });
    userIds.push(user.id);
    return { user, token: createToken(user), telegramId: nextTelegramId++ };
  }

  async function business(owner, name) {
    const ws = await workspaceModel.create({ name, ownerId: owner.user.id });
    workspaceIds.push(ws.id);
    await membershipModel.create({ workspaceId: ws.id, userId: owner.user.id, role: "owner", status: "active" });
    return ws;
  }

  const webhook = (update, secret = process.env.TELEGRAM_WEBHOOK_SECRET) => {
    const req = request(app).post(WEBHOOK_PATH);
    if (secret !== null) req.set("X-Telegram-Bot-Api-Secret-Token", secret);
    return req.send(update);
  };

  const chatFor = (who, type = "private") => ({ id: who.telegramId, type });
  const fromFor = (who) => ({ id: who.telegramId, is_bot: false, first_name: who.user.name, username: `${who.user.name.toLowerCase()}_tg` });
  const say = (who, text, chat = chatFor(who)) =>
    webhook({ update_id: nextTelegramId++, message: { message_id: 1, from: fromFor(who), chat, text } });
  const tapButton = (who, data, messageId = 77) =>
    webhook({
      update_id: nextTelegramId++,
      callback_query: { id: `cq_${nextTelegramId++}`, from: fromFor(who), data, message: { message_id: messageId, chat: chatFor(who) } },
    });

  const startLink = (who) => request(app).post("/api/v1/telegram/link").set("Authorization", `Bearer ${who.token}`);
  const statusOf = (who) => request(app).get("/api/v1/telegram/status").set("Authorization", `Bearer ${who.token}`);
  const codeFrom = (url) => new URL(url).searchParams.get("start");

  async function link(who) {
    const res = await startLink(who);
    await say(who, `/start ${codeFrom(res.body.url)}`);
  }

  const messages = () => sent.filter(([m]) => m === "sendMessage").map(([, p]) => p);
  const answers = () => sent.filter(([m]) => m === "answerCallbackQuery").map(([, p]) => p.text);
  const lastText = () => messages().at(-1)?.text;

  beforeAll(async () => {
    sent = [];
    stubTelegram();
    await setupTestDB();
    await userModel.User.init(); // the unique index on telegramIdentity.id
    rosie = await person("Rosie");
    kofi = await person("Kofi");
    viewer = await person("Vic");
    bakery = await business(rosie, "Rosie's Bakery");
    barbers = await business(kofi, "Kofi's Barbers");
    await membershipModel.create({ workspaceId: bakery.id, userId: viewer.user.id, role: "viewer", status: "active" });
  });

  // Stands in for the Telegram Bot API for the whole file, so nothing leaves the machine.
  let telegramDown = false;
  beforeEach(() => {
    sent = [];
    telegramDown = false;
  });

  function stubTelegram() {
    jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
      const { pathname } = new URL(url);
      if (!pathname.startsWith(`/bot${process.env.TELEGRAM_BOT_TOKEN}/`)) throw new Error(`Unexpected Telegram call: ${pathname}`);
      const method = pathname.split("/").pop();
      if (telegramDown) return new Response("Bad Gateway", { status: 502 });
      sent.push([method, JSON.parse(init.body)]);
      const result = method === "sendMessage" ? { message_id: 500 + sent.length } : true;
      return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
    });
  }

  afterAll(async () => {
    jest.restoreAllMocks();
    actionPrompts.unregisterHandler("test");
    await actionPromptModel.ActionPrompt.deleteMany({ workspaceId: { $in: workspaceIds } });
    await linkCodeModel.TelegramLinkCode.deleteMany({ userId: { $in: userIds } });
    await membershipModel.Membership.deleteMany({ workspaceId: { $in: workspaceIds } });
    await workspaceModel.Workspace.deleteMany({ _id: { $in: workspaceIds } });
    await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  describe("webhook", () => {
    it("rejects a call without the secret header, and handles nothing", async () => {
      const res = await webhook({ update_id: 1, message: { from: fromFor(rosie), chat: chatFor(rosie), text: "hi" } }, null);
      expect(res.status).toBe(401);
      expect(sent).toEqual([]);
    });

    it("rejects a wrong secret", async () => {
      const res = await webhook({ update_id: 1, message: { from: fromFor(rosie), chat: chatFor(rosie), text: "hi" } }, "nope");
      expect(res.status).toBe(401);
      expect(sent).toEqual([]);
    });

    it("rejects everything when no secret is configured", async () => {
      const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
      try {
        expect((await webhook({ update_id: 1 }, secret)).status).toBe(401);
      } finally {
        process.env.TELEGRAM_WEBHOOK_SECRET = secret;
      }
    });

    it("answers 200 even when handling an update fails, so Telegram doesn't stall", async () => {
      telegramDown = true;
      expect((await say(rosie, "hello")).status).toBe(200);
    });
  });

  describe("linking", () => {
    it("needs a signed-in user", async () => {
      expect((await request(app).post("/api/v1/telegram/link")).status).toBe(401);
      expect((await request(app).get("/api/v1/telegram/status")).status).toBe(401);
    });

    it("gives a t.me link with a code that expires in 10 minutes", async () => {
      const res = await startLink(rosie);
      expect(res.status).toBe(201);
      expect(res.body.url).toMatch(/^https:\/\/t\.me\/steadypost_test_bot\?start=[A-Za-z0-9_-]{22}$/);
      const minutes = (new Date(res.body.expiresAt) - Date.now()) / 60000;
      expect(minutes).toBeGreaterThan(9);
      expect(minutes).toBeLessThanOrEqual(10);
    });

    it("links and unlinks end to end", async () => {
      expect((await statusOf(rosie)).body).toMatchObject({ configured: true, linked: false });
      await link(rosie);
      expect(lastText()).toBe(REPLIES.linked(rosie.user));
      expect(messages().at(-1).chat_id).toBe(rosie.telegramId);

      const linked = (await statusOf(rosie)).body;
      expect(linked).toMatchObject({ linked: true, username: "rosie_tg" });
      const stored = (await userModel.findById(rosie.user.id)).telegramIdentity;
      expect(stored).toMatchObject({ id: String(rosie.telegramId), chatId: String(rosie.telegramId) });

      const res = await request(app).delete("/api/v1/telegram/link").set("Authorization", `Bearer ${rosie.token}`);
      expect(res.status).toBe(200);
      expect(res.body.linked).toBe(false);
      const after = await userModel.User.findById(rosie.user.id).lean();
      expect(after.telegramIdentity.id).toBeUndefined(); // removed, so the sparse index skips it

      await say(rosie, "hello");
      expect(lastText()).toBe(REPLIES.linkFirst);
    });

    it("refuses a code that's been used", async () => {
      const code = codeFrom((await startLink(kofi)).body.url);
      await say(kofi, `/start ${code}`);
      expect(lastText()).toBe(REPLIES.linked(kofi.user));
      await say(kofi, `/start ${code}`);
      expect(lastText()).toBe(REPLIES.used);
    });

    it("refuses an expired code and links nobody", async () => {
      const who = await person("Late");
      const code = codeFrom((await startLink(who)).body.url);
      await linkCodeModel.TelegramLinkCode.updateOne({ codeHash: linkCodeModel.hashCode(code) }, { expiresAt: new Date(Date.now() - 1000) });
      await say(who, `/start ${code}`);
      expect(lastText()).toBe(REPLIES.expired);
      expect((await statusOf(who)).body.linked).toBe(false);
    });

    it("refuses a code that was never issued", async () => {
      await say(rosie, "/start not_a_real_code_at_all");
      expect(lastText()).toBe(REPLIES.invalid);
    });

    it("won't link a group chat, and the code still works in a private chat", async () => {
      const who = await person("Grace");
      const code = codeFrom((await startLink(who)).body.url);
      await say(who, `/start ${code}`, { id: -100123, type: "group" });
      expect(lastText()).toBe(REPLIES.notPrivate);
      await say(who, `/start ${code}`);
      expect(lastText()).toBe(REPLIES.linked(who.user));
    });

    it("won't link a Telegram account that's already linked to someone else", async () => {
      const who = await person("Twin");
      await link(who);
      const other = await person("Other");
      const code = codeFrom((await startLink(other)).body.url);
      await say({ ...other, telegramId: who.telegramId }, `/start ${code}`);
      expect(lastText()).toBe(REPLIES.taken);
      expect((await statusOf(other)).body.linked).toBe(false);
      expect((await statusOf(who)).body.linked).toBe(true);
    });

    it("says when Telegram isn't set up on the server", async () => {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      delete process.env.TELEGRAM_BOT_TOKEN;
      try {
        const res = await startLink(rosie);
        expect(res.status).toBe(503);
        expect(res.body.code).toBe("TELEGRAM_NOT_CONFIGURED");
        expect((await statusOf(rosie)).body.configured).toBe(false);
      } finally {
        process.env.TELEGRAM_BOT_TOKEN = token;
      }
    });
  });

  describe("when Telegram is down", () => {
    it("answers 502, not 500, if the bot's username can't be fetched", async () => {
      const username = process.env.TELEGRAM_BOT_USERNAME;
      delete process.env.TELEGRAM_BOT_USERNAME; // so startLink has to ask Telegram (getMe)
      telegramDown = true;
      try {
        const res = await startLink(rosie);
        expect(res.status).toBe(502);
        expect(res.body.code).toBe("TELEGRAM_UNAVAILABLE");
      } finally {
        process.env.TELEGRAM_BOT_USERNAME = username;
      }
    });
  });

  it("deletes action prompts 30 days after they expire", () => {
    const ttl = actionPromptModel.ActionPrompt.schema.indexes().find(([key]) => key.expiresAt === 1);
    expect(ttl?.[1].expireAfterSeconds).toBe(30 * 24 * 60 * 60);
  });

  describe("an unlinked Telegram user", () => {
    const stranger = { user: { name: "Stranger" }, telegramId: 999000111 };

    it("gets 'link your account first' for a message, and nothing else", async () => {
      await say(stranger, "what's new?");
      expect(sent).toEqual([["sendMessage", expect.objectContaining({ chat_id: stranger.telegramId, text: REPLIES.linkFirst })]]);
    });

    it("gets 'link your account first' for a button tap, and the button does nothing", async () => {
      const handle = jest.fn();
      actionPrompts.registerHandler("test", { actions: { yes: "opportunity.respond" }, handle });
      const { tokens } = await actionPrompts.issue({ workspaceId: bakery.id, userId: rosie.user.id, kind: "test", actions: ["yes"] });
      await tapButton(stranger, `p:${tokens[0]}`);
      expect(sent).toEqual([["answerCallbackQuery", expect.objectContaining({ text: REPLIES.linkFirst })]]);
      expect(handle).not.toHaveBeenCalled();
    });
  });

  describe("Notifier and buttons", () => {
    let handle;

    beforeAll(async () => {
      await link(rosie);
      await link(viewer);
    });

    beforeEach(() => {
      handle = jest.fn(async ({ action, workspace }) => ({ text: `${action} for ${workspace.name}` }));
      actionPrompts.registerHandler("test", {
        actions: { approve: "post.review", skip: "opportunity.respond" },
        handle,
      });
    });

    const nudge = (who = rosie, ws = bakery, extra = {}) =>
      notifier.send(
        who.user.id,
        { workspaceId: ws.id, text: "Valentine's Day is in 5 days.", kind: "test", ref: "opp_123", ...extra },
        [
          { label: "Approve", action: "approve" },
          { label: "Skip", action: "skip" },
          { label: "Edit", url: "https://app.example.com/edit" },
        ]
      );

    const buttonsSent = () => messages().at(-1).reply_markup.inline_keyboard.flat();
    const dataOf = (label) => buttonsSent().find((b) => b.text === label).callback_data;

    it("opens every message with the business's name", async () => {
      expect(await nudge()).toMatchObject({ sent: true, channel: "telegram" });
      expect(lastText()).toBe("Rosie's Bakery\n\nValentine's Day is in 5 days.");
      expect(messages().at(-1).chat_id).toBe(String(rosie.telegramId));
    });

    it("puts only a short token in each button, never ids", async () => {
      const { promptId } = await nudge();
      for (const label of ["Approve", "Skip"]) {
        const data = dataOf(label);
        expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
        expect(data).toMatch(/^p:[A-Za-z0-9_-]{22}$/);
        for (const id of [bakery.id, rosie.user.id, "opp_123", promptId]) expect(data).not.toContain(id);
      }
      expect(buttonsSent().find((b) => b.text === "Edit")).toEqual({ text: "Edit", url: "https://app.example.com/edit" });
    });

    it("decides once: the tapped button acts, and the message's other buttons stop working", async () => {
      await nudge();
      const approve = dataOf("Approve");
      const skip = dataOf("Skip");

      await tapButton(rosie, approve);
      expect(handle).toHaveBeenCalledTimes(1);
      expect(handle.mock.calls[0][0]).toMatchObject({ action: "approve", prompt: { ref: "opp_123", workspaceId: bakery.id } });
      expect(answers().at(-1)).toBe("approve for Rosie's Bakery");
      expect(sent.some(([m]) => m === "editMessageReplyMarkup")).toBe(true);

      await tapButton(rosie, approve);
      await tapButton(rosie, skip);
      expect(handle).toHaveBeenCalledTimes(1);
      expect(answers().slice(-2)).toEqual(["Already done.", "Already done."]);
    });

    it("decides once when two taps arrive together", async () => {
      await nudge();
      const approve = dataOf("Approve");
      const skip = dataOf("Skip");
      await Promise.all([tapButton(rosie, approve), tapButton(rosie, skip), tapButton(rosie, approve)]);
      expect(handle).toHaveBeenCalledTimes(1);
    });

    it("refuses a tap from someone it wasn't sent to", async () => {
      await nudge();
      await tapButton(kofi, dataOf("Approve"));
      expect(handle).not.toHaveBeenCalled();
      expect(answers().at(-1)).toBe("This message was sent to someone else.");
    });

    it("can't act on another business: the token decides the workspace, and a member of another business is refused", async () => {
      await nudge();
      const approve = dataOf("Approve");
      // Rosie leaves the bakery but runs another business: the bakery's button is dead for her.
      await business(rosie, "Rosie's Second Shop");
      await membershipModel.deleteOne({ workspaceId: bakery.id, userId: rosie.user.id });
      try {
        await tapButton(rosie, approve);
        expect(handle).not.toHaveBeenCalled();
        expect(answers().at(-1)).toBe("You're no longer on this team.");
      } finally {
        await membershipModel.create({ workspaceId: bakery.id, userId: rosie.user.id, role: "owner", status: "active" });
      }

      // Back on the team, the same token still acts on the bakery, whatever else she runs.
      await tapButton(rosie, approve);
      expect(handle.mock.calls[0][0].workspace.id).toBe(bakery.id);
    });

    it("refuses an expired button", async () => {
      await nudge(rosie, bakery, { expiresAt: new Date(Date.now() + 60_000) });
      const approve = dataOf("Approve");
      await actionPromptModel.ActionPrompt.updateMany({ workspaceId: bakery.id, usedAt: null }, { expiresAt: new Date(Date.now() - 1000) });
      await tapButton(rosie, approve);
      expect(handle).not.toHaveBeenCalled();
      expect(answers().at(-1)).toMatch(/expired/);
    });

    it("re-checks the role when tapped", async () => {
      await nudge();
      const approve = dataOf("Approve");
      await membershipModel.Membership.updateOne({ workspaceId: bakery.id, userId: rosie.user.id }, { role: "editor" });
      try {
        await tapButton(rosie, approve);
        expect(handle).not.toHaveBeenCalled();
        expect(answers().at(-1)).toMatch(/role/);
      } finally {
        await membershipModel.Membership.updateOne({ workspaceId: bakery.id, userId: rosie.user.id }, { role: "owner" });
      }
      // The refusal didn't use the button up.
      await tapButton(rosie, approve);
      expect(handle).toHaveBeenCalledTimes(1);
    });

    it("gives the buttons back when the decision fails", async () => {
      handle.mockRejectedValueOnce(Object.assign(new Error("Post was changed"), { status: 409, code: "STALE" }));
      await nudge();
      const approve = dataOf("Approve");
      await tapButton(rosie, approve);
      expect(answers().at(-1)).toBe("Post was changed");
      await tapButton(rosie, approve);
      expect(handle).toHaveBeenCalledTimes(2);
      expect(answers().at(-1)).toBe("approve for Rosie's Bakery");
    });

    it("refuses a button that isn't one of ours", async () => {
      await tapButton(rosie, "approve:opp_123");
      expect(answers().at(-1)).toBe("This button isn't valid any more.");
    });

    it("only offers buttons someone can use", async () => {
      await expect(nudge(viewer)).rejects.toMatchObject({ status: 403 });
      expect(messages()).toEqual([]);
    });

    it("only messages someone on the business's team", async () => {
      await expect(nudge(rosie, barbers)).rejects.toMatchObject({ status: 403 });
      expect(messages()).toEqual([]);
    });

    it("reports no channel for someone who hasn't linked Telegram", async () => {
      const who = await person("Unlinked");
      await membershipModel.create({ workspaceId: bakery.id, userId: who.user.id, role: "owner", status: "active" });
      expect(await nudge(who)).toEqual({ sent: false, reason: "no_channel" });
      expect(messages()).toEqual([]);
    });

    it("tells a linked user who types that it only takes taps", async () => {
      await say(rosie, "post something about croissants");
      expect(lastText()).toBe(REPLIES.tapsOnly);
    });
  });
});
