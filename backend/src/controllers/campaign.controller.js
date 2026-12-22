const { z } = require("zod");
const campaignModel = require("../models/campaign.model");
const postModel = require("../models/post.model");
const businessProfileModel = require("../models/businessProfile.model");
const socialAccountModel = require("../models/socialAccount.model");
const approvalEventModel = require("../models/approvalEvent.model");
const userModel = require("../models/user.model");
const campaignPlannerService = require("../services/campaignPlanner.service");
const monthlyPlannerService = require("../services/monthlyPlanner.service");
const guardrailsService = require("../services/guardrails/guardrailsService");
const approvalService = require("../services/approval.service");
const { validateAccountWorkspaceOwnership } = require("../utils/workspaceValidation");

const ALLOWED_CHANNELS = ["twitter", "linkedin", "instagram", "facebook", "gbp", "google_business"];
const CAMPAIGN_STATUSES = ["planning", "active", "completed", "paused"];

const plannedPostInputSchema = z.object({
  title: z.string().trim().max(200).optional(),
  body: z.string().trim().min(1, "Post body is required").max(5000),
  channel: z.enum(ALLOWED_CHANNELS),
  scheduledAt: z.string().datetime().optional().nullable(),
  hashtags: z.array(z.string()).optional(),
  mediaUrls: z.array(z.string()).optional(),
  pillar: z.string().max(120).optional(),
  category: z.enum(["seasonal", "promotion", "offer", "testimonial"]).optional(),
  callToAction: z.string().max(200).optional(),
  socialAccountId: z.string().optional().nullable(),
});

const monthlyPlanSchema = z.object({
  month: z.string().trim().regex(/^\d{4}-\d{2}$/, "month must be YYYY-MM").optional(),
  name: z.string().trim().max(160).optional(),
  channels: z.array(z.string()).optional(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  postsPerWeek: z.coerce.number().int().min(1).max(14).optional(),
  totalPosts: z.coerce.number().int().min(1).max(60).optional().nullable(),
  tone: z.string().trim().max(60).optional(),
  categories: z.array(z.enum(["seasonal", "promotion", "offer", "testimonial"])).min(1).optional(),
  events: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        date: z.string().trim().max(30).optional().nullable(),
        notes: z.string().trim().max(400).optional(),
      })
    )
    .max(20)
    .optional(),
  promotions: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        details: z.string().trim().max(400).optional(),
      })
    )
    .max(20)
    .optional(),
  offers: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        details: z.string().trim().max(400).optional(),
        codeOrCta: z.string().trim().max(120).optional(),
      })
    )
    .max(20)
    .optional(),
  testimonials: z
    .array(
      z.object({
        quote: z.string().trim().min(1).max(600),
        author: z.string().trim().max(120).optional(),
      })
    )
    .max(20)
    .optional(),
  notes: z.string().trim().max(1000).optional(),
  save: z.boolean().optional(),
  modelProvider: z.string().optional().nullable(),
});

const planCampaignSchema = z.object({
  goal: z.string().trim().min(1, "Campaign goal is required").max(2000),
  name: z.string().trim().max(160).optional(),
  channels: z.array(z.string()).optional(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  postsPerWeek: z.coerce.number().int().min(1).max(21).optional(),
  totalPosts: z.coerce.number().int().min(1).max(30).optional().nullable(),
  tone: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(1000).optional(),
  save: z.boolean().optional(),
  modelProvider: z.string().optional().nullable(),
});

const createCampaignSchema = z.object({
  name: z.string().trim().min(1, "Campaign name is required").max(160),
  goal: z.string().trim().max(2000).optional().default(""),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  status: z.enum(CAMPAIGN_STATUSES).optional().default("planning"),
  planType: z.enum(["goal", "monthly"]).optional().default("goal"),
  channels: z.array(z.string()).optional(),
  tone: z.string().trim().max(60).optional().default(""),
  postsPerWeek: z.coerce.number().int().min(1).max(21).optional().default(5),
  strategySummary: z.string().trim().max(2000).optional().default(""),
  contentPillars: z.array(z.string().trim().max(120)).max(10).optional().default([]),
  budget: z.number().nonnegative().optional().nullable(),
  aiMetadata: z.record(z.any()).optional(),
  posts: z.array(plannedPostInputSchema).max(60).optional(),
});

const updateCampaignSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  goal: z.string().trim().max(2000).optional(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  status: z.enum(CAMPAIGN_STATUSES).optional(),
  channels: z.array(z.string()).optional(),
  tone: z.string().trim().max(60).optional(),
  postsPerWeek: z.coerce.number().int().min(1).max(21).optional(),
  strategySummary: z.string().trim().max(2000).optional(),
  contentPillars: z.array(z.string().trim().max(120)).max(10).optional(),
  budget: z.number().nonnegative().optional().nullable(),
});

