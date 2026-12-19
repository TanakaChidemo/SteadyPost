const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const businessProfileModel = require("../src/models/businessProfile.model");
const postModel = require("../src/models/post.model");
const generatedImageModel = require("../src/models/generatedImage.model");
const guardrailsService = require("../src/services/guardrails/guardrailsService");
const PollinationsImageProvider = require("../src/services/images/PollinationsImageProvider");
const { BaseImageProvider } = require("../src/services/images/BaseImageProvider");
const { ImageProviderRegistry, imageProviderRegistry } = require("../src/services/images/imageProviderRegistry");
const {
  suggestImagePrompt,
  cleanCaption,
  sizeForAspectRatio,
  STYLE_SUFFIX,
} = require("../src/services/images/imagePrompt");

// A tiny valid PNG, so tests never call a real image service.
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

class FakeImageProvider extends BaseImageProvider {
  constructor() {
    super("fake");
    this.calls = [];
    this.failWith = null;
  }
  describe() {
    return { provider: "fake", label: "Fake", watermarked: false };
  }
  async generateImage(params) {
    this.calls.push(params);
    if (this.failWith) throw this.failWith;
    // Different seeds give different bytes, so each variant has its own hash.
    return { buffer: Buffer.concat([PNG_BYTES, Buffer.from(String(params.seed))]), mimeType: "image/png", model: "fake-1" };
  }
}

function fakeResponse({ status = 200, contentType = "image/jpeg", body = PNG_BYTES, headers = {} } = {}) {
  const all = { "content-type": contentType, ...headers };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => all[name.toLowerCase()] ?? null },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    text: async () => body.toString("utf8"),
  };
}

