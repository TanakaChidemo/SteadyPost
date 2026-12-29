process.env.TELEGRAM_BOT_TOKEN = "test-bot-token";
process.env.TELEGRAM_WEBHOOK_SECRET = "test_webhook_secret";
// Anything that gets past the fetch stub below fails here instead of reaching Telegram.
process.env.TELEGRAM_API_BASE = "http://127.0.0.1:9";
process.env.PUBLIC_APP_URL = "https://app.example.com";

// Nothing is published from here: the tests look at what would have been queued.
const mockEnqueue = jest.fn(async () => ({ id: "job" }));
jest.mock("../src/queue", () => ({ ...jest.requireActual("../src/queue"), enqueuePublishJob: (...args) => mockEnqueue(...args) }));

const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const businessProfileModel = require("../src/models/businessProfile.model");
const notificationSettingsModel = require("../src/models/notificationSettings.model");
const opportunityModel = require("../src/models/opportunity.model");
const socialAccountModel = require("../src/models/socialAccount.model");
const actionPromptModel = require("../src/models/actionPrompt.model");
const signInLinkModel = require("../src/models/signInLink.model");
const postModel = require("../src/models/post.model");
const { ApprovalEvent } = require("../src/models/approvalEvent.model");
const guardrailsService = require("../src/services/guardrails/guardrailsService");
const predictionService = require("../src/services/prediction/predictionService");
const sender = require("../src/services/opportunities/sender");
const { publishTime, reasonFor } = require("../src/services/opportunities/suggestedPost");
const { cutText } = require("../src/utils/cutText");
const { WEBHOOK_PATH } = require("../src/services/telegram/webhook.service");