const addPostsSchema = z.object({
  postIds: z.array(z.string().min(1)).max(60).optional(),
  posts: z.array(plannedPostInputSchema).max(60).optional(),
});

function summarizePostStats(posts) {
  const stats = {
    total: posts.length,
    draft: 0,
    pending_approval: 0,
    changes_requested: 0,
    approved: 0,
    scheduled: 0,
    publishing: 0,
    published: 0,
    failed: 0,
    rejected: 0,
  };
  for (const p of posts) {
    if (stats[p.status] !== undefined) stats[p.status] += 1;
  }
  return stats;
}

function sortCampaignPosts(posts) {
  return [...posts].sort((a, b) => {
    const aTime = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
  });
}

async function resolveWorkspaceAccountMap(workspaceId) {
  const accounts = await socialAccountModel.list({ workspaceId });
  const byPlatform = new Map();
  for (const acc of accounts) {
    const norm = campaignPlannerService.normalizeChannel(acc.platform);
    if (norm && !byPlatform.has(norm)) {
      byPlatform.set(norm, acc.id);
    }
  }
  return byPlatform;
}

async function namesFor(userIds) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const users = await userModel.User.find({ _id: { $in: ids } }, { name: 1, email: 1 }).lean();
  return new Map(users.map((u) => [u._id, u.name || u.email]));
}

async function enrichPosts(posts) {
  if (!posts.length) return [];
  const latest = await approvalEventModel.latestByPostIds(posts.map((p) => p.id));
  const actorNames = await namesFor([...latest.values()].map((e) => e.actorId));
  const authors = await namesFor(posts.map((p) => p.authorId));

  return posts.map((p) => {
    const evt = latest.get(p.id);
    return {
      ...p,
      authorName: authors.get(p.authorId) || "Former member",
      lastApprovalEvent: evt ? { ...evt, actorName: actorNames.get(evt.actorId) || "Former member" } : null,
    };
  });
}

async function persistCampaignPosts({ workspaceId, userId, campaignId, posts, profile, accountMap, defaultAiMeta = {} }) {
  if (!Array.isArray(posts) || posts.length === 0) return [];
  const docsToInsert = await Promise.all(
    posts.map(async (item) => {
      const channel = campaignPlannerService.normalizeChannel(item.channel) || item.channel;
      const body = String(item.body || "").trim();
      const hashtags = Array.isArray(item.hashtags) ? item.hashtags : [];
      const mediaUrls = Array.isArray(item.mediaUrls) ? item.mediaUrls : [];

      const guardrails =
        item.guardrails ||
        (await guardrailsService.auditDraft({
          content: body,
          channel,
          mediaUrls,
          hashtags,
          workspaceId,
          profile,
        }));

      let matchedAccountId = null;
      if (item.socialAccountId) {
        await validateAccountWorkspaceOwnership({
          socialAccountId: item.socialAccountId,
          workspaceId,
          userId,
        });
        matchedAccountId = item.socialAccountId;
      } else if (accountMap && accountMap.has(channel)) {
        matchedAccountId = accountMap.get(channel);
      }

      return {
        workspaceId,
        authorId: userId,
        campaignId,
        channel,
        socialAccountId: matchedAccountId,
        content: {
          title: item.title || `${item.pillar || "Campaign"} Post (${channel})`,
          body,
          mediaUrls,
          hashtags,
        },
        status: "draft",
        scheduledAt: item.scheduledAt ? new Date(item.scheduledAt) : null,
        origin: "campaign",
        aiMetadata: {
          ...defaultAiMeta,
          ...(item.provider ? { provider: item.provider } : {}),
          ...(item.model ? { model: item.model } : {}),
          ...(item.pillar ? { pillar: item.pillar } : {}),
          ...(item.category ? { category: item.category } : {}),
          ...(item.callToAction ? { callToAction: item.callToAction } : {}),
          guardrails,
        },
        versions: [{ body, editedAt: new Date(), editedBy: userId }],
      };
    })
  );

  return postModel.createMany(docsToInsert);
}

