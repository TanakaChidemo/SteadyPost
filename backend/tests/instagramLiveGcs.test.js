const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const { closeQueues } = require("../src/queue");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const socialAccountModel = require("../src/models/socialAccount.model");
const postModel = require("../src/models/post.model");
const generatedImageModel = require("../src/models/generatedImage.model");
const GcsMediaStore = require("../src/services/media/GcsMediaStore");
const LocalMediaStore = require("../src/services/media/LocalMediaStore");
const { registerMediaStore, resetMediaStore } = require("../src/services/media/mediaStoreRegistry");
const { BaseImageProvider } = require("../src/services/images/BaseImageProvider");
const { imageProviderRegistry } = require("../src/services/images/imageProviderRegistry");
const MetaAdapter = require("../src/services/publishers/MetaAdapter");

jest.setTimeout(30000);

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

function createMockGcsClient() {
  const signedCalls = [];
  const savedObjects = new Map();

  const storageClient = {
    bucket: (bucketName) => ({
      file: (key) => ({
        getSignedUrl: async (opts) => {
          signedCalls.push({ bucketName, key, opts });
          return [`https://storage.googleapis.com/upload-signed/${bucketName}/${key}?X-Goog-Signature=mock`];
        },
        save: async (buffer, opts) => {
          savedObjects.set(`${bucketName}/${key}`, { buffer, opts });
        },
      }),
    }),
  };

  return { storageClient, signedCalls, savedObjects };
}

class StubImageProvider extends BaseImageProvider {
  constructor() {
    super("stub_gcs");
  }
  describe() {
    return { provider: "stub_gcs", label: "Stub", watermarked: false };
  }
  async generateImage() {
    return { buffer: PNG_BYTES, mimeType: "image/png", model: "stub-1" };
  }
}

