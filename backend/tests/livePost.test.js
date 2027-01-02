const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const { closeQueues } = require("../src/queue");
const { processPublishJob } = require("../src/queue/publishProcessor");
const { adapterRegistry } = require("../src/services/publishers/adapterRegistry");
const BaseAdapter = require("../src/services/publishers/BaseAdapter");
const MetaAdapter = require("../src/services/publishers/MetaAdapter");
const postModel = require("../src/models/post.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const { isSimulatedPublish, isFacebookPermalink } = require("../src/utils/livePost");

jest.setTimeout(30000);

const PERMALINK = "https://www.facebook.com/123456/posts/789";

class TestFacebookAdapter extends BaseAdapter {
  constructor({ externalId = "123456_789", simulated = false, permalink = PERMALINK } = {}) {
    super("facebook");
    this.externalId = externalId;
    this.simulated = simulated;
    this.permalink = permalink;
    this.permalinkCalls = 0;
  }
  async publish() {
    return {
      platform: "facebook",
      externalId: this.externalId,
      simulated: this.simulated,
      publishedAt: new Date().toISOString(),
    };
  }
  async getMetrics() {
    return { reach: 10, likes: 2, comments: 1, shares: 0, clicks: 1 };
  }
  async getPermalink() {
    this.permalinkCalls += 1;
    return this.permalink;
  }
}

describe("livePost helpers (#29)", () => {
  it("treats flagged and simulator-style ids as simulated", () => {
    expect(isSimulatedPublish({ publishSimulated: true, externalPostId: "123_456" })).toBe(true);
    expect(isSimulatedPublish({ externalPostId: "ext_facebook_1700000000000" })).toBe(true);
    expect(isSimulatedPublish({ externalPostId: "facebook_post_1700000000000_42" })).toBe(true);
    expect(isSimulatedPublish({ externalPostId: "mock_facebook_1" })).toBe(true);
  });

  it("treats real Facebook ids as real", () => {
    expect(isSimulatedPublish({ externalPostId: "123456_789" })).toBe(false);
    expect(isSimulatedPublish({ externalPostId: "987654321" })).toBe(false);
    expect(isSimulatedPublish(null)).toBe(false);
  });

  it("only accepts https facebook.com permalinks", () => {
    expect(isFacebookPermalink(PERMALINK)).toBe(true);
    expect(isFacebookPermalink("https://facebook.com/photo.php?fbid=1")).toBe(true);
    expect(isFacebookPermalink("http://www.facebook.com/1/posts/2")).toBe(false);
    expect(isFacebookPermalink("https://facebook.com.evil.example/1")).toBe(false);
    expect(isFacebookPermalink("javascript:alert(1)")).toBe(false);
    expect(isFacebookPermalink(null)).toBe(false);
  });
});

describe("MetaAdapter.getPermalink (#29)", () => {
  const liveAccount = { accessToken: "token", externalAccountId: "page_1", isMock: false };
  let originalFetch;
  let originalAppId;

  beforeEach(() => {
    originalFetch = global.fetch;
    originalAppId = process.env.META_APP_ID;
    process.env.META_APP_ID = "test_app";
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalAppId === undefined) delete process.env.META_APP_ID;
    else process.env.META_APP_ID = originalAppId;
  });

  it("returns the post's permalink_url", async () => {
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ permalink_url: PERMALINK }) }));
    const adapter = new MetaAdapter("facebook");
    await expect(adapter.getPermalink({ externalPostId: "123456_789", account: liveAccount })).resolves.toBe(PERMALINK);
    expect(global.fetch.mock.calls[0][0]).toContain("fields=permalink_url");
  });

  it("falls back to a photo's link", async () => {
    const photoLink = "https://www.facebook.com/photo.php?fbid=555";
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: { message: "no such field" } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ link: photoLink }) });
    const adapter = new MetaAdapter("facebook");
    await expect(adapter.getPermalink({ externalPostId: "555", account: liveAccount })).resolves.toBe(photoLink);
    expect(global.fetch.mock.calls[1][0]).toContain("fields=link");
  });

  it("returns the Instagram post's permalink", async () => {
    const igPermalink = "https://www.instagram.com/p/C9abc123/";
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ permalink: igPermalink }) }));
    const adapter = new MetaAdapter("instagram");
    await expect(
      adapter.getPermalink({ externalPostId: "17890001", account: liveAccount, platform: "instagram" })
    ).resolves.toBe(igPermalink);
    expect(global.fetch.mock.calls[0][0]).toContain("fields=permalink");
  });

  it("returns null without calling Meta for sandbox accounts or unsupported platforms", async () => {
    global.fetch = jest.fn();
    const adapter = new MetaAdapter("facebook");
    await expect(adapter.getPermalink({ externalPostId: "1", account: { isMock: true } })).resolves.toBeNull();
    await expect(
      adapter.getPermalink({ externalPostId: "1", account: liveAccount, platform: "twitter" })
    ).resolves.toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("returns null when Facebook can't be reached", async () => {
    global.fetch = jest.fn(async () => {
      throw new Error("network down");
    });
    const adapter = new MetaAdapter("facebook");
    await expect(adapter.getPermalink({ externalPostId: "1", account: liveAccount })).resolves.toBeNull();
  });
});