/**
 * POST /campaigns/plan
 * Generates a goal-based multi-post, multi-channel campaign plan (F02, #14).
 * When `save: true`, persists the Campaign and all generated draft Posts.
 */
async function plan(req, res) {
  const parsed = planCampaignSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const {
    goal,
    name,
    channels,
    startDate,
    endDate,
    postsPerWeek,
    totalPosts,
    tone,
    notes,
    save = false,
    modelProvider,
  } = parsed.data;

  const [profile, accountMap] = await Promise.all([
    businessProfileModel.findByWorkspaceId(req.workspaceId),
    resolveWorkspaceAccountMap(req.workspaceId),
  ]);

  // If no channels specified, prefer connected workspace channels, then profile.activeChannels
  let requestedChannels = channels;
  if (!requestedChannels) {
    const connected = [...accountMap.keys()];
    if (connected.length > 0) {
      requestedChannels = connected;
    }
  }

  let generatedPlan;
  try {
    generatedPlan = await campaignPlannerService.generateCampaignPlan({
      goal,
      name,
      channels: requestedChannels,
      startDate,
      endDate,
      postsPerWeek,
      totalPosts,
      tone,
      notes,
      businessProfile: profile,
      workspaceId: req.workspaceId,
      modelProvider,
    });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }

  if (!save) {
    return res.json({ plan: generatedPlan });
  }

  const campaign = await campaignModel.create({
    workspaceId: req.workspaceId,
    name: generatedPlan.name,
    goal: generatedPlan.goal,
    startDate: new Date(generatedPlan.startDate),
    endDate: new Date(generatedPlan.endDate),
    status: "planning",
    channels: generatedPlan.channels,
    tone: generatedPlan.tone,
    postsPerWeek: generatedPlan.postsPerWeek,
    strategySummary: generatedPlan.strategySummary,
    contentPillars: generatedPlan.contentPillars,
    createdBy: req.user.id,
    aiMetadata: {
      provider: generatedPlan.provider,
      model: generatedPlan.model,
      generatedAt: generatedPlan.generatedAt,
    },
  });

  const savedPosts = await persistCampaignPosts({
    workspaceId: req.workspaceId,
    userId: req.user.id,
    campaignId: campaign.id,
    posts: generatedPlan.posts,
    profile,
    accountMap,
    defaultAiMeta: {
      provider: generatedPlan.provider,
      model: generatedPlan.model,
      tone: generatedPlan.tone,
      generatedAt: generatedPlan.generatedAt,
    },
  });

  const ordered = sortCampaignPosts(savedPosts);
  return res.status(201).json({
    campaign: {
      ...campaign,
      postStats: summarizePostStats(ordered),
    },
    posts: ordered,
    plan: generatedPlan,
  });
}

/**
 * GET /campaigns
 */
async function list(req, res) {
  const { status } = req.query;
  if (status && !CAMPAIGN_STATUSES.includes(status)) {
    return res.status(400).json({ error: `Invalid status filter. Allowed: ${CAMPAIGN_STATUSES.join(", ")}` });
  }

  const campaigns = await campaignModel.findByWorkspaceId(req.workspaceId, status);
  if (campaigns.length === 0) {
    return res.json({ items: [] });
  }

  const campaignIds = campaigns.map((c) => c.id);
  const linkedPosts = await postModel.Post.find(
    { workspaceId: req.workspaceId, campaignId: { $in: campaignIds } },
    { campaignId: 1, status: 1, channel: 1, scheduledAt: 1 }
  ).lean();

  const postsByCampaign = new Map();
  for (const post of linkedPosts) {
    const cid = post.campaignId;
    if (!postsByCampaign.has(cid)) postsByCampaign.set(cid, []);
    postsByCampaign.get(cid).push(post);
  }

  const items = campaigns.map((campaign) => {
    const cPosts = postsByCampaign.get(campaign.id) || [];
    const postChannels = [...new Set(cPosts.map((p) => p.channel).filter(Boolean))];
    return {
      ...campaign,
      channels: campaign.channels?.length ? campaign.channels : postChannels,
      postStats: summarizePostStats(cPosts),
    };
  });

  return res.json({ items });
}