describe("GCS MediaStore (FW01) & Instagram Live (#31)", () => {
  describe("GcsMediaStore unit tests", () => {
    it("creates V4 signed upload URLs namespaced by workspace and builds public GCS URLs", async () => {
      const { storageClient, signedCalls } = createMockGcsClient();
      const store = new GcsMediaStore({ bucketName: "steadypost-media", storageClient });

      const result = await store.createSignedUploadUrl({
        workspaceId: "ws_bakery_1",
        filename: "croissant.jpg",
        contentType: "image/jpeg",
        size: 102400,
      });

      expect(store.isCloudConfigured()).toBe(true);
      expect(result.key).toMatch(/^media\/ws_bakery_1\/\d+_[a-f0-9]+\.jpg$/);
      expect(result.publicUrl).toBe(`https://storage.googleapis.com/steadypost-media/${result.key}`);
      expect(result.uploadUrl).toContain("X-Goog-Signature=mock");
      expect(result.headers).toEqual({ "Content-Type": "image/jpeg" });
      expect(signedCalls[0].opts).toMatchObject({
        version: "v4",
        action: "write",
        contentType: "image/jpeg",
      });
    });

    it("rejects unsupported MIME types, oversized images, and invalid workspace ids", async () => {
      const { storageClient } = createMockGcsClient();
      const store = new GcsMediaStore({ bucketName: "steadypost-media", storageClient });

      await expect(
        store.createSignedUploadUrl({
          workspaceId: "ws_1",
          filename: "evil.svg",
          contentType: "image/svg+xml",
          size: 512,
        })
      ).rejects.toMatchObject({ status: 400, code: "UNSUPPORTED_MEDIA_TYPE" });

      await expect(
        store.createSignedUploadUrl({
          workspaceId: "ws_1",
          filename: "huge.jpg",
          contentType: "image/jpeg",
          size: 15 * 1024 * 1024,
        })
      ).rejects.toMatchObject({ status: 400, code: "FILE_TOO_LARGE" });

      await expect(
        store.createSignedUploadUrl({
          workspaceId: "../other_ws",
          filename: "photo.jpg",
          contentType: "image/jpeg",
          size: 1024,
        })
      ).rejects.toMatchObject({ status: 400, code: "INVALID_WORKSPACE" });
    });

    it("uploads a buffer to GCS and supports custom publicBaseUrl", async () => {
      const { storageClient, savedObjects } = createMockGcsClient();
      const store = new GcsMediaStore({
        bucketName: "steadypost-media",
        publicBaseUrl: "https://cdn.steadypost.example/",
        storageClient,
      });

      const uploaded = await store.uploadBuffer({
        workspaceId: "ws_99",
        buffer: PNG_BYTES,
        contentType: "image/png",
        filename: "ai.png",
      });

      expect(uploaded.key).toMatch(/^media\/ws_99\/.+\.png$/);
      expect(uploaded.publicUrl).toBe(`https://cdn.steadypost.example/${uploaded.key}`);
      const stored = savedObjects.get(`steadypost-media/${uploaded.key}`);
      expect(stored.buffer.equals(PNG_BYTES)).toBe(true);
      expect(stored.opts.contentType).toBe("image/png");
    });
  });

  describe("MetaAdapter live Instagram publishing, carousel, permalink & honest metrics", () => {
    const liveAccount = {
      accessToken: "page_live_token",
      externalAccountId: "ig_biz_1001",
      isMock: false,
    };
    let originalFetch;
    let originalAppId;

    beforeEach(() => {
      originalFetch = global.fetch;
      originalAppId = process.env.META_APP_ID;
      process.env.META_APP_ID = "meta_test_app";
    });

    afterEach(() => {
      global.fetch = originalFetch;
      if (originalAppId === undefined) delete process.env.META_APP_ID;
      else process.env.META_APP_ID = originalAppId;
    });

    it("publishes a single photo after polling container status until FINISHED", async () => {
      global.fetch = jest
        .fn()
        // 1. Create media container
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "container_1" }) })
        // 2. First status check: IN_PROGRESS
        .mockResolvedValueOnce({ ok: true, json: async () => ({ status_code: "IN_PROGRESS" }) })
        // 3. Second status check: FINISHED
        .mockResolvedValueOnce({ ok: true, json: async () => ({ status_code: "FINISHED" }) })
        // 4. Publish container
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "ig_media_777" }) });

      const adapter = new MetaAdapter("instagram", { igPollIntervalMs: 0, igMaxPollAttempts: 5 });
      const res = await adapter.publish({
        postId: "post_single_ig",
        content: "Fresh coffee every morning",
        hashtags: ["coffee", "#bakery"],
        mediaUrls: ["https://storage.googleapis.com/bucket/coffee.jpg"],
        account: liveAccount,
        platform: "instagram",
      });

      expect(res).toMatchObject({
        platform: "instagram",
        externalId: "ig_media_777",
        isCarousel: false,
        mediaCount: 1,
      });
      expect(global.fetch).toHaveBeenCalledTimes(4);
      const createBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(createBody.image_url).toBe("https://storage.googleapis.com/bucket/coffee.jpg");
      expect(createBody.caption).toContain("#coffee #bakery");
      expect(global.fetch.mock.calls[1][0]).toContain("/container_1?fields=status_code,status");
      expect(global.fetch.mock.calls[3][0]).toContain("/ig_biz_1001/media_publish");
    });

    it("publishes multiple photos as an Instagram carousel", async () => {
      global.fetch = jest
        .fn()
        // Child 1 create + status
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "child_1" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ status_code: "FINISHED" }) })
        // Child 2 create + status
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "child_2" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ status_code: "FINISHED" }) })
        // Parent carousel create + status
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "carousel_parent_1" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ status_code: "FINISHED" }) })
        // Publish parent
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "ig_carousel_999" }) });

      const adapter = new MetaAdapter("instagram", { igPollIntervalMs: 0, igMaxPollAttempts: 3 });
      const res = await adapter.publish({
        postId: "post_carousel_ig",
        content: "Swipe through our weekend bakes!",
        mediaUrls: [
          "https://storage.googleapis.com/bucket/bake1.jpg",
          "https://storage.googleapis.com/bucket/bake2.jpg",
        ],
        account: liveAccount,
        platform: "instagram",
      });

      expect(res).toMatchObject({
        platform: "instagram",
        externalId: "ig_carousel_999",
        isCarousel: true,
        mediaCount: 2,
      });
      const child1Body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(child1Body.is_carousel_item).toBe(true);
      const parentBody = JSON.parse(global.fetch.mock.calls[4][1].body);
      expect(parentBody).toMatchObject({
        media_type: "CAROUSEL",
        children: ["child_1", "child_2"],
        caption: "Swipe through our weekend bakes!",
      });
      const publishBody = JSON.parse(global.fetch.mock.calls[6][1].body);
      expect(publishBody.creation_id).toBe("carousel_parent_1");
    });

    it("fails cleanly if container status is ERROR and does not call media_publish", async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "bad_container" }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ status_code: "ERROR", status: "Unsupported aspect ratio" }),
        });

      const adapter = new MetaAdapter("instagram", { igPollIntervalMs: 0, igMaxPollAttempts: 3 });
      await expect(
        adapter.publish({
          postId: "post_err_ig",
          content: "Test",
          mediaUrls: ["https://storage.googleapis.com/bucket/weird.jpg"],
          account: liveAccount,
          platform: "instagram",
        })
      ).rejects.toThrow(/Instagram media processing failed \(ERROR\): Unsupported aspect ratio/);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it("refuses data: URIs on live Instagram publishing without calling Graph API", async () => {
      global.fetch = jest.fn();
      const adapter = new MetaAdapter("instagram", { igPollIntervalMs: 0 });
      await expect(
        adapter.publish({
          postId: "post_data_uri",
          content: "Inline photo",
          mediaUrls: ["data:image/png;base64,iVBORw0KGgo="],
          account: liveAccount,
          platform: "instagram",
        })
      ).rejects.toThrow(/public HTTPS URL/i);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("returns real Instagram insights when available and never invents reach or clicks", async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ like_count: 14, comments_count: 3 }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: [
              { name: "reach", values: [{ value: 410 }] },
              { name: "shares", values: [{ value: 5 }] },
            ],
          }),
        });

      const adapter = new MetaAdapter("instagram");
      const withInsights = await adapter.getMetrics({
        externalPostId: "ig_media_1",
        account: liveAccount,
        platform: "instagram",
      });
      expect(withInsights).toMatchObject({
        likes: 14,
        comments: 3,
        reach: 410,
        shares: 5,
        clicks: null,
        simulated: false,
      });

      // When insights endpoint returns a permission error, reach/shares/clicks remain null (never estimated)
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ like_count: 10, comments_count: 2 }) })
        .mockResolvedValueOnce({ ok: false, json: async () => ({ error: { code: 10, message: "No insights permission" } }) });

      const withoutInsights = await adapter.getMetrics({
        externalPostId: "ig_media_2",
        account: liveAccount,
        platform: "instagram",
      });
      expect(withoutInsights).toMatchObject({
        likes: 10,
        comments: 2,
        reach: null,
        shares: null,
        clicks: null,
        simulated: false,
      });
    });

    it("keeps live Facebook publishing working unchanged", async () => {
      global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ id: "fb_post_42" }) }));
      const adapter = new MetaAdapter("facebook");
      const res = await adapter.publish({
        postId: "post_fb_ok",
        content: "Still works on Facebook",
        mediaUrls: [],
        account: { accessToken: "fb_tok", externalAccountId: "page_1", isMock: false },
        platform: "facebook",
      });
      expect(res).toMatchObject({ platform: "facebook", externalId: "fb_post_42" });
    });
  });

  describe("API integration: signed uploads, AI images in GCS, Meta upsert & pre-publish validation", () => {
    let ownerA, viewerA, wsA, ownerB, wsB;
    const userIds = [];
    const workspaceIds = [];
    let tempUploadDir;
    let originalFetch;

    beforeAll(async () => {
      await setupTestDB();
      tempUploadDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "steadypost-media-"));

      const uA = await userModel.create({ email: `ig_owner_a_${Date.now()}@test.com`, name: "Owner A" });
      userIds.push(uA.id);
      wsA = await workspaceModel.create({ name: "Bakery A", ownerId: uA.id });
      workspaceIds.push(wsA.id);
      await userModel.setActiveWorkspace(uA.id, wsA.id);
      await membershipModel.create({ workspaceId: wsA.id, userId: uA.id, role: "owner", status: "active" });
      ownerA = { user: uA, token: createToken({ ...uA, activeWorkspaceId: wsA.id }) };

      const vA = await userModel.create({ email: `ig_viewer_a_${Date.now()}@test.com`, name: "Viewer A" });
      userIds.push(vA.id);
      await userModel.setActiveWorkspace(vA.id, wsA.id);
      await membershipModel.create({ workspaceId: wsA.id, userId: vA.id, role: "viewer", status: "active" });
      viewerA = { user: vA, token: createToken({ ...vA, activeWorkspaceId: wsA.id }) };

      const uB = await userModel.create({ email: `ig_owner_b_${Date.now()}@test.com`, name: "Owner B" });
      userIds.push(uB.id);
      wsB = await workspaceModel.create({ name: "Bakery B", ownerId: uB.id });
      workspaceIds.push(wsB.id);
      await userModel.setActiveWorkspace(uB.id, wsB.id);
      await membershipModel.create({ workspaceId: wsB.id, userId: uB.id, role: "owner", status: "active" });
      ownerB = { user: uB, token: createToken({ ...uB, activeWorkspaceId: wsB.id }) };
    });

    beforeEach(() => {
      originalFetch = global.fetch;
      resetMediaStore();
      imageProviderRegistry.resetDefaults();
    });

    afterEach(() => {
      global.fetch = originalFetch;
      resetMediaStore();
      imageProviderRegistry.resetDefaults();
    });

    afterAll(async () => {
      await closeQueues();
      await generatedImageModel.GeneratedImage.deleteMany({ workspaceId: { $in: workspaceIds } });
      await postModel.Post.deleteMany({ workspaceId: { $in: workspaceIds } });
      await socialAccountModel.SocialAccount.deleteMany({ workspaceId: { $in: workspaceIds } });
      await membershipModel.Membership.deleteMany({ workspaceId: { $in: workspaceIds } });
      await workspaceModel.Workspace.deleteMany({ _id: { $in: workspaceIds } });
      await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
      await fs.promises.rm(tempUploadDir, { recursive: true, force: true });
      await teardownTestDB();
    });

    it("issues workspace-isolated GCS signed upload URLs and blocks viewers", async () => {
      const { storageClient } = createMockGcsClient();
      registerMediaStore(new GcsMediaStore({ bucketName: "sp-prod-media", storageClient }));

      const resA = await request(app)
        .post("/api/v1/content/media/upload-url")
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({
          files: [{ filename: "latte.jpg", contentType: "image/jpeg", size: 204800 }],
        });

      expect(resA.status).toBe(200);
      expect(resA.body.provider).toBe("gcs");
      expect(resA.body.uploads).toHaveLength(1);
      expect(resA.body.uploads[0].key).toMatch(new RegExp(`^media/${wsA.id}/`));
      expect(resA.body.uploads[0].publicUrl).toMatch(
        new RegExp(`^https://storage\\.googleapis\\.com/sp-prod-media/media/${wsA.id}/`)
      );

      const resB = await request(app)
        .post("/api/v1/content/media/upload-url")
        .set("Authorization", `Bearer ${ownerB.token}`)
        .send({
          files: [{ filename: "latte.jpg", contentType: "image/jpeg", size: 204800 }],
        });
      expect(resB.status).toBe(200);
      expect(resB.body.uploads[0].key).toMatch(new RegExp(`^media/${wsB.id}/`));
      expect(resB.body.uploads[0].key).not.toContain(wsA.id);

      const viewerRes = await request(app)
        .post("/api/v1/content/media/upload-url")
        .set("Authorization", `Bearer ${viewerA.token}`)
        .send({
          files: [{ filename: "latte.jpg", contentType: "image/jpeg", size: 1024 }],
        });
      expect(viewerRes.status).toBe(403);
    });

    it("supports local signed PUT upload fallback and rejects tampered tokens", async () => {
      const localStore = new LocalMediaStore({ uploadsDir: tempUploadDir });
      registerMediaStore(localStore);

      const urlRes = await request(app)
        .post("/api/v1/content/media/upload-url")
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({
          files: [{ filename: "cake.png", contentType: "image/png", size: PNG_BYTES.length }],
        });

      expect(urlRes.status).toBe(200);
      expect(urlRes.body.provider).toBe("local");
      const uploadPath = new URL(urlRes.body.uploads[0].uploadUrl).pathname +
        new URL(urlRes.body.uploads[0].uploadUrl).search;

      const putRes = await request(app)
        .put(uploadPath)
        .set("Content-Type", "image/png")
        .send(PNG_BYTES);
      expect(putRes.status).toBe(200);
      expect(putRes.body.key).toBe(urlRes.body.uploads[0].key);

      const tamperedRes = await request(app)
        .put("/api/v1/content/media/local-upload?token=invalid.signature")
        .set("Content-Type", "image/png")
        .send(PNG_BYTES);
      expect(tamperedRes.status).toBe(401);
    });

    it("stores AI-generated images in GCS when configured and preserves guardrail lookup", async () => {
      const { storageClient, savedObjects } = createMockGcsClient();
      registerMediaStore(new GcsMediaStore({ bucketName: "sp-ai-bucket", storageClient }));
      imageProviderRegistry.register("stub_gcs", new StubImageProvider());
      imageProviderRegistry.setDefault("stub_gcs");

      const genRes = await request(app)
        .post("/api/v1/ai/images/generate")
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({ prompt: "Warm cinnamon rolls on a wooden board", aspectRatio: "1:1", seed: 123 });

      expect(genRes.status).toBe(201);
      expect(genRes.body.url).toMatch(
        new RegExp(`^https://storage\\.googleapis\\.com/sp-ai-bucket/media/${wsA.id}/.+\\.png$`)
      );
      expect(genRes.body.url).not.toMatch(/^data:/);
      expect(savedObjects.size).toBe(1);

      const records = await generatedImageModel.findForMediaUrls(wsA.id, [genRes.body.url]);
      expect(records).toHaveLength(1);
      expect(records[0].prompt).toBe("Warm cinnamon rolls on a wooden board");
    });

    it("upserts Facebook and Instagram accounts on reconnect instead of adding duplicates", async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            id: "fb_page_1",
            name: "Bakery A Page",
            access_token: "token_v1",
            instagram_business_account: { id: "ig_acc_1", username: "bakery_a" },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            id: "fb_page_1",
            name: "Bakery A Page Renamed",
            access_token: "token_v2",
            instagram_business_account: { id: "ig_acc_1", username: "bakery_a_new" },
          }),
        });

      const first = await request(app)
        .post("/api/v1/auth/oauth/meta/connect")
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({ accessToken: "user_tok_1", pageId: "fb_page_1", targetPlatform: "instagram" });
      expect(first.status).toBe(200);
      expect(first.body.connected).toEqual(["facebook", "instagram"]);

      const second = await request(app)
        .post("/api/v1/auth/oauth/meta/connect")
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({ accessToken: "user_tok_2", pageId: "fb_page_1", targetPlatform: "instagram" });
      expect(second.status).toBe(200);

      const accounts = await socialAccountModel.list({ workspaceId: wsA.id });
      const igAccounts = accounts.filter((a) => a.platform === "instagram");
      const fbAccounts = accounts.filter((a) => a.platform === "facebook");
      expect(igAccounts).toHaveLength(1);
      expect(igAccounts[0].displayName).toBe("@bakery_a_new");
      expect(igAccounts[0].accessToken).toBe("token_v2");
      expect(fbAccounts).toHaveLength(1);
      expect(fbAccounts[0].displayName).toBe("Bakery A Page Renamed");
      expect(fbAccounts[0].accessToken).toBe("token_v2");
    });

    it("refuses text-only and inline data-URI Instagram posts before publishing, and accepts GCS HTTPS posts", async () => {
      const liveIg = await socialAccountModel.create({
        workspaceId: wsA.id,
        ownerId: ownerA.user.id,
        platform: "instagram",
        externalAccountId: "ig_live_validate",
        displayName: "@bakery_live",
        accessToken: "real_ig_token",
      });

      const textOnlyPost = await postModel.create({
        workspaceId: wsA.id,
        authorId: ownerA.user.id,
        channel: "instagram",
        socialAccountId: liveIg.id,
        content: { title: "Text only", body: "No photo attached", mediaUrls: [] },
        status: "draft",
      });

      const textRes = await request(app)
        .post(`/api/v1/posts/${textOnlyPost.id}/publish-now`)
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({});
      expect(textRes.status).toBe(400);
      expect(textRes.body.error).toMatch(/at least one photo/i);

      const dataUriPost = await postModel.create({
        workspaceId: wsA.id,
        authorId: ownerA.user.id,
        channel: "instagram",
        socialAccountId: liveIg.id,
        content: {
          title: "Legacy base64",
          body: "Inline image",
          mediaUrls: [`data:image/png;base64,${PNG_BYTES.toString("base64")}`],
        },
        status: "draft",
      });

      const dataRes = await request(app)
        .post(`/api/v1/posts/${dataUriPost.id}/publish-now`)
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({});
      expect(dataRes.status).toBe(400);
      expect(dataRes.body.error).toMatch(/public HTTPS URL/i);

      const validPost = await postModel.create({
        workspaceId: wsA.id,
        authorId: ownerA.user.id,
        channel: "instagram",
        socialAccountId: liveIg.id,
        content: {
          title: "Scheduled GCS IG",
          body: "Fresh pastry photo",
          mediaUrls: ["https://storage.googleapis.com/sp-prod-media/media/ws/pastry.jpg"],
        },
        status: "draft",
      });

      const scheduledIso = new Date(Date.now() + 20 * 60 * 1000).toISOString();
      const okRes = await request(app)
        .post(`/api/v1/posts/${validPost.id}/publish-now`)
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({ scheduledAt: scheduledIso });
      expect(okRes.status).toBe(202);
      expect(okRes.body.status).toBe("scheduled");
    });
  });
});