jest.setTimeout(30000);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * F11 (#24.4) acceptance bar: an Editor's Approve never publishes, nothing
 * publishes without someone with post.review, a token can't act on another
 * workspace, and a reused or expired token is refused.
 */
describe("opportunity buttons", () => {
  const userIds = [];
  const workspaceIds = [];
  let rosie, eddie;
  let nextId = Date.now();
  let sent; // [method, payload] for every call the bot made
  let fail; // (method, payload) → a Response to fail with, or nothing

  async function person(name, { linked = true } = {}) {
    const telegramId = (nextId += 1);
    let user = await userModel.create({ email: `btn_${name}_${telegramId}@example.com`, name });
    userIds.push(user.id);
    if (linked) user = await userModel.linkTelegram(user.id, { id: telegramId, username: name.toLowerCase(), chatId: telegramId });
    return { user, telegramId };
  }

  async function business({ settings = {}, account = {}, recipient = rosie } = {}) {
    const ws = await workspaceModel.create({ name: "Rosie's Bakery", ownerId: rosie.user.id });
    workspaceIds.push(ws.id);
    await membershipModel.create({ workspaceId: ws.id, userId: rosie.user.id, role: "owner", status: "active" });
    await membershipModel.create({ workspaceId: ws.id, userId: eddie.user.id, role: "editor", status: "active" });
    await businessProfileModel.create({ workspaceId: ws.id, businessType: "Bakery", tone: ["friendly"] });
    await notificationSettingsModel.create({ workspaceId: ws.id, triggerWeights: { calendar_moment: 0.5 }, ...settings });
    const page = account
      ? await socialAccountModel.create({ workspaceId: ws.id, platform: "facebook", externalAccountId: `fb_${ws.id}`, displayName: "Rosie's Page", ...account })
      : null;
    return { ws, page, recipient };
  }

  /** A ready nudge with its draft, as pipeline.js leaves it. */
  async function ready(b, { channel = "facebook", body = "Fresh bread for Valentine's Day.", slot = new Date(Date.now() + DAY), ...extra } = {}) {
    const o = await opportunityModel.create({
      workspaceId: b.ws.id,
      triggerType: "calendar_moment",
      dedupeKey: `btn:${(nextId += 1)}`,
      sourceReference: { entityType: "holiday", entityId: "GB:x", snippet: "Valentine's Day, 2027-02-14 (in 5 days)" },
      status: "ready",
      sendAfter: new Date(Date.now() - 1000),
      expiresAt: new Date(Date.now() + 5 * DAY),
      targetChannel: channel,
      recipientUserId: b.recipient.user.id,
      relevanceScore: 0.6,
      draft: { body },
      scoreBreakdown: { recommendedSlot: slot },
      ...extra,
    });
    const post = await postModel.create({
      workspaceId: b.ws.id,
      authorId: rosie.user.id,
      channel,
      content: { title: "Suggested", body },
      status: "draft",
      origin: "opportunity",
    });
    await opportunityModel.Opportunity.updateOne({ _id: o.id }, { linkedDraftId: post.id });
    return { id: o.id, postId: post.id };
  }

  const opp = (o) => opportunityModel.Opportunity.findById(o.id).lean();
  const postOf = (o) => postModel.findById(o.postId);
  const weight = async (b) => (await notificationSettingsModel.findByWorkspaceId(b.ws.id)).triggerWeights.calendar_moment;
  const actionsOn = async (o) => (await ApprovalEvent.find({ postId: o.postId }).sort({ timestamp: 1 }).lean()).map((e) => [e.action, e.actorId]);

  const messages = () => sent.filter(([m]) => m === "sendMessage").map(([, p]) => p);
  const edits = () => sent.filter(([m]) => m === "editMessageText").map(([, p]) => p);
  const answers = () => sent.filter(([m]) => m === "answerCallbackQuery").map(([, p]) => p.text);
  const labels = (message) => message.reply_markup.inline_keyboard.flat().map((b) => b.text);

  /** Taps `label` on `message` (default: the last one sent) as `who`. */
  function tap(who, label, message = messages().at(-1)) {
    const button = message.reply_markup.inline_keyboard.flat().find((b) => b.text === label);
    return request(app)
      .post(WEBHOOK_PATH)
      .set("X-Telegram-Bot-Api-Secret-Token", process.env.TELEGRAM_WEBHOOK_SECRET)
      .send({
        update_id: (nextId += 1),
        callback_query: {
          id: `cq_${(nextId += 1)}`,
          from: { id: who.telegramId, is_bot: false, first_name: who.user.name },
          data: button.callback_data,
          message: { message_id: 77, chat: { id: who.telegramId, type: "private" }, text: message.text },
        },
      });
  }

  async function nudge(b, extra) {
    const o = await ready(b, extra);
    expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 1, sendFailed: 0 });
    return o;
  }

  beforeAll(async () => {
    await setupTestDB();
    await userModel.User.init();
    rosie = await person("Rosie");
    eddie = await person("Eddie");
    jest.spyOn(predictionService, "scheduleBackgroundPredictionCapture").mockImplementation(() => {});
    jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
      const { pathname } = new URL(url);
      if (!pathname.startsWith("/bottest-bot-token/")) throw new Error("offline"); // e.g. the AI tone check, which has a local fallback
      const method = pathname.split("/").pop();
      const payload = JSON.parse(init.body);
      const failure = fail?.(method, payload);
      if (failure) return failure;
      sent.push([method, payload]);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), { status: 200 });
    });
  });

  beforeEach(() => {
    sent = [];
    fail = null;
    mockEnqueue.mockClear();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    const mine = { workspaceId: { $in: workspaceIds } };
    for (const model of [
      opportunityModel.Opportunity, postModel.Post, ApprovalEvent, actionPromptModel.ActionPrompt, signInLinkModel.SignInLink,
      socialAccountModel.SocialAccount, notificationSettingsModel.NotificationSettings, businessProfileModel.BusinessProfile, membershipModel.Membership,
    ]) await model.deleteMany(mine);
    await mongoose.connection.collection("smartlinks").deleteMany(mine);
    await workspaceModel.Workspace.deleteMany({ _id: { $in: workspaceIds } });
    await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  it("are registered by the job itself, so the command-line run can send them", async () => {
    let actionPrompts;
    jest.isolateModules(() => {
      require("../src/services/opportunities/opportunityJob");
      actionPrompts = require("../src/services/notifier/actionPrompts.service");
    });
    for (const kind of Object.values(sender.KINDS)) {
      // UNKNOWN_KIND if nothing had registered it.
      await expect(actionPrompts.issue({ workspaceId: "w", userId: "u", kind, actions: ["nope"] })).rejects.toMatchObject({ code: "UNKNOWN_ACTION" });
    }
  });

  it("never cuts a message halfway through an emoji", () => {
    expect(cutText("ab🥖cd", 3)).toBe("ab");
    expect(cutText("ab🥖cd", 4)).toBe("ab🥖");
  });

  describe("sending", () => {
    it("shows the business, the draft, and where and when it would go out", async () => {
      const b = await business();
      const o = await nudge(b);
      const m = messages().at(-1);
      expect(m.chat_id).toBe(String(rosie.telegramId));
      expect(m.text.startsWith("Rosie's Bakery\n\n")).toBe(true);
      expect(m.text).toContain("Fresh bread for Valentine's Day.");
      expect(m.text).toMatch(/Approve, and it goes out on Facebook \(Rosie's Page\) on \w{3} \d+ \w+, \d\d:\d\d UTC\.$/);
      expect(labels(m)).toEqual(["Approve", "Edit", "Snooze 4 hours", "Skip", "Not relevant"]);
      expect((await opp(o)).status).toBe("sent");
      expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 0 }); // never twice
    });

    it("waits, without using up the cap, when it can't be delivered or published", async () => {
      const lonely = await person("Lonely", { linked: false });
      const unlinked = await business({ recipient: lonely });
      await membershipModel.create({ workspaceId: unlinked.ws.id, userId: lonely.user.id, role: "editor", status: "active" });
      const noAccount = await business({ account: null });
      for (const b of [unlinked, noAccount]) {
        const o = await ready(b);
        expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 0, sendFailed: 0 });
        expect((await opp(o)).status).toBe("ready");
        expect((await notificationSettingsModel.findByWorkspaceId(b.ws.id)).sendsToday).toBe(0);
      }
      expect(messages()).toEqual([]);
    });

    it("goes to the owner when the person it was made for can't respond any more", async () => {
      const b = await business({ recipient: eddie });
      await membershipModel.Membership.updateOne({ workspaceId: b.ws.id, userId: eddie.user.id }, { role: "viewer" });
      await nudge(b);
      expect(messages().at(-1).chat_id).toBe(String(rosie.telegramId));
    });

    it("isn't sent once it's been answered in the app, or its draft is being worked on or gone", async () => {
      const b = await business();
      const [answered, edited, deleted] = [await ready(b), await ready(b), await ready(b)];
      await opportunityModel.Opportunity.updateOne({ _id: answered.id }, { ownerResponse: "skipped" });
      await postModel.updateById(edited.postId, { "content.title": "Mine now" });
      await postModel.deleteOne({ _id: deleted.postId });
      expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 0 });
      expect((await opp(edited)).status).toBe("expired");
      expect((await opp(deleted)).status).toBe("expired");
    });

    it("tries again after a refusal, but not when it may have arrived", async () => {
      const b = await business();
      const o = await ready(b);
      fail = () => new Response(JSON.stringify({ ok: false, description: "Too Many Requests" }), { status: 429 });
      expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 0, sendFailed: 1 });
      expect(await opp(o)).toMatchObject({ status: "ready", sendLog: [] });

      fail = () => new Response("Bad Gateway", { status: 502 });
      expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 0, sendFailed: 1 });
      fail = null;
      expect((await opp(o)).status).toBe("sent");
      expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 0, sendFailed: 0 });
    });

    it("offers no Approve for an Instagram draft without a photo, or a draft too long to show", async () => {
      const b = await business({ account: { platform: "instagram" } });
      await nudge(b, { channel: "instagram" });
      expect(labels(messages().at(-1))).not.toContain("Approve");
      const c = await business();
      await nudge(c, { body: "Bread. ".repeat(600) });
      expect(labels(messages().at(-1))).not.toContain("Approve");
      expect(messages().at(-1).text.length).toBeLessThanOrEqual(4096);
      await nudge(await business(), { body: `${"x".repeat(sender.MAX_BODY - 1)}🥖 and more` }); // cut mid-emoji
      expect(messages().at(-1).text.isWellFormed()).toBe(true);
    });
  });

  describe("Approve", () => {
    it("by an Owner approves the post and schedules it at the recommended time", async () => {
      const b = await business();
      const slot = new Date(Date.now() + DAY);
      const o = await nudge(b, { slot });
      await tap(rosie, "Approve");

      const post = await postOf(o);
      expect(post).toMatchObject({ status: "scheduled", socialAccountId: b.page.id });
      expect(post.scheduledAt.getTime()).toBe(slot.getTime());
      expect(await actionsOn(o)).toEqual([["submit", rosie.user.id], ["approve", rosie.user.id]]);
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      const [job, { delay }] = mockEnqueue.mock.calls[0];
      expect(job).toMatchObject({ postId: o.postId, workspaceId: b.ws.id, socialAccountId: b.page.id, platform: "facebook" });
      expect(delay).toBeGreaterThan(DAY - HOUR);
      expect((await opp(o)).ownerResponse).toBe("approved");
      expect(await weight(b)).toBe(0.55);

      // The message now shows the result, with no buttons left.
      expect(edits().at(-1).text).toMatch(/Fresh bread[\s\S]+Approved\. It goes out on Facebook/);
      expect(edits().at(-1).reply_markup.inline_keyboard).toEqual([]);
    });

    it("sends it straight away if the recommended time has passed", async () => {
      const b = await business();
      await nudge(b, { slot: new Date(Date.now() - HOUR) });
      await tap(rosie, "Approve");
      expect(mockEnqueue.mock.calls[0][1].delay).toBe(0);
      expect(answers().at(-1)).toMatch(/straight away/);
    });

    it("by an Editor only submits it; the Owner is asked, and their Approve publishes", async () => {
      const b = await business({ recipient: eddie });
      const o = await nudge(b);
      expect(labels(messages().at(-1))).toContain("Send for approval");
      await tap(eddie, "Send for approval");

      expect((await postOf(o)).status).toBe("pending_approval");
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect((await opp(o)).ownerResponse).toBeNull();
      expect(await weight(b)).toBe(0.5);
      expect(answers().at(-1)).toBe("Sent to Rosie for approval.");

      const ask = messages().at(-1);
      expect(ask.chat_id).toBe(String(rosie.telegramId));
      expect(ask.text).toContain("Eddie sent you a suggested Facebook post to approve");
      await tap(rosie, "Approve", ask);
      expect((await postOf(o)).status).toBe("scheduled");
      expect(await actionsOn(o)).toEqual([["submit", eddie.user.id], ["approve", rosie.user.id]]);
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      expect((await opp(o)).ownerResponse).toBe("approved");
      expect(await weight(b)).toBe(0.55);
    });

    it("never publishes for an Owner who has become an Editor since the message", async () => {
      const b = await business();
      const o = await nudge(b);
      await membershipModel.Membership.updateOne({ workspaceId: b.ws.id, userId: rosie.user.id }, { role: "editor" });
      await tap(rosie, "Approve");
      expect((await postOf(o)).status).toBe("pending_approval");
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("lets the Owner reject what an Editor sent", async () => {
      const b = await business({ recipient: eddie });
      const o = await nudge(b);
      await tap(eddie, "Send for approval");
      await tap(rosie, "Reject");
      expect((await postOf(o)).status).toBe("rejected");
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(await weight(b)).toBe(0.5);
    });

    it("tells the Owner when the Editor has taken the post back to change it", async () => {
      const b = await business({ recipient: eddie });
      const o = await nudge(b);
      await tap(eddie, "Send for approval");
      await request(app)
        .put(`/api/v1/posts/${o.postId}`)
        .set({ Authorization: `Bearer ${createToken(eddie.user)}`, "X-Workspace-Id": b.ws.id })
        .send({ body: "Better words" });
      await tap(rosie, "Approve");
      expect(answers().at(-1)).toMatch(/changed after I sent it/);
      expect((await postOf(o)).status).toBe("draft");
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("holds the Owner's request until quiet hours end", async () => {
      const b = await business({ recipient: eddie });
      const o = await nudge(b);
      const hhmm = (t) => new Date(t).toISOString().slice(11, 16);
      await notificationSettingsModel.upsert(b.ws.id, {
        quietHours: { enabled: true, start: hhmm(Date.now() - 2 * HOUR), end: hhmm(Date.now() + 2 * HOUR), timeZone: "UTC" },
      });
      await tap(eddie, "Send for approval");
      expect(messages()).toHaveLength(1); // only Eddie's nudge
      const { approvalNudgeDue } = await opp(o);
      expect(approvalNudgeDue.getTime()).toBeGreaterThan(Date.now());
      expect(await sender.sendDueApprovals(b.ws)).toBe(0);
      expect(await sender.sendDueApprovals(b.ws, approvalNudgeDue)).toBe(1);
      expect(messages().at(-1).chat_id).toBe(String(rosie.telegramId));
      expect(await sender.sendDueApprovals(b.ws, approvalNudgeDue)).toBe(0);
    });

    it("holds a refused request that comes due again in quiet hours", async () => {
      const b = await business({ recipient: eddie });
      const o = await nudge(b);
      fail = (method, p) =>
        method === "sendMessage" && p.chat_id === String(rosie.telegramId)
          ? new Response(JSON.stringify({ ok: false, description: "Too Many Requests" }), { status: 429 })
          : null;
      await tap(eddie, "Send for approval");
      fail = null;
      const { approvalNudgeDue } = await opp(o);
      expect(approvalNudgeDue.getTime()).toBeLessThanOrEqual(Date.now()); // still due

      const hhmm = (t) => new Date(t).toISOString().slice(11, 16);
      await notificationSettingsModel.upsert(b.ws.id, {
        quietHours: { enabled: true, start: hhmm(Date.now() - 2 * HOUR), end: hhmm(Date.now() + 2 * HOUR), timeZone: "UTC" },
      });
      expect(await sender.sendDueApprovals(b.ws)).toBe(0);
      expect((await opp(o)).approvalNudgeDue).toEqual(approvalNudgeDue); // kept for later
      expect(await sender.sendDueApprovals(b.ws, new Date(Date.now() + 3 * HOUR))).toBe(1);
    });

    it("refuses one marked ignored in the app", async () => {
      const b = await business();
      const o = await nudge(b);
      await opportunityModel.Opportunity.updateOne({ _id: o.id }, { ownerResponse: "ignored" });
      await tap(rosie, "Approve");
      expect(answers().at(-1)).toMatch(/answered already/);
      expect((await postOf(o)).status).toBe("draft");
    });

    it("refuses a draft that isn't what the message showed", async () => {
      const b = await business();
      const o = await nudge(b);
      await postModel.updateById(o.postId, { "content.body": "Something else entirely" });
      await tap(rosie, "Approve");
      expect(answers().at(-1)).toMatch(/changed after I sent it/);
      expect((await postOf(o)).status).toBe("draft");
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("doesn't approve a draft that now breaks a brand rule", async () => {
      const b = await business();
      const o = await nudge(b);
      const audit = jest.spyOn(guardrailsService, "auditDraft").mockResolvedValue({ passed: false, violations: [{ message: "Banned" }] });
      try {
        await tap(rosie, "Approve");
      } finally {
        audit.mockRestore();
      }
      expect((await postOf(o)).status).toBe("pending_approval");
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect((await opp(o)).ownerResponse).toBeNull();
    });

    it("won't pretend to publish once the account is disconnected, and works again when it's back", async () => {
      const b = await business();
      const o = await nudge(b);
      await socialAccountModel.deleteOne({ _id: b.page.id });
      await tap(rosie, "Approve");
      expect(answers().at(-1)).toMatch(/isn't connected any more/);
      expect((await postOf(o)).status).toBe("draft");
      expect(edits()).toEqual([]); // the buttons stay
      await socialAccountModel.create({ workspaceId: b.ws.id, platform: "facebook", externalAccountId: b.page.externalAccountId, displayName: "Rosie's Page" });
      await tap(rosie, "Approve");
      expect((await postOf(o)).status).toBe("scheduled");
    });

    describe("only publishes to the account the message named", () => {
      const otherPage = (b) =>
        socialAccountModel.create({ workspaceId: b.ws.id, platform: "facebook", externalAccountId: `other_${b.ws.id}`, displayName: "Other Page" });

      it("when another has been connected since", async () => {
        const b = await business();
        const o = await nudge(b);
        await otherPage(b);
        await tap(rosie, "Approve");
        expect(answers().at(-1)).toMatch(/on Facebook \(Rosie's Page\)/);
        expect(await postOf(o)).toMatchObject({ status: "scheduled", socialAccountId: b.page.id });
      });

      it("when another has replaced it", async () => {
        const b = await business();
        const o = await nudge(b);
        await otherPage(b);
        await socialAccountModel.deleteOne({ _id: b.page.id });
        await tap(rosie, "Approve");
        expect(answers().at(-1)).toMatch(/isn't connected any more/);
        expect((await postOf(o)).status).toBe("draft");
        expect(mockEnqueue).not.toHaveBeenCalled();
      });

      it("on the Owner's approval request too", async () => {
        const b = await business({ recipient: eddie });
        const o = await nudge(b);
        await tap(eddie, "Send for approval");
        await otherPage(b);
        await socialAccountModel.deleteOne({ _id: b.page.id });
        await tap(rosie, "Approve");
        expect(answers().at(-1)).toMatch(/isn't connected any more/);
        expect((await postOf(o)).status).toBe("pending_approval");
        expect(mockEnqueue).not.toHaveBeenCalled();
      });
    });
  });

  describe("tokens", () => {
    it("refuses a reused token, and any other button on a decided message", async () => {
      const b = await business();
      const o = await nudge(b);
      await tap(rosie, "Skip");
      await tap(rosie, "Skip");
      await tap(rosie, "Approve");
      expect(answers()).toEqual(["Skipped.", "Already done.", "Already done."]);
      expect((await postOf(o)).status).toBe("draft");
      expect(edits()).toHaveLength(1); // the result isn't written over
    });

    it("approves once when two taps arrive together", async () => {
      const b = await business();
      const o = await nudge(b);
      await Promise.all([tap(rosie, "Approve"), tap(rosie, "Approve")]);
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      expect(await actionsOn(o)).toHaveLength(2);
    });

    it("refuses an expired token", async () => {
      const b = await business();
      const o = await nudge(b);
      await actionPromptModel.ActionPrompt.updateMany({ ref: o.id }, { expiresAt: new Date(Date.now() - 1000) });
      await tap(rosie, "Approve");
      expect(answers().at(-1)).toMatch(/expired/);
      expect((await postOf(o)).status).toBe("draft");
    });

    it("can't act on another business, even if it points at that business's opportunity", async () => {
      const mine = await business();
      const other = await business();
      const target = await ready(other);
      const o = await nudge(mine);
      await actionPromptModel.ActionPrompt.updateMany({ ref: o.id }, { ref: target.id });
      await tap(rosie, "Approve");
      expect(answers().at(-1)).toBe("This suggestion is gone.");
      expect((await postOf(target)).status).toBe("draft");
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("refuses someone who has left the team", async () => {
      const b = await business({ recipient: eddie });
      const o = await nudge(b);
      await membershipModel.deleteOne({ workspaceId: b.ws.id, userId: eddie.user.id });
      await tap(eddie, "Send for approval");
      expect(answers().at(-1)).toBe("You're no longer on this team.");
      expect((await postOf(o)).status).toBe("draft");
    });
  });

  describe("the other answers", () => {
    it("Skip is only recorded; Not relevant lowers the trigger's weight", async () => {
      const b = await business();
      const skipped = await nudge(b);
      await tap(rosie, "Skip");
      expect((await opp(skipped)).ownerResponse).toBe("skipped");
      expect(await weight(b)).toBe(0.5);
      const irrelevant = await nudge(b);
      await tap(rosie, "Not relevant");
      expect((await opp(irrelevant)).ownerResponse).toBe("not_relevant");
      expect(await weight(b)).toBe(0.4);
    });

    it("Snooze sends it again after 4 hours, counting against the cap", async () => {
      const b = await business();
      const o = await nudge(b);
      await tap(rosie, "Snooze 4 hours");
      const { snoozedUntil, ownerResponse } = await opp(o);
      expect(ownerResponse).toBe("snoozed");
      expect(Math.abs(snoozedUntil.getTime() - Date.now() - 4 * HOUR)).toBeLessThan(10_000);
      expect(await sender.sendDue(b.ws)).toMatchObject({ sent: 0 });
      expect(await sender.sendDue(b.ws, new Date(snoozedUntil.getTime() + 1000))).toMatchObject({ sent: 1 });
      expect((await opp(o)).sendLog).toHaveLength(2);
      await tap(rosie, "Approve"); // the new message's buttons work
      expect((await postOf(o)).status).toBe("scheduled");
    });

    it("Snooze never goes past the expiry, and is refused when there's no time left", async () => {
      const b = await business();
      const soon = await nudge(b, { expiresAt: new Date(Date.now() + 3 * HOUR) });
      await tap(rosie, "Snooze 4 hours");
      const after = await opp(soon);
      expect(after.snoozedUntil.getTime()).toBeLessThan(after.expiresAt.getTime());
      expect(await sender.sendDue(b.ws, after.snoozedUntil)).toMatchObject({ sent: 1 });

      const last = await nudge(b, { expiresAt: new Date(Date.now() + HOUR / 2) });
      await tap(rosie, "Snooze 4 hours");
      expect(answers().at(-1)).toMatch(/too soon to snooze/);
      expect((await opp(last)).ownerResponse).toBeNull();
    });
  });

  describe("Edit", () => {
    const redeem = (token) => request(app).post("/api/v1/auth/sign-in-link").send({ token });
    async function editLink(b) {
      const o = await nudge(b);
      await tap(rosie, "Edit");
      const [[button]] = edits().at(-1).reply_markup.inline_keyboard;
      return { o, url: new URL(button.url), token: new URL(button.url).hash.slice(1) };
    }

    it("swaps the buttons for a link that signs in once and opens the draft", async () => {
      const b = await business();
      const { o, url, token } = await editLink(b);
      expect(`${url.origin}${url.pathname}`).toBe("https://app.example.com/auth/link");
      expect((await opp(o)).ownerResponse).toBe("edited");
      expect(await weight(b)).toBe(0.5);

      const res = await redeem(token);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ workspaceId: b.ws.id, path: `/dashboard/content?draftId=${o.postId}`, user: { id: rosie.user.id } });
      const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${res.body.accessToken}`);
      expect(me.body.user.id).toBe(rosie.user.id);
      expect((await redeem(token)).status).toBe(410);
    });

    it("refuses an expired, unknown or malformed link", async () => {
      const { token } = await editLink(await business());
      await signInLinkModel.SignInLink.updateOne({ tokenHash: signInLinkModel.hashToken(token) }, { expiresAt: new Date(Date.now() - 1000) });
      for (const bad of [token, "nope", "", null, { $ne: null }]) expect((await redeem(bad)).status).toBe(410);
    });

    it("stops working once they leave the team or disconnect Telegram", async () => {
      const b = await business();
      const { token } = await editLink(b);
      await membershipModel.deleteOne({ workspaceId: b.ws.id, userId: rosie.user.id });
      expect((await redeem(token)).status).toBe(410);

      const second = await editLink(await business());
      await userModel.unlinkTelegram(rosie.user.id);
      try {
        expect((await redeem(second.token)).status).toBe(410);
      } finally {
        await userModel.linkTelegram(rosie.user.id, { id: rosie.telegramId, username: "rosie", chatId: rosie.telegramId });
      }
    });

    it("counts as approved when the edited draft is approved in the app", async () => {
      const b = await business();
      const { o } = await editLink(b);
      const res = await request(app)
        .post(`/api/v1/posts/${o.postId}/publish-now`)
        .set({ Authorization: `Bearer ${createToken(rosie.user)}`, "X-Workspace-Id": b.ws.id })
        .send({});
      expect(res.status).toBe(202);
      expect(await opp(o)).toMatchObject({ ownerResponse: "approved", editedAt: expect.any(Date) });
      expect(await weight(b)).toBe(0.55);
    });

    it("still delivers the link when the message can't be edited", async () => {
      const b = await business();
      fail = (method) => method === "editMessageText" && new Response(JSON.stringify({ ok: false }), { status: 400 });
      await nudge(b);
      await tap(rosie, "Edit");
      expect(messages().at(-1).reply_markup.inline_keyboard[0][0].url).toMatch(/\/auth\/link#/);
    });
  });

  describe("wording and times", () => {
    const now = new Date("2027-02-12T12:00:00Z");
    it("never schedules a post after the occasion it's for", () => {
      const o = { triggerType: "calendar_moment", expiresAt: new Date("2027-02-14T23:59:59Z"), scoreBreakdown: { recommendedSlot: new Date("2027-02-16T09:00:00Z") } };
      expect(publishTime(o, now)).toBe(now);
      expect(publishTime({ ...o, triggerType: "posting_gap" }, now)).toEqual(new Date("2027-02-16T09:00:00Z"));
    });

    it("counts the days from when it's sent, not from when it was found", () => {
      const o = { triggerType: "calendar_moment", sourceReference: { snippet: "Valentine's Day, 2027-02-14 (in 5 days)" } };
      expect(reasonFor(o, { now, timeZone: "UTC" })).toBe("Valentine's Day is in 2 days.");
    });
  });
});