/**
 * POST /campaigns
 * Creates a campaign manually or saves a user-reviewed campaign plan along with its posts.
 */
async function create(req, res) {
  const parsed = createCampaignSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const {
    name,
    goal,
    startDate,
    endDate,
    status,
    planType = "goal",
    channels,
    tone,
    postsPerWeek,
    strategySummary,
    contentPillars,
    budget = null,
    aiMetadata = {},
    posts = [],
  } = parsed.data;

  let parsedStart = null;
  let parsedEnd = null;
  if (startDate || endDate) {
    try {
      const window = campaignPlannerService.resolveDateWindow({
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
      parsedStart = startDate ? window.startDate : null;
      parsedEnd = endDate ? window.endDate : null;
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  }

  let normalizedChannels = [];
  if (Array.isArray(channels) && channels.length > 0) {
    try {
      normalizedChannels = campaignPlannerService.normalizeChannels(channels);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  } else if (posts.length > 0) {
    normalizedChannels = [
      ...new Set(posts.map((p) => campaignPlannerService.normalizeChannel(p.channel)).filter(Boolean)),
    ];
  }

  const campaign = await campaignModel.create({
    workspaceId: req.workspaceId,
    name,
    goal,
    startDate: parsedStart,
    endDate: parsedEnd,
    status,
    planType,
    channels: normalizedChannels,
    tone,
    postsPerWeek,
    strategySummary,
    contentPillars,
    budget,
    createdBy: req.user.id,
    aiMetadata,
  });

  let savedPosts = [];
  if (posts.length > 0) {
    const [profile, accountMap] = await Promise.all([
      businessProfileModel.findByWorkspaceId(req.workspaceId),
      resolveWorkspaceAccountMap(req.workspaceId),
    ]);
    try {
      savedPosts = await persistCampaignPosts({
        workspaceId: req.workspaceId,
        userId: req.user.id,
        campaignId: campaign.id,
        posts,
        profile,
        accountMap,
        defaultAiMeta: { tone },
      });
    } catch (err) {
      await campaignModel.deleteOne({ _id: campaign.id, workspaceId: req.workspaceId });
      return res.status(err.status || 403).json({ error: err.message });
    }
  }

  const ordered = sortCampaignPosts(savedPosts);
  return res.status(201).json({
    ...campaign,
    postStats: summarizePostStats(ordered),
    posts: ordered,
  });
}

/**
 * GET /campaigns/:id
 */
async function getById(req, res) {
  const campaign = await campaignModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!campaign) {
    return res.status(404).json({ error: "Campaign not found" });
  }

  const rawPosts = await postModel.findByWorkspaceId(req.workspaceId, {
    campaignId: campaign.id,
    limit: 200,
  });
  const ordered = sortCampaignPosts(rawPosts);
  const enriched = await enrichPosts(ordered);

  return res.json({
    ...campaign,
    postStats: summarizePostStats(enriched),
    posts: enriched,
  });
}

/**
 * PUT /campaigns/:id
 */
async function update(req, res) {
  const campaign = await campaignModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!campaign) {
    return res.status(404).json({ error: "Campaign not found" });
  }

  const parsed = updateCampaignSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const updates = {};
  const data = parsed.data;
  if (data.name !== undefined) updates.name = data.name;
  if (data.goal !== undefined) updates.goal = data.goal;
  if (data.status !== undefined) updates.status = data.status;
  if (data.tone !== undefined) updates.tone = data.tone;
  if (data.postsPerWeek !== undefined) updates.postsPerWeek = data.postsPerWeek;
  if (data.strategySummary !== undefined) updates.strategySummary = data.strategySummary;
  if (data.contentPillars !== undefined) updates.contentPillars = data.contentPillars;
  if (data.budget !== undefined) updates.budget = data.budget;

  if (data.channels !== undefined) {
    try {
      updates.channels = data.channels.length ? campaignPlannerService.normalizeChannels(data.channels) : [];
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  }

  if (data.startDate !== undefined || data.endDate !== undefined) {
    const nextStart =
      data.startDate === null ? null : data.startDate !== undefined ? new Date(data.startDate) : campaign.startDate;
    const nextEnd =
      data.endDate === null ? null : data.endDate !== undefined ? new Date(data.endDate) : campaign.endDate;

    if (nextStart && Number.isNaN(new Date(nextStart).getTime())) {
      return res.status(400).json({ error: "Invalid startDate" });
    }
    if (nextEnd && Number.isNaN(new Date(nextEnd).getTime())) {
      return res.status(400).json({ error: "Invalid endDate" });
    }
    if (nextStart && nextEnd && new Date(nextEnd).getTime() < new Date(nextStart).getTime()) {
      return res.status(400).json({ error: "endDate must be on or after startDate" });
    }
    if (data.startDate !== undefined) updates.startDate = nextStart;
    if (data.endDate !== undefined) updates.endDate = nextEnd;
  }

  const updated = await campaignModel.updateById(campaign.id, updates);
  const rawPosts = await postModel.findByWorkspaceId(req.workspaceId, { campaignId: campaign.id, limit: 200 });
  return res.json({
    ...updated,
    postStats: summarizePostStats(rawPosts),
  });
}

/**
 * DELETE /campaigns/:id
 * By default unlinks posts (campaignId = null) so scheduled/published posts are never lost.
 * Pass ?deleteDrafts=true to remove draft posts while unlinking any non-draft posts.
 */
async function remove(req, res) {
  const campaign = await campaignModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!campaign) {
    return res.status(404).json({ error: "Campaign not found" });
  }

  const deleteDrafts = String(req.query.deleteDrafts || "").toLowerCase() === "true";
  let deletedDraftsCount = 0;
  let unlinkedCount = 0;

  if (deleteDrafts) {
    const delRes = await postModel.Post.deleteMany({
      workspaceId: req.workspaceId,
      campaignId: campaign.id,
      status: "draft",
    });
    deletedDraftsCount = delRes.deletedCount || 0;
  }

  const unlinkRes = await postModel.Post.updateMany(
    { workspaceId: req.workspaceId, campaignId: campaign.id },
    { $set: { campaignId: null } }
  );
  unlinkedCount = unlinkRes.modifiedCount || 0;

  await campaignModel.deleteOne({ _id: campaign.id, workspaceId: req.workspaceId });

  return res.json({
    deleted: true,
    id: campaign.id,
    deletedDraftsCount,
    unlinkedCount,
  });
}

/**
 * POST /campaigns/:id/posts
 * Attaches existing workspace posts and/or creates new campaign posts.
 */
async function addPosts(req, res) {
  const campaign = await campaignModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!campaign) {
    return res.status(404).json({ error: "Campaign not found" });
  }

  const parsed = addPostsSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const { postIds = [], posts = [] } = parsed.data;
  if (postIds.length === 0 && posts.length === 0) {
    return res.status(400).json({ error: "Provide `postIds` to attach or `posts` to create" });
  }

  const attached = [];
  if (postIds.length > 0) {
    const uniqueIds = [...new Set(postIds)];
    const found = await postModel.Post.find({
      _id: { $in: uniqueIds },
      workspaceId: req.workspaceId,
    }).lean();

    if (found.length !== uniqueIds.length) {
      return res.status(404).json({ error: "One or more posts were not found in this workspace" });
    }

    await postModel.Post.updateMany(
      { _id: { $in: uniqueIds }, workspaceId: req.workspaceId },
      { $set: { campaignId: campaign.id } }
    );
    const updatedDocs = await postModel.Post.find({
      _id: { $in: uniqueIds },
      workspaceId: req.workspaceId,
    }).lean();
    attached.push(...updatedDocs.map((d) => ({ ...d, id: d._id })));
  }

  let created = [];
  if (posts.length > 0) {
    const [profile, accountMap] = await Promise.all([
      businessProfileModel.findByWorkspaceId(req.workspaceId),
      resolveWorkspaceAccountMap(req.workspaceId),
    ]);
    try {
      created = await persistCampaignPosts({
        workspaceId: req.workspaceId,
        userId: req.user.id,
        campaignId: campaign.id,
        posts,
        profile,
        accountMap,
        defaultAiMeta: { tone: campaign.tone || "professional" },
      });
    } catch (err) {
      return res.status(err.status || 403).json({ error: err.message });
    }
  }

  return res.status(201).json({
    campaignId: campaign.id,
    attached,
    created,
  });
}

/**
 * POST /campaigns/:id/submit-all
 * Submits every draft / changes_requested / rejected post in the campaign for approval.
 */
async function submitAll(req, res) {
  const campaign = await campaignModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!campaign) {
    return res.status(404).json({ error: "Campaign not found" });
  }

  const comment = String(req.body?.comment || "").trim();
  const posts = await postModel.findByWorkspaceId(req.workspaceId, { campaignId: campaign.id, limit: 200 });
  const eligible = posts.filter((p) => ["draft", "changes_requested", "rejected"].includes(p.status));

  const submitted = [];
  const skipped = [];

  for (const post of eligible) {
    try {
      const result = await approvalService.applyApprovalAction({
        workspaceId: req.workspaceId,
        postId: post.id,
        actorId: req.user.id,
        role: req.membership.role,
        action: "submit",
        comment,
      });
      submitted.push(result.post);
    } catch (err) {
      skipped.push({ postId: post.id, reason: err.message });
    }
  }

  return res.json({
    campaignId: campaign.id,
    submittedCount: submitted.length,
    skippedCount: skipped.length,
    submitted,
    skipped,
  });
}

