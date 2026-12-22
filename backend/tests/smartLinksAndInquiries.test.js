const express = require("express");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const businessProfileModel = require("../src/models/businessProfile.model");
const postModel = require("../src/models/post.model");
const opportunityModel = require("../src/models/opportunity.model");
const smartLinkModel = require("../src/models/smartLink.model");
const inquiryModel = require("../src/models/inquiry.model");
const predictionRecordModel = require("../src/models/predictionRecord.model");
const GbpAdapter = require("../src/services/publishers/GbpAdapter");
const { issueFormToken } = require("../src/services/inquiryValidation.service");
const { createPerSlugSubmitLimiter } = require("../src/middleware/publicRateLimit");
const { reconcileSmartLinkConversion } = require("../src/services/metricsRecorder");
const { clearActionDedupCache } = require("../src/controllers/smartLink.controller");

jest.setTimeout(45000);

describe("F25 (#12) — Smart Links, Inquiry & Order Capture, and Telegram Conversions", () => {
  let owner, workspace, token;
  const createdWorkspaceIds = [];

  beforeAll(async () => {
    await setupTestDB();

    owner = await userModel.create({
      email: `f25_owner_${Date.now()}@example.com`,
      name: "Tanaka Owner",
    });
    workspace = await workspaceModel.create({
      name: "Harare Artisan Bakery",
      ownerId: owner.id,
      status: "active",
    });
    createdWorkspaceIds.push(workspace.id);
    await userModel.setActiveWorkspace(owner.id, workspace.id);
    await membershipModel.create({
      workspaceId: workspace.id,
      userId: owner.id,
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    await businessProfileModel.upsert(workspace.id, {
      businessType: "Artisan Bakery",
      websiteUrl: "https://hararebakery.example.com",
      offer: "Fresh sourdough loaves and weekend pastry boxes.",
      audience: "Local food lovers",
      location: { city: "Harare", country: "Zimbabwe" },
      contact: {
        email: "orders@hararebakery.example.com",
        phone: "+263 77 123 4567",
        telegram: "@harare_bakery",
      },
    });
    token = createToken({ ...owner, activeWorkspaceId: workspace.id });
  });

  afterAll(async () => {
    if (createdWorkspaceIds.length > 0) {
      await inquiryModel.Inquiry.deleteMany({ workspaceId: { $in: createdWorkspaceIds } });
      await smartLinkModel.SmartLink.deleteMany({ workspaceId: { $in: createdWorkspaceIds } });
      await predictionRecordModel.PredictionRecord.deleteMany({ workspaceId: { $in: createdWorkspaceIds } });
      await opportunityModel.Opportunity.deleteMany({ workspaceId: { $in: createdWorkspaceIds } });
      await postModel.Post.deleteMany({ workspaceId: { $in: createdWorkspaceIds } });
      await businessProfileModel.BusinessProfile.deleteMany({ workspaceId: { $in: createdWorkspaceIds } });
      await membershipModel.Membership.deleteMany({ workspaceId: { $in: createdWorkspaceIds } });
      await workspaceModel.Workspace.deleteMany({ _id: { $in: createdWorkspaceIds } });
    }
    if (owner?.id) {
      await userModel.User.deleteOne({ _id: owner.id });
    }
    await teardownTestDB();
  });

  describe("1. Automatic Smart Link provisioning across every post creation path", () => {
    it("creates a smart link automatically on POST /posts for any channel", async () => {
      for (const channel of ["instagram", "facebook", "gbp", "twitter"]) {
        const res = await request(app)
          .post("/api/v1/posts")
          .set("Authorization", `Bearer ${token}`)
          .set("X-Workspace-Id", workspace.id)
          .send({
            title: `Promo on ${channel}`,
            body: `Fresh croissants out now on ${channel}!`,
            channel,
          });

        expect(res.status).toBe(201);
        expect(res.body.smartLink).toBeDefined();
        expect(res.body.smartLink.shortSlug).toMatch(/^[A-Za-z0-9]{8}$/);
        expect(res.body.smartLink.url).toContain(`/p/${res.body.smartLink.shortSlug}`);
        expect(res.body.smartLink.mode).toBe("form");

        const dbLinks = await smartLinkModel.findByPostId(res.body.id);
        expect(dbLinks.length).toBe(1);
      }
    });

    it("provisions smart links on batch-create and opportunity conversion", async () => {
      const batchRes = await request(app)
        .post("/api/v1/posts/batch-create")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({
          posts: [
            { title: "Batch 1", body: "Batch body 1", channel: "facebook" },
            { title: "Batch 2", body: "Batch body 2", channel: "instagram" },
          ],
        });
      expect(batchRes.status).toBe(201);
      expect(batchRes.body.items).toHaveLength(2);
      for (const item of batchRes.body.items) {
        expect(item.smartLink?.shortSlug).toBeTruthy();
      }

      const opp = await opportunityModel.create({
        workspaceId: workspace.id,
        triggerType: "local_event",
        sourceReference: { snippet: "Weekend farmers market" },
        relevanceScore: 0.9,
      });
      const convRes = await request(app)
        .post(`/api/v1/opportunities/${opp.id}/convert-draft`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ title: "Market Special", body: "Find us at stall 4!", channel: "gbp" });
      expect(convRes.status).toBe(201);

      const oppLink = await smartLinkModel.findPrimaryByPostId(convRes.body.post.id);
      expect(oppLink).toBeTruthy();
      expect(oppLink.shortSlug).toBeTruthy();
    });
  });

  describe("2. Public landing page, short-link redirect, and safe data exposure", () => {
    let post, slug;

    beforeAll(async () => {
      const res = await request(app)
        .post("/api/v1/posts")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({
          title: "Saturday Sourdough Drop",
          body: "Pre-order your Saturday sourdough loaf before 5pm!",
          channel: "instagram",
        });
      post = res.body;
      slug = res.body.smartLink.shortSlug;
    });

    it("returns 404 for unpublished posts (draft, pending_approval, rejected) and does not populate F06 actualScore", async () => {
      // Seed an F06 forecast for the draft before publishing
      await predictionRecordModel.create({
        workspaceId: workspace.id,
        postId: post.id,
        channel: "instagram",
        predictedScore: 12,
        modelVersion: "f06-prior-v1",
      });

      for (const status of ["draft", "pending_approval", "rejected"]) {
        await postModel.updateById(post.id, { status });
        expect((await request(app).get(`/api/v1/public/smart-links/${slug}`)).status).toBe(404);
        expect((await request(app).get(`/l/${slug}`)).status).toBe(404);
        expect((await request(app).post(`/api/v1/public/smart-links/${slug}/click`).set("X-Forwarded-For", "198.51.100.10").send({})).status).toBe(404);
        expect((await request(app).post(`/api/v1/public/smart-links/${slug}/action`).set("X-Forwarded-For", "198.51.100.10").send({ action: "telegram" })).status).toBe(404);
        expect((await request(app).post(`/api/v1/public/smart-links/${slug}/submit`).set("X-Forwarded-For", "198.51.100.10").send({})).status).toBe(404);

        // Even calling reconciliation directly must not set actualScore before publish
        await reconcileSmartLinkConversion(post.id);
        const pred = await predictionRecordModel.getLatestByPostId(post.id);
        expect(pred.actualScore).toBeNull();
      }

      // Now publish the post so subsequent tests exercise the live public landing page
      await postModel.updateById(post.id, { status: "published", publishedAt: new Date() });
    });

    it("returns public-safe landing data and Telegram/Call links without leaking private fields", async () => {
      const res = await request(app).get(`/api/v1/public/smart-links/${slug}`);
      expect(res.status).toBe(200);
      expect(res.body.slug).toBe(slug);
      expect(res.body.formToken).toBeTruthy();
      expect(res.body.business.name).toBe("Harare Artisan Bakery");
      expect(res.body.post.title).toBe("Saturday Sourdough Drop");
      expect(res.body.actions.telegramUsername).toBe("harare_bakery");
      expect(res.body.actions.telegramUrl).toContain("https://t.me/harare_bakery?text=");
      expect(res.body.actions.callUrl).toBe("tel:+263771234567");

      // Ensure no private workspace/user internals leak
      expect(res.body.workspaceId).toBeUndefined();
      expect(res.body.ownerId).toBeUndefined();
      expect(res.body.authorId).toBeUndefined();
      expect(res.body.aiMetadata).toBeUndefined();
    });

    it("tracks clicks via GET /l/:slug redirect and POST /public/smart-links/:slug/click", async () => {
      const redirRes = await request(app).get(`/l/${slug}`);
      expect(redirRes.status).toBe(302);
      expect(redirRes.headers.location).toContain(`/p/${slug}?tracked=1`);

      const directRes = await request(app).post(`/api/v1/public/smart-links/${slug}/click`).send({});
      expect(directRes.status).toBe(200);
      expect(directRes.body.clickCount).toBe(2);
    });

    it("redirects directly to destinationUrl when mode is 'redirect'", async () => {
      const upd = await request(app)
        .put(`/api/v1/posts/${post.id}/smart-link`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ mode: "redirect", destinationUrl: "https://hararebakery.example.com/order" });
      expect(upd.status).toBe(200);
      expect(upd.body.mode).toBe("redirect");

      const redirRes = await request(app).get(`/l/${slug}`);
      expect(redirRes.status).toBe(302);
      expect(redirRes.headers.location).toBe("https://hararebakery.example.com/order");

      // Restore to form mode for subsequent tests
      await request(app)
        .put(`/api/v1/posts/${post.id}/smart-link`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ mode: "form" });
    });

    it("returns 404 when a smart link is disabled or workspace is archived", async () => {
      await request(app)
        .put(`/api/v1/posts/${post.id}/smart-link`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ enabled: false });

      const disabledRes = await request(app).get(`/api/v1/public/smart-links/${slug}`);
      expect(disabledRes.status).toBe(404);

      // Re-enable
      await request(app)
        .put(`/api/v1/posts/${post.id}/smart-link`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ enabled: true });

      // Archived workspace test
      const archivedWs = await workspaceModel.create({
        name: "Closed Shop",
        ownerId: owner.id,
        status: "archived",
      });
      createdWorkspaceIds.push(archivedWs.id);
      const archivedPost = await postModel.create({
        workspaceId: archivedWs.id,
        authorId: owner.id,
        channel: "facebook",
        status: "published",
        publishedAt: new Date(),
        content: { title: "Old Post", body: "Archived" },
      });
      const archivedLink = await smartLinkModel.findPrimaryByPostId(archivedPost.id);
      const archivedRes = await request(app).get(`/api/v1/public/smart-links/${archivedLink.shortSlug}`);
      expect(archivedRes.status).toBe(404);
    });
  });

  describe("3. Untrusted public form validation, bot protection & rate limiting", () => {
    let botSlug, validSlug;

    beforeAll(async () => {
      const [botRes, validRes] = await Promise.all([
        request(app)
          .post("/api/v1/posts")
          .set("Authorization", `Bearer ${token}`)
          .set("X-Workspace-Id", workspace.id)
          .send({
            title: "Bot Guard Post",
            body: "Testing untrusted bot protections.",
            channel: "facebook",
          }),
        request(app)
          .post("/api/v1/posts")
          .set("Authorization", `Bearer ${token}`)
          .set("X-Workspace-Id", workspace.id)
          .send({
            title: "Custom Cake Inquiries",
            body: "Order custom birthday cakes through our link.",
            channel: "facebook",
          }),
      ]);
      botSlug = botRes.body.smartLink.shortSlug;
      validSlug = validRes.body.smartLink.shortSlug;
      await Promise.all([
        postModel.updateById(botRes.body.id, { status: "published", publishedAt: new Date() }),
        postModel.updateById(validRes.body.id, { status: "published", publishedAt: new Date() }),
      ]);
      clearActionDedupCache();
    });

    it("rejects honeypot bot submissions without persisting or incrementing counters", async () => {
      const validToken = issueFormToken(botSlug, Date.now() - 5000);
      const res = await request(app)
        .post(`/api/v1/public/smart-links/${botSlug}/submit`)
        .set("X-Forwarded-For", "198.51.100.20")
        .send({
          contactName: "Spam Bot",
          contactMethod: "email",
          contactValue: "bot@spam.example",
          message: "Buy cheap links",
          formToken: validToken,
          website: "http://spam.example",
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("BOT_HONEYPOT");
      const link = await smartLinkModel.findBySlug(botSlug);
      expect(link.formSubmissionCount).toBe(0);
    });

    it("rejects submissions sent too quickly (dwell-time bot check) or with forged token", async () => {
      const freshToken = issueFormToken(botSlug, Date.now());
      const fastRes = await request(app)
        .post(`/api/v1/public/smart-links/${botSlug}/submit`)
        .set("X-Forwarded-For", "198.51.100.21")
        .send({
          contactName: "Fast Bot",
          contactMethod: "email",
          contactValue: "fast@example.com",
          message: "Instant submit",
          formToken: freshToken,
        });
      expect(fastRes.status).toBe(400);
      expect(fastRes.body.code).toBe("BOT_TOO_FAST");

      const forgedRes = await request(app)
        .post(`/api/v1/public/smart-links/${botSlug}/submit`)
        .set("X-Forwarded-For", "198.51.100.22")
        .send({
          contactName: "Forged Bot",
          contactMethod: "email",
          contactValue: "forged@example.com",
          message: "Fake token",
          formToken: `${Date.now() - 5000}.invalid_signature_12345`,
        });
      expect(forgedRes.status).toBe(400);
      expect(forgedRes.body.code).toBe("BOT_TOKEN_INVALID");
    });

    it("validates contact format and sanitizes HTML from untrusted input", async () => {
      const validToken = issueFormToken(validSlug, Date.now() - 5000);

      const badTelegram = await request(app)
        .post(`/api/v1/public/smart-links/${validSlug}/submit`)
        .set("X-Forwarded-For", "198.51.100.30")
        .send({
          contactName: "Rudo",
          contactMethod: "telegram",
          contactValue: "ab", // too short for Telegram username
          message: "Hi",
          formToken: validToken,
        });
      expect(badTelegram.status).toBe(400);

      const cleanSubmit = await request(app)
        .post(`/api/v1/public/smart-links/${validSlug}/submit`)
        .set("X-Forwarded-For", "198.51.100.30")
        .send({
          contactName: "<b>Rudo Moyo</b>",
          contactMethod: "telegram",
          contactValue: "https://t.me/rudo_moyo",
          message: "<script>alert(1)</script>I would like a chocolate cake for Friday.",
          type: "order",
          value: 45,
          formToken: validToken,
        });

      expect(cleanSubmit.status).toBe(201);
      expect(cleanSubmit.body.ok).toBe(true);
      expect(cleanSubmit.body.type).toBe("order");

      const saved = await inquiryModel.findById(cleanSubmit.body.inquiryId);
      expect(saved.contactName).toBe("Rudo Moyo");
      expect(saved.contactMethod).toBe("telegram");
      expect(saved.contactValue).toBe("@rudo_moyo");
      expect(saved.message).not.toContain("<script>");
      expect(saved.message).toContain("chocolate cake for Friday.");
      expect(saved.value).toBe(45);
      expect(saved.status).toBe("new");

      // Duplicate burst within 5 minutes is rejected
      const dupRes = await request(app)
        .post(`/api/v1/public/smart-links/${validSlug}/submit`)
        .set("X-Forwarded-For", "198.51.100.30")
        .send({
          contactName: "Rudo Moyo",
          contactMethod: "telegram",
          contactValue: "@rudo_moyo",
          message: "alert(1)I would like a chocolate cake for Friday.",
          type: "order",
          formToken: validToken,
        });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.code).toBe("DUPLICATE_SUBMISSION");
    });

    it("enforces per-slug rate limiting with 429 Too Many Requests", async () => {
      const miniApp = express();
      miniApp.post("/submit/:slug", createPerSlugSubmitLimiter({ max: 2 }), (_req, res) => res.json({ ok: true }));

      expect((await request(miniApp).post(`/submit/${validSlug}`)).status).toBe(200);
      expect((await request(miniApp).post(`/submit/${validSlug}`)).status).toBe(200);
      const third = await request(miniApp).post(`/submit/${validSlug}`);
      expect(third.status).toBe(429);
      expect(third.body.code).toBe("RATE_LIMITED");
    });

    it("records deduplicated click-to-Telegram and click-to-call taps without creating Inquiry rows", async () => {
      const inquiriesBefore = await inquiryModel.findByWorkspaceId(workspace.id);

      const tgRes = await request(app)
        .post(`/api/v1/public/smart-links/${validSlug}/action`)
        .set("X-Forwarded-For", "198.51.100.40")
        .send({ action: "telegram", type: "inquiry" });

      expect(tgRes.status).toBe(201);
      expect(tgRes.body.action).toBe("telegram");
      expect(tgRes.body.deduplicated).toBe(false);
      expect(tgRes.body.redirectUrl).toContain("https://t.me/harare_bakery?text=");
      expect(tgRes.body.inquiryId).toBeUndefined();

      // Repeat tap from the same visitor within 15 minutes returns redirectUrl without double-counting
      const tgDupRes = await request(app)
        .post(`/api/v1/public/smart-links/${validSlug}/action`)
        .set("X-Forwarded-For", "198.51.100.40")
        .send({ action: "telegram", type: "inquiry" });

      expect(tgDupRes.status).toBe(200);
      expect(tgDupRes.body.deduplicated).toBe(true);
      expect(tgDupRes.body.redirectUrl).toContain("https://t.me/harare_bakery?text=");
      expect(tgDupRes.body.actionClickCount).toBe(1);

      const callRes = await request(app)
        .post(`/api/v1/public/smart-links/${validSlug}/action`)
        .set("X-Forwarded-For", "198.51.100.40")
        .send({ action: "call", type: "order" });

      expect(callRes.status).toBe(201);
      expect(callRes.body.action).toBe("call");
      expect(callRes.body.deduplicated).toBe(false);
      expect(callRes.body.redirectUrl).toBe("tel:+263771234567");
      expect(callRes.body.inquiryId).toBeUndefined();

      const updatedLink = await smartLinkModel.findBySlug(validSlug);
      expect(updatedLink.actionClickCount).toBe(2);
      expect(updatedLink.formSubmissionCount).toBe(1);

      // No synthetic Inquiry records were added for Telegram/Call taps
      const inquiriesAfter = await inquiryModel.findByWorkspaceId(workspace.id);
      expect(inquiriesAfter.length).toBe(inquiriesBefore.length);
    });
  });

  describe("4. Inquiry CRM management, GBP CTA wiring & F06 ground-truth reconciliation", () => {
    it("supports inquiry status transitions, value tracking, summary KPIs, and deletion", async () => {
      const listRes = await request(app)
        .get("/api/v1/inquiries")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id);
      expect(listRes.status).toBe(200);
      expect(listRes.body.items.length).toBeGreaterThanOrEqual(1);

      const target = listRes.body.items.find((i) => i.contactValue === "@rudo_moyo");
      expect(target).toBeDefined();

      const patchRes = await request(app)
        .patch(`/api/v1/inquiries/${target.id}`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ status: "converted", value: 65, notes: "Paid via mobile money, Friday pickup" });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.status).toBe("converted");
      expect(patchRes.body.value).toBe(65);
      expect(patchRes.body.notes).toBe("Paid via mobile money, Friday pickup");

      const sumRes = await request(app)
        .get("/api/v1/inquiries/summary")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id);
      expect(sumRes.status).toBe(200);
      expect(sumRes.body.byStatus.converted).toBeGreaterThanOrEqual(1);
      expect(sumRes.body.totalConvertedValue).toBeGreaterThanOrEqual(65);
      expect(sumRes.body.totalActionClicks).toBeGreaterThanOrEqual(2);
      expect(sumRes.body.totalFormSubmissions).toBeGreaterThanOrEqual(1);

      const delRes = await request(app)
        .delete(`/api/v1/inquiries/${target.id}`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Workspace-Id", workspace.id);
      expect(delRes.status).toBe(204);
    });

    it("defaults GBP CTA URL to the post's Smart Link and reconciles F06 actualScore on conversion", async () => {
      const gbpPost = await postModel.create({
        workspaceId: workspace.id,
        authorId: owner.id,
        channel: "gbp",
        status: "published",
        publishedAt: new Date(),
        content: { title: "GBP Weekend Box", body: "Grab a weekend pastry box!" },
      });
      const smartLink = await smartLinkModel.findPrimaryByPostId(gbpPost.id);
      expect(smartLink).toBeTruthy();

      // GBP CTA defaults to the post's Smart Link URL when no custom ctaUrl is set
      const adapter = new GbpAdapter();
      const payload = await adapter.buildLocalPostPayload({
        postId: gbpPost.id,
        content: gbpPost.content.body,
        workspaceId: workspace.id,
        options: { topicType: "STANDARD", ctaAction: "ORDER" },
      });
      expect(payload.callToAction).toEqual({
        actionType: "ORDER",
        url: expect.stringContaining(`/p/${smartLink.shortSlug}`),
      });

      // Create an F06 PredictionRecord for this post and verify conversion updates actualScore
      await predictionRecordModel.create({
        workspaceId: workspace.id,
        postId: gbpPost.id,
        channel: "gbp",
        predictedScore: 10,
        modelVersion: "f06-prior-v1",
      });

      const validToken = issueFormToken(smartLink.shortSlug, Date.now() - 4000);
      const subRes = await request(app)
        .post(`/api/v1/public/smart-links/${smartLink.shortSlug}/submit`)
        .set("X-Forwarded-For", "198.51.100.50")
        .send({
          contactName: "Tinashe",
          contactMethod: "email",
          contactValue: "tinashe@example.com",
          message: "Reserve 2 pastry boxes please!",
          type: "order",
          formToken: validToken,
        });
      expect(subRes.status).toBe(201);

      const latestPred = await predictionRecordModel.getLatestByPostId(gbpPost.id);
      expect(latestPred.actualScore).toBeGreaterThanOrEqual(5); // form submission = 5 pts ground truth
      expect(latestPred.evaluationDelta).not.toBeNull();
    });
  });
});