describe("F18 (#09) In-composer AI image generation", () => {
  describe("prompt suggestions (pure)", () => {
    it("builds a prompt from the caption without hashtags, links, mentions or emoji", () => {
      const prompt = suggestImagePrompt({
        caption: "🥖 Fresh sourdough just out of the oven! Grab yours before 10am @rosies #bakery https://x.co/a",
        businessType: "Bakery",
      });
      expect(prompt).toContain("Fresh sourdough just out of the oven");
      expect(prompt).toContain("Setting: a bakery.");
      expect(prompt).not.toMatch(/#bakery|https?:|@rosies|🥖/);
      expect(prompt.endsWith(STYLE_SUFFIX)).toBe(true);
    });

    it("falls back to the business profile when there's no caption, and to nothing at all", () => {
      expect(suggestImagePrompt({ businessType: "Bakery", offer: "Handmade breads" })).toMatch(
        /^A bakery showing handmade breads\./
      );
      expect(suggestImagePrompt({})).toBe("");
      expect(suggestImagePrompt({ businessType: "Diner", offer: "BBQ ribs" })).toMatch(/^A diner showing BBQ ribs\./);
    });

    it("keeps only the first sentences of a long caption", () => {
      const long = `${"Our new seasonal menu is here. ".repeat(20)}`;
      const prompt = suggestImagePrompt({ caption: long });
      expect(prompt.length).toBeLessThanOrEqual(600);
      expect(prompt.length).toBeLessThan(long.length);
    });

    it("cleans markdown-ish symbols and collapses spaces", () => {
      expect(cleanCaption("**Big**   news  >  today")).toBe("Big news today");
    });

    it("maps aspect ratios to sizes and unknown ones to square", () => {
      expect(sizeForAspectRatio("4:5")).toEqual({ width: 896, height: 1120 });
      expect(sizeForAspectRatio("16:9")).toEqual({ width: 1344, height: 768 });
      expect(sizeForAspectRatio("7:3")).toEqual({ width: 1024, height: 1024 });
    });
  });

  describe("Pollinations provider (fetch mocked)", () => {
    it("asks for the right size, seed and model, and returns the image bytes", async () => {
      const fetchImpl = jest.fn().mockResolvedValue(fakeResponse());
      const provider = new PollinationsImageProvider({ baseUrl: "https://img.example/", fetchImpl, apiKey: "" });
      const out = await provider.generateImage({
        prompt: "a loaf of bread",
        negativePrompt: "blurry",
        width: 896,
        height: 1120,
        seed: 42,
      });

      const [url, init] = fetchImpl.mock.calls[0];
      const parsed = new URL(url);
      expect(parsed.origin + parsed.pathname).toBe("https://img.example/prompt/a%20loaf%20of%20bread");
      expect(parsed.searchParams.get("width")).toBe("896");
      expect(parsed.searchParams.get("height")).toBe("1120");
      expect(parsed.searchParams.get("seed")).toBe("42");
      expect(parsed.searchParams.get("model")).toBe("flux");
      expect(parsed.searchParams.get("negative_prompt")).toBe("blurry");
      expect(parsed.searchParams.get("private")).toBe("true");
      expect(init.headers.Authorization).toBeUndefined();
      expect(out.mimeType).toBe("image/jpeg");
      expect(Buffer.isBuffer(out.buffer)).toBe(true);
      expect(provider.describe().watermarked).toBe(true);
    });

    it("sends a / in the prompt as - so proxies don't reject the address", async () => {
      const fetchImpl = jest.fn().mockResolvedValue(fakeResponse());
      const provider = new PollinationsImageProvider({ baseUrl: "https://img.example", fetchImpl, apiKey: "" });
      await provider.generateImage({ prompt: "a 24/7 coffee shop" });
      const parsed = new URL(fetchImpl.mock.calls[0][0]);
      expect(parsed.pathname).toBe("/prompt/a%2024-7%20coffee%20shop");
    });

    it("refuses an image too big to save with a post", async () => {
      const big = Buffer.alloc(2 * 1024 * 1024, 1);
      const provider = new PollinationsImageProvider({ apiKey: "", fetchImpl: async () => fakeResponse({ body: big }) });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({ code: "PROVIDER_BAD_RESPONSE" });
    });

    it("with a key, uses gen.pollinations.ai/image and a bearer token, with no watermark", async () => {
      const fetchImpl = jest.fn().mockResolvedValue(fakeResponse());
      const provider = new PollinationsImageProvider({ fetchImpl, apiKey: "sk_test" });
      await provider.generateImage({ prompt: "x y z", width: 1024, height: 1024, seed: 3 });
      const [url, init] = fetchImpl.mock.calls[0];
      const parsed = new URL(url);
      expect(parsed.origin + parsed.pathname).toBe("https://gen.pollinations.ai/image/x%20y%20z");
      expect(parsed.searchParams.get("model")).toBe("flux");
      expect(parsed.searchParams.get("seed")).toBe("3");
      expect(parsed.searchParams.has("key")).toBe(false);
      expect(init.headers.Authorization).toBe("Bearer sk_test");
      expect(provider.describe()).toMatchObject({ watermarked: false, label: "Pollinations (FLUX)" });
    });

    it("says so when the key is refused", async () => {
      const provider = new PollinationsImageProvider({ apiKey: "sk_bad", fetchImpl: async () => fakeResponse({ status: 401, body: Buffer.from("{}") }) });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({ status: 502, code: "PROVIDER_AUTH" });
    });

    it("treats a Quest-pollen refusal as running out of credit, not a bad key", async () => {
      const body = Buffer.from(JSON.stringify({ status: 403, error: { code: "QUEST_POLLEN_ONLY", message: "Allow this key to use paid balance" } }));
      const provider = new PollinationsImageProvider({ apiKey: "sk_test", fetchImpl: async () => fakeResponse({ status: 403, body }) });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({ code: "PROVIDER_NO_CREDIT" });
    });

    it("with a key, treats a 402 as the account being out of credit", async () => {
      const body = Buffer.from(JSON.stringify({ status: 402, error: { code: "INSUFFICIENT_BALANCE", message: "Not enough pollen" } }));
      const provider = new PollinationsImageProvider({ apiKey: "sk_test", fetchImpl: async () => fakeResponse({ status: 402, body }) });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({ status: 502, code: "PROVIDER_NO_CREDIT" });
    });

    it("turns a 429 into a rate-limit error", async () => {
      const provider = new PollinationsImageProvider({ apiKey: "", fetchImpl: async () => fakeResponse({ status: 429 }) });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({
        status: 429,
        code: "PROVIDER_RATE_LIMITED",
      });
    });

    it("reads the wait from Pollinations' 402 FREE_LIMIT answer", async () => {
      const body = Buffer.from(
        JSON.stringify({
          status: 402,
          error: { code: "FREE_LIMIT", message: "Free limit reached: 1 image every 45 seconds per network. Retry after 26s, or get unlimited images with a Pollinations API key" },
        })
      );
      const provider = new PollinationsImageProvider({
        apiKey: "",
        fetchImpl: async () => fakeResponse({ status: 402, contentType: "application/json", body }),
      });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({
        status: 429,
        code: "PROVIDER_RATE_LIMITED",
        retryAfterSeconds: 26,
      });
    });

    it("prefers a Retry-After header", async () => {
      const provider = new PollinationsImageProvider({
        apiKey: "",
        fetchImpl: async () => fakeResponse({ status: 429, headers: { "retry-after": "12" }, body: Buffer.from("") }),
      });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({ retryAfterSeconds: 12 });
    });

    it("rejects an answer that isn't an image", async () => {
      const provider = new PollinationsImageProvider({
        apiKey: "",
        fetchImpl: async () => fakeResponse({ contentType: "text/html", body: Buffer.from("<html>") }),
      });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({ code: "PROVIDER_BAD_RESPONSE" });
    });

    it("turns a network failure or timeout into a 504", async () => {
      const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
      const provider = new PollinationsImageProvider({ apiKey: "", fetchImpl: async () => { throw timeout; } });
      await expect(provider.generateImage({ prompt: "abc" })).rejects.toMatchObject({
        status: 504,
        code: "PROVIDER_TIMEOUT",
      });
    });
  });

  describe("provider registry", () => {
    it("defaults to Pollinations and lets another provider be registered (#11)", () => {
      const registry = new ImageProviderRegistry();
      expect(registry.get().provider).toBe("pollinations");
      registry.register("byok", new FakeImageProvider());
      registry.setDefault("byok");
      expect(registry.get().provider).toBe("fake");
      expect(() => registry.get("nope")).toThrow(/Unsupported image provider/);
      expect(() => registry.setDefault("nope")).toThrow();
    });
  });

  describe("API and guardrails", () => {
    let wsA, wsB, ownerA, editorA, viewerA, ownerB;
    let fake;
    const userIds = [];
    const workspaceIds = [];
    const auth = (who) => ({ Authorization: `Bearer ${who.token}` });

    async function member(ws, role, label) {
      const u = await userModel.create({ email: `img_${label}_${Date.now()}@test.com`, name: label });
      userIds.push(u.id);
      await userModel.setActiveWorkspace(u.id, ws.id);
      await membershipModel.create({ workspaceId: ws.id, userId: u.id, role, status: "active" });
      return { user: u, token: createToken({ ...u, activeWorkspaceId: ws.id }) };
    }

    beforeAll(async () => {
      await setupTestDB();
      const uA = await userModel.create({ email: `img_owner_a_${Date.now()}@test.com`, name: "Owner A" });
      userIds.push(uA.id);
      wsA = await workspaceModel.create({ name: "Rosie's Bakery", ownerId: uA.id });
      workspaceIds.push(wsA.id);
      await userModel.setActiveWorkspace(uA.id, wsA.id);
      await membershipModel.create({ workspaceId: wsA.id, userId: uA.id, role: "owner", status: "active" });
      ownerA = { user: uA, token: createToken({ ...uA, activeWorkspaceId: wsA.id }) };
      editorA = await member(wsA, "editor", "editor_a");
      viewerA = await member(wsA, "viewer", "viewer_a");

      await businessProfileModel.create({
        workspaceId: wsA.id,
        businessType: "Bakery",
        offer: "Handmade sourdough",
        tone: ["friendly"],
        guardrails: { bannedClaims: [], bannedKeywords: ["StoreY"] },
        onboardingCompletedAt: new Date(),
      });

      const uB = await userModel.create({ email: `img_owner_b_${Date.now()}@test.com`, name: "Owner B" });
      userIds.push(uB.id);
      wsB = await workspaceModel.create({ name: "Other Co", ownerId: uB.id });
      workspaceIds.push(wsB.id);
      await userModel.setActiveWorkspace(uB.id, wsB.id);
      await membershipModel.create({ workspaceId: wsB.id, userId: uB.id, role: "owner", status: "active" });
      ownerB = { user: uB, token: createToken({ ...uB, activeWorkspaceId: wsB.id }) };
    });

    beforeEach(() => {
      fake = new FakeImageProvider();
      imageProviderRegistry.register("fake", fake);
      imageProviderRegistry.setDefault("fake");
    });

    afterEach(() => {
      imageProviderRegistry.resetDefaults();
    });

    afterAll(async () => {
      await generatedImageModel.GeneratedImage.deleteMany({ workspaceId: { $in: workspaceIds } });
      await postModel.Post.deleteMany({ workspaceId: { $in: workspaceIds } });
      await businessProfileModel.BusinessProfile.deleteMany({ workspaceId: { $in: workspaceIds } });
      await membershipModel.Membership.deleteMany({ workspaceId: { $in: workspaceIds } });
      await workspaceModel.Workspace.deleteMany({ _id: { $in: workspaceIds } });
      await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
      await teardownTestDB();
    });

    it("lists providers and aspect ratios", async () => {
      const res = await request(app).get("/api/v1/ai/images/providers").set(auth(editorA));
      expect(res.status).toBe(200);
      expect(res.body.defaultProvider).toBe("fake");
      expect(res.body.aspectRatios).toEqual(expect.arrayContaining(["1:1", "4:5", "16:9"]));
    });

    it("suggests a prompt from the caption and the business type", async () => {
      const res = await request(app)
        .post("/api/v1/ai/images/suggest-prompt")
        .set(auth(editorA))
        .send({ caption: "Warm croissants every Saturday! #weekend" });
      expect(res.status).toBe(200);
      expect(res.body.prompt).toMatch(/^Warm croissants every Saturday\. Setting: a bakery\./);
    });

    it("generates an image as a data URL, at the ratio's size, and records its prompt", async () => {
      const res = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "A loaf of sourdough on a wooden table", aspectRatio: "4:5", seed: 7 });
      expect(res.status).toBe(201);
      expect(res.body.url).toMatch(/^data:image\/png;base64,/);
      expect(res.body).toMatchObject({
        prompt: "A loaf of sourdough on a wooden table",
        aspectRatio: "4:5",
        width: 896,
        height: 1120,
        seed: 7,
        provider: "fake",
        model: "fake-1",
        watermarked: false,
      });
      expect(res.body.guardrails.passed).toBe(true);
      expect(fake.calls[0]).toMatchObject({ width: 896, height: 1120, seed: 7 });
      expect(fake.calls[0].negativePrompt).toMatch(/nsfw/);

      const [record] = await generatedImageModel.findForMediaUrls(wsA.id, [res.body.url]);
      expect(record).toMatchObject({ prompt: "A loaf of sourdough on a wooden table", userId: editorA.user.id });
    });

    it("picks a random seed when none is given", async () => {
      const res = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(ownerA))
        .send({ prompt: "Coffee and a cinnamon bun" });
      expect(res.status).toBe(201);
      expect(Number.isInteger(res.body.seed)).toBe(true);
      expect(res.body.seed).toBeGreaterThan(0);
    });

    it("blocks a prompt that breaks the brand guardrails before calling the provider", async () => {
      const res = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "Our bread next to a StoreY bag" });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("GUARDRAILS_BLOCKED");
      expect(res.body.guardrails.violations[0].type).toBe("workspace_brand_violation");
      expect(fake.calls).toHaveLength(0);
    });

    it("blocks unsafe content for every business", async () => {
      const res = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(ownerB))
        .send({ prompt: "a gory scene with bloody violence" });
      expect(res.status).toBe(422);
      expect(fake.calls).toHaveLength(0);
    });

    it("refuses an empty or overlong prompt and an unknown provider", async () => {
      const empty = await request(app).post("/api/v1/ai/images/generate").set(auth(editorA)).send({ prompt: " " });
      expect(empty.status).toBe(400);
      expect(empty.body.code).toBe("PROMPT_REQUIRED");

      const long = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "bread ".repeat(150) });
      expect(long.status).toBe(400);
      expect(long.body.code).toBe("PROMPT_TOO_LONG");

      const unknown = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "bread", provider: "nope" });
      expect(unknown.status).toBe(400);
      expect(unknown.body.code).toBe("UNKNOWN_PROVIDER");
    });

    it("passes a provider failure on with its status", async () => {
      const { ImageProviderError } = require("../src/services/images/BaseImageProvider");
      fake.failWith = new ImageProviderError("busy", { status: 429, code: "PROVIDER_RATE_LIMITED", retryAfterSeconds: 30 });
      const res = await request(app).post("/api/v1/ai/images/generate").set(auth(editorA)).send({ prompt: "bread" });
      expect(res.status).toBe(429);
      expect(res.body.code).toBe("PROVIDER_RATE_LIMITED");
      expect(res.body.retryAfterSeconds).toBe(30);
      expect(res.headers["retry-after"]).toBe("30");
    });

    it("doesn't let viewers generate images", async () => {
      const res = await request(app).post("/api/v1/ai/images/generate").set(auth(viewerA)).send({ prompt: "bread" });
      expect(res.status).toBe(403);
      expect(fake.calls).toHaveLength(0);
    });

    it("re-checks a generated image's prompt in the post's guardrail audit", async () => {
      const gen = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "Fresh bread in a basket", seed: 11 });
      expect(gen.status).toBe(201);

      const before = await guardrailsService.auditDraft({
        content: "Fresh bread today",
        mediaUrls: ["https://example.com/uploaded.jpg", gen.body.url],
        workspaceId: wsA.id,
      });
      expect(before.images.checked).toBe(1);
      expect(before.images.items[0]).toMatchObject({ mediaIndex: 1, prompt: "Fresh bread in a basket", passed: true });
      expect(before.violations.some((v) => v.category === "image_guardrails")).toBe(false);

      // The owner bans "basket" after the image was made: the next audit catches it.
      await businessProfileModel.BusinessProfile.updateOne(
        { workspaceId: wsA.id },
        { $set: { "guardrails.bannedKeywords": ["StoreY", "basket"] } }
      );
      const after = await guardrailsService.auditDraft({
        content: "Fresh bread today",
        mediaUrls: ["https://example.com/uploaded.jpg", gen.body.url],
        workspaceId: wsA.id,
      });
      expect(after.images.passed).toBe(false);
      const v = after.violations.find((x) => x.category === "image_guardrails");
      expect(v).toMatchObject({ mediaIndex: 1, prompt: "Fresh bread in a basket" });
      expect(v.message).toMatch(/^Image 2: /);
      expect(after.passed).toBe(false);

      await businessProfileModel.BusinessProfile.updateOne(
        { workspaceId: wsA.id },
        { $set: { "guardrails.bannedKeywords": ["StoreY"] } }
      );
    });

    it("saves the image check on a post made with a generated image", async () => {
      const gen = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "Rows of baguettes on a shelf", seed: 21 });
      const post = await request(app)
        .post("/api/v1/posts")
        .set(auth(editorA))
        .send({ body: "", channel: "facebook", mediaUrls: [gen.body.url] });
      expect(post.status).toBe(201);
      expect(post.body.aiMetadata.guardrails.images.checked).toBe(1);
      expect(post.body.aiMetadata.guardrails.images.items[0].prompt).toBe("Rows of baguettes on a shelf");
    });

    it("keeps generated-image records to their own business", async () => {
      const gen = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "A tray of muffins", seed: 31 });
      const inB = await generatedImageModel.findForMediaUrls(wsB.id, [gen.body.url]);
      expect(inB).toEqual([]);
      const audit = await guardrailsService.auditDraft({
        content: "Muffins",
        mediaUrls: [gen.body.url],
        workspaceId: wsB.id,
      });
      expect(audit.images.checked).toBe(0);
    });

    it("checks a post with only images, without judging the tone of no text", async () => {
      const gen = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "A slice of carrot cake", seed: 41 });
      const res = await request(app)
        .post("/api/v1/guardrails/check-draft")
        .set(auth(editorA))
        .send({ content: "", channel: "facebook", mediaUrls: [gen.body.url] });
      expect(res.status).toBe(200);
      expect(res.body.images.checked).toBe(1);
      expect(res.body.tone).toMatchObject({ passed: true, skipped: true });
      expect(res.body.passed).toBe(true);

      const empty = await request(app)
        .post("/api/v1/guardrails/check-draft")
        .set(auth(editorA))
        .send({ content: "", mediaUrls: [] });
      expect(empty.status).toBe(400);
    });

    it("checks the post again when it's sent for approval, so a newly banned word is caught", async () => {
      const gen = await request(app)
        .post("/api/v1/ai/images/generate")
        .set(auth(editorA))
        .send({ prompt: "Croissants on a marble counter", seed: 51 });
      const post = await request(app)
        .post("/api/v1/posts")
        .set(auth(editorA))
        .send({ body: "Fresh this morning", channel: "facebook", mediaUrls: [gen.body.url] });
      expect(post.status).toBe(201);
      expect(post.body.aiMetadata.guardrails.passed).toBe(true);

      await businessProfileModel.BusinessProfile.updateOne(
        { workspaceId: wsA.id },
        { $set: { "guardrails.bannedKeywords": ["StoreY", "marble"] } }
      );
      try {
        const sub = await request(app)
          .post(`/api/v1/posts/${post.body.id}/submit-approval`)
          .set(auth(editorA));
        expect(sub.status).toBe(200);
        const stored = await postModel.findById(post.body.id);
        expect(stored.aiMetadata.guardrails.passed).toBe(false);
        expect(stored.aiMetadata.guardrails.violations.some((v) => v.category === "image_guardrails")).toBe(true);
      } finally {
        await businessProfileModel.BusinessProfile.updateOne(
          { workspaceId: wsA.id },
          { $set: { "guardrails.bannedKeywords": ["StoreY"] } }
        );
      }
    });
  });
});