/**
 * POST /campaigns/:id/approve-all
 * Owner approves every draft and pending_approval post in the campaign.
 * Posts with `scheduledAt` automatically enter `scheduled` and queue publish jobs via approvalService.
 */
async function approveAll(req, res) {
  const campaign = await campaignModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!campaign) {
    return res.status(404).json({ error: "Campaign not found" });
  }

  const comment = String(req.body?.comment || "").trim();
  const posts = await postModel.findByWorkspaceId(req.workspaceId, { campaignId: campaign.id, limit: 200 });
  const eligible = posts.filter((p) => ["draft", "pending_approval"].includes(p.status));

  const approved = [];
  const skipped = [];

  for (const post of eligible) {
    try {
      if (post.status === "draft") {
        await approvalService.applyApprovalAction({
          workspaceId: req.workspaceId,
          postId: post.id,
          actorId: req.user.id,
          role: req.membership.role,
          action: "submit",
          comment: comment || "Submitted as part of campaign bulk approval",
        });
      }
      const result = await approvalService.applyApprovalAction({
        workspaceId: req.workspaceId,
        postId: post.id,
        actorId: req.user.id,
        role: req.membership.role,
        action: "approve",
        comment,
      });
      approved.push(result.post);
    } catch (err) {
      skipped.push({ postId: post.id, reason: err.message });
    }
  }

  let updatedCampaign = campaign;
  if (approved.length > 0) {
    const patch = {
      approvedAt: campaign.approvedAt || new Date(),
      approvedBy: campaign.approvedBy || req.user.id,
    };
    if (campaign.status === "planning") {
      patch.status = "active";
    }
    updatedCampaign = await campaignModel.updateById(campaign.id, patch);
  }

  return res.json({
    campaign: updatedCampaign,
    campaignId: campaign.id,
    approvedCount: approved.length,
    skippedCount: skipped.length,
    approved,
    skipped,
  });
}