describe("MetaAdapter.getMetrics when Facebook refuses (#29)", () => {
  const liveAccount = { accessToken: "token", externalAccountId: "page_1", isMock: false };
  let originalFetch;
  let originalAppId;

  beforeEach(() => {
    originalFetch = global.fetch;
    originalAppId = process.env.META_APP_ID;
    process.env.META_APP_ID = "test_app";
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalAppId === undefined) delete process.env.META_APP_ID;
    else process.env.META_APP_ID = originalAppId;
  });

  function refuse(error) {
    global.fetch = jest.fn(async () => ({ ok: false, json: async () => ({ error }) }));
  }

  it("reports a missing permission instead of inventing numbers", async () => {
    refuse({
      code: 10,
      message: "(#10) This endpoint requires the 'pages_read_user_content' permission",
    });
    const metrics = await new MetaAdapter("facebook").getMetrics({
      externalPostId: "123_456",
      account: liveAccount,
      platform: "facebook",
    });
    expect(metrics.unavailable).toBe(true);
    expect(metrics.reason).toMatch(/pages_read_user_content/);
    expect(metrics.likes).toBeUndefined();
  });

  it("asks for a reconnect when the token expired", async () => {
    refuse({ code: 190, message: "Error validating access token: Session has expired" });
    const metrics = await new MetaAdapter("facebook").getMetrics({
      externalPostId: "123_456",
      account: liveAccount,
      platform: "facebook",
    });
    expect(metrics).toMatchObject({ unavailable: true });
    expect(metrics.reason).toMatch(/Reconnect/);
  });

  it("still returns labelled sandbox numbers for simulated accounts", async () => {
    global.fetch = jest.fn();
    const metrics = await new MetaAdapter("facebook").getMetrics({ externalPostId: "1", account: { isMock: true } });
    expect(metrics.simulated).toBe(true);
    expect(metrics.likes).toBeGreaterThan(0);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe("Published post view (#29)", () => {
  let user, workspace, token, otherWorkspace, otherToken, otherUser;
  const created = [];

  async function makePost(fields = {}, ws = workspace) {
    const post = await postModel.create({
      workspaceId: ws.id,
      authorId: user.id,
      channel: "facebook",
      content: { title: "Live post", body: "Hello from SteadyPost", mediaUrls: [] },
      status: "scheduled",
      ...fields,
    });
    created.push(post.id);
    return post;
  }

  async function publish(post) {
    return processPublishJob({
      id: `job_live_${post.id}`,
      data: {
        postId: post.id,
        platform: "facebook",
        content: post.content.body,
        workspaceId: post.workspaceId,
        options: { metricsFollowUpDelayMs: -1 },
      },
    });
  }

  beforeAll(async () => {
    await setupTestDB();
    const stamp = Date.now();
    user = await userModel.create({ email: `live_${stamp}@example.com`, name: "Live Tester" });
    workspace = await workspaceModel.create({ name: "Live Workspace", ownerId: user.id });
    await userModel.setActiveWorkspace(user.id, workspace.id);
    await membershipModel.create({
      workspaceId: workspace.id,
      userId: user.id,
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    token = createToken({ ...user, activeWorkspaceId: workspace.id });

    otherUser = await userModel.create({ email: `live_other_${stamp}@example.com`, name: "Other" });
    otherWorkspace = await workspaceModel.create({ name: "Other Workspace", ownerId: otherUser.id });
    await userModel.setActiveWorkspace(otherUser.id, otherWorkspace.id);
    await membershipModel.create({
      workspaceId: otherWorkspace.id,
      userId: otherUser.id,
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    otherToken = createToken({ ...otherUser, activeWorkspaceId: otherWorkspace.id });
  });

  afterAll(async () => {
    await closeQueues();
    for (const id of created) await postModel.deleteOne({ _id: id });
    for (const ws of [workspace, otherWorkspace]) {
      if (!ws) continue;
      await workspaceModel.deleteOne({ _id: ws.id });
      await membershipModel.deleteOne({ workspaceId: ws.id });
    }
    adapterRegistry.resetDefaults();
    await teardownTestDB();
  });

  afterEach(() => {
    adapterRegistry.resetDefaults();
  });

  it("saves the permalink when a real post publishes", async () => {
    adapterRegistry.register("facebook", new TestFacebookAdapter());
    const post = await makePost();
    await publish(post);

    const saved = await postModel.findById(post.id);
    expect(saved.status).toBe("published");
    expect(saved.permalinkUrl).toBe(PERMALINK);
    expect(saved.publishSimulated).toBe(false);
  });

  it("marks simulated publishes and doesn't look up a permalink", async () => {
    const adapter = new TestFacebookAdapter({ externalId: "facebook_post_1_1", simulated: true });
    adapterRegistry.register("facebook", adapter);
    const post = await makePost();
    await publish(post);

    const saved = await postModel.findById(post.id);
    expect(saved.publishSimulated).toBe(true);
    expect(saved.permalinkUrl).toBeNull();
    expect(adapter.permalinkCalls).toBe(0);
  });

  it("still publishes when the permalink lookup fails", async () => {
    class FailingPermalinkAdapter extends TestFacebookAdapter {
      async getPermalink() {
        throw new Error("Graph API down");
      }
    }
    adapterRegistry.register("facebook", new FailingPermalinkAdapter());
    const post = await makePost();
    await publish(post);

    const saved = await postModel.findById(post.id);
    expect(saved.status).toBe("published");
    expect(saved.permalinkUrl).toBeNull();
  });

  it("GET /posts/:id/live returns an embeddable Facebook post with its metrics", async () => {
    adapterRegistry.register("facebook", new TestFacebookAdapter());
    const post = await makePost();
    await publish(post);

    const res = await request(app).get(`/api/v1/posts/${post.id}/live`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      postId: post.id,
      channel: "facebook",
      simulated: false,
      permalinkUrl: PERMALINK,
      embeddable: true,
      content: { body: "Hello from SteadyPost" },
    });
    expect(res.body.latestMetrics).toMatchObject({ likes: 2, comments: 1 });
  });

  it("looks up and saves the permalink of a post published before #29", async () => {
    const adapter = new TestFacebookAdapter();
    adapterRegistry.register("facebook", adapter);
    const post = await makePost({ status: "published", externalPostId: "123456_789", publishedAt: new Date() });

    const res = await request(app).get(`/api/v1/posts/${post.id}/live`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.permalinkUrl).toBe(PERMALINK);
    expect(adapter.permalinkCalls).toBe(1);
    expect((await postModel.findById(post.id)).permalinkUrl).toBe(PERMALINK);

    await request(app).get(`/api/v1/posts/${post.id}/live`).set("Authorization", `Bearer ${token}`);
    expect(adapter.permalinkCalls).toBe(1);
  });

  it("reports simulated posts as not embeddable", async () => {
    const post = await makePost({
      status: "published",
      externalPostId: "ext_facebook_1700000000000",
      publishedAt: new Date(),
    });
    const res = await request(app).get(`/api/v1/posts/${post.id}/live`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ simulated: true, embeddable: false, permalinkUrl: null });
  });

  it("records why metrics are unavailable, keeps the last snapshot, and clears it on success", async () => {
    class RefusingAdapter extends TestFacebookAdapter {
      async getMetrics() {
        return { unavailable: true, reason: "Needs pages_read_user_content" };
      }
    }
    adapterRegistry.register("facebook", new RefusingAdapter());
    const post = await makePost();
    await publish(post);

    let live = await request(app).get(`/api/v1/posts/${post.id}/live`).set("Authorization", `Bearer ${token}`);
    expect(live.body.latestMetrics).toBeNull();
    expect(live.body.metricsError.reason).toBe("Needs pages_read_user_content");

    adapterRegistry.register("facebook", new TestFacebookAdapter());
    const ok = await request(app)
      .post(`/api/v1/posts/${post.id}/metrics/refresh`)
      .set("Authorization", `Bearer ${token}`);
    expect(ok.status).toBe(200);
    expect(ok.body.metricsError).toBeNull();
    expect(ok.body.latestMetrics).toMatchObject({ likes: 2, simulated: false });

    adapterRegistry.register("facebook", new RefusingAdapter());
    const refused = await request(app)
      .post(`/api/v1/posts/${post.id}/metrics/refresh`)
      .set("Authorization", `Bearer ${token}`);
    expect(refused.status).toBe(200);
    expect(refused.body.snapshot).toBeNull();
    expect(refused.body.metricsError.reason).toBe("Needs pages_read_user_content");
    expect(refused.body.latestMetrics).toMatchObject({ likes: 2 });

    live = await request(app).get(`/api/v1/posts/${post.id}/live`).set("Authorization", `Bearer ${token}`);
    expect(live.body.metricsError.reason).toBe("Needs pages_read_user_content");
  });

  it("labels sandbox metrics as simulated", async () => {
    class SandboxMetricsAdapter extends TestFacebookAdapter {
      async getMetrics() {
        return { reach: 5, likes: 1, comments: 0, shares: 0, clicks: 0, simulated: true };
      }
    }
    adapterRegistry.register("facebook", new SandboxMetricsAdapter());
    const post = await makePost();
    await publish(post);
    const res = await request(app).get(`/api/v1/posts/${post.id}/metrics`).set("Authorization", `Bearer ${token}`);
    expect(res.body.latestMetrics.simulated).toBe(true);
    expect(res.body.metricsError).toBeNull();
  });

  it("refuses posts that aren't published", async () => {
    const post = await makePost({ status: "draft" });
    const res = await request(app).get(`/api/v1/posts/${post.id}/live`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it("hides another workspace's posts", async () => {
    const post = await makePost({ status: "published", externalPostId: "123456_789", permalinkUrl: PERMALINK });
    const res = await request(app)
      .get(`/api/v1/posts/${post.id}/live`)
      .set("Authorization", `Bearer ${otherToken}`);
    expect(res.status).toBe(404);
  });
});