/**
 * GET /campaigns/monthly-suggestions?month=YYYY-MM
 * Returns suggested seasonal and local events for a target month (#16).
 */
async function monthlySuggestions(req, res) {
  const rawMonth = req.query.month ? String(req.query.month) : monthlyPlannerService.getDefaultMonthKey();
  if (!monthlyPlannerService.parseMonthKey(rawMonth)) {
    return res.status(400).json({ error: "Invalid month format. Expected YYYY-MM" });
  }
  const profile = await businessProfileModel.findByWorkspaceId(req.workspaceId);
  const events = monthlyPlannerService.getSeasonalEventsForMonth(rawMonth, profile);
  return res.json({
    month: rawMonth,
    categories: Object.values(monthlyPlannerService.MONTHLY_CATEGORIES),
    events,
  });
}

/**
 * POST /campaigns/monthly-plan
 * Plans a full month of content in one sitting (#16): seasonal/local events,
 * promotions, offers, and testimonials. When `save: true`, persists Campaign + Posts.
 */
async function monthlyPlan(req, res) {
  const parsed = monthlyPlanSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const {
    month,
    name,
    channels,
    startDate,
    endDate,
    postsPerWeek,
    totalPosts,
    tone,
    categories,
    events,
    promotions,
    offers,
    testimonials,
    notes,
    save = false,
    modelProvider,
  } = parsed.data;

  const [profile, accountMap] = await Promise.all([
    businessProfileModel.findByWorkspaceId(req.workspaceId),
    resolveWorkspaceAccountMap(req.workspaceId),
  ]);

  let requestedChannels = channels;
  if (!requestedChannels) {
    const connected = [...accountMap.keys()];
    if (connected.length > 0) {
      requestedChannels = connected;
    }
  }

  let generatedPlan;
  try {
    generatedPlan = await monthlyPlannerService.generateMonthlyPlan({
      month,
      name,
      channels: requestedChannels,
      startDate,
      endDate,
      postsPerWeek,
      totalPosts,
      tone,
      categories,
      events,
      promotions,
      offers,
      testimonials,
      notes,
      businessProfile: profile,
      workspaceId: req.workspaceId,
      modelProvider,
    });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }

  if (!save) {
    return res.json({ plan: generatedPlan });
  }

  const campaign = await campaignModel.create({
    workspaceId: req.workspaceId,
    name: generatedPlan.name,
    goal: generatedPlan.goal,
    startDate: new Date(generatedPlan.startDate),
    endDate: new Date(generatedPlan.endDate),
    status: "planning",
    planType: "monthly",
    channels: generatedPlan.channels,
    tone: generatedPlan.tone,
    postsPerWeek: generatedPlan.postsPerWeek,
    strategySummary: generatedPlan.strategySummary,
    contentPillars: generatedPlan.contentPillars,
    createdBy: req.user.id,
    aiMetadata: {
      planType: "monthly",
      month: generatedPlan.month,
      categories: generatedPlan.categories,
      categoryBreakdown: generatedPlan.categoryBreakdown,
      provider: generatedPlan.provider,
      model: generatedPlan.model,
      generatedAt: generatedPlan.generatedAt,
    },
  });

  const savedPosts = await persistCampaignPosts({
    workspaceId: req.workspaceId,
    userId: req.user.id,
    campaignId: campaign.id,
    posts: generatedPlan.posts,
    profile,
    accountMap,
    defaultAiMeta: {
      planType: "monthly",
      month: generatedPlan.month,
      provider: generatedPlan.provider,
      model: generatedPlan.model,
      tone: generatedPlan.tone,
      generatedAt: generatedPlan.generatedAt,
    },
  });

  const ordered = sortCampaignPosts(savedPosts);
  return res.status(201).json({
    campaign: {
      ...campaign,
      postStats: summarizePostStats(ordered),
    },
    posts: ordered,
    plan: generatedPlan,
  });
}

/**
 * POST /campaigns/:id/auto-publish
 * Owner-only toggle (#25): allows Editors to publish approved posts from an
 * already-approved campaign without a second sign-off.
 */
async function setAutoPublish(req, res) {
  const parsed = z.object({ allowEditorAutoPublish: z.boolean() }).safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const campaign = await campaignModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!campaign) {
    return res.status(404).json({ error: "Campaign not found" });
  }

  const { allowEditorAutoPublish } = parsed.data;
  const patch = { allowEditorAutoPublish };

  if (allowEditorAutoPublish) {
    let isApproved = Boolean(campaign.approvedAt);
    if (!isApproved && campaign.status === "active") {
      const posts = await postModel.findByWorkspaceId(req.workspaceId, {
        campaignId: campaign.id,
        limit: 50,
      });
      isApproved = posts.some((p) => ["approved", "scheduled", "published"].includes(p.status));
    }
    if (!isApproved) {
      return res.status(409).json({
        error: "Campaign must be approved by an Owner before enabling editor auto-publish.",
      });
    }
    if (!campaign.approvedAt) {
      patch.approvedAt = new Date();
      patch.approvedBy = req.user.id;
    }
  }

  const updated = await campaignModel.updateById(campaign.id, patch);
  return res.json({ campaign: updated });
}

module.exports = {
  plan,
  monthlySuggestions,
  monthlyPlan,
  list,
  create,
  getById,
  update,
  remove,
  addPosts,
  submitAll,
  approveAll,
  setAutoPublish,
};
