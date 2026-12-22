const { z } = require("zod");
const inquiryModel = require("../models/inquiry.model");
const smartLinkModel = require("../models/smartLink.model");
const postModel = require("../models/post.model");
const smartLinkService = require("../services/smartLink.service");
const { sanitizePlainText } = require("../services/inquiryValidation.service");

const updateInquirySchema = z.object({
  status: z.enum(inquiryModel.INQUIRY_STATUSES).optional(),
  type: z.enum(inquiryModel.INQUIRY_TYPES).optional(),
  value: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      if (v === null || v === "") return null;
      const num = Number(v);
      return Number.isFinite(num) ? num : NaN;
    })
    .refine((v) => v === undefined || v === null || (Number.isFinite(v) && v >= 0 && v <= 1_000_000_000), {
      message: "Value must be a valid non-negative number",
    }),
  notes: z
    .string()
    .max(2000, "Notes must be 2000 characters or fewer")
    .transform(sanitizePlainText)
    .optional(),
});

async function enrichInquiries(inquiries, workspaceId) {
  if (!inquiries.length) return [];
  const postIds = [...new Set(inquiries.map((i) => i.postId).filter(Boolean))];
  const linkIds = [...new Set(inquiries.map((i) => i.smartLinkId).filter(Boolean))];

  const [posts, links] = await Promise.all([
    postIds.length
      ? postModel.Post.find({ _id: { $in: postIds }, workspaceId }, { content: 1, channel: 1, status: 1 }).lean()
      : [],
    linkIds.length
      ? smartLinkModel.SmartLink.find({ _id: { $in: linkIds }, workspaceId }).lean()
      : [],
  ]);

  const postById = new Map(posts.map((p) => [p._id, p]));
  const linkById = new Map(links.map((l) => [l._id, l]));

  return inquiries.map((inq) => {
    const post = postById.get(inq.postId);
    const link = linkById.get(inq.smartLinkId);
    return {
      ...inq,
      postTitle: post?.content?.title || "Untitled Post",
      postChannel: inq.sourceChannel || post?.channel || "",
      postStatus: post?.status || null,
      smartLinkSlug: link?.shortSlug || null,
      smartLinkUrl: link?.shortSlug ? smartLinkService.buildLandingUrl(link.shortSlug) : null,
    };
  });
}

async function list(req, res) {
  const { status, type, postId, channel, search, limit } = req.query;
  const rows = await inquiryModel.findByWorkspaceId(req.workspaceId, {
    status,
    type,
    postId,
    channel,
    search,
    limit,
  });
  const items = await enrichInquiries(rows, req.workspaceId);
  return res.json({ items, total: items.length });
}

async function summary(req, res) {
  const [inquirySummary, links] = await Promise.all([
    inquiryModel.summaryForWorkspace(req.workspaceId),
    smartLinkModel.findByWorkspaceId(req.workspaceId, { limit: 500 }),
  ]);

  const totalClicks = links.reduce((sum, l) => sum + (Number(l.clickCount) || 0), 0);
  const totalFormSubmissions = links.reduce((sum, l) => sum + (Number(l.formSubmissionCount) || 0), 0);
  const totalActionClicks = links.reduce((sum, l) => sum + (Number(l.actionClickCount) || 0), 0);
  const totalConversions = totalFormSubmissions + totalActionClicks;
  const conversionRate =
    totalClicks > 0 ? Math.round((totalConversions / totalClicks) * 1000) / 10 : 0;

  const rankedLinks = [...links]
    .filter((l) => (l.clickCount || 0) > 0 || (l.formSubmissionCount || 0) > 0 || (l.actionClickCount || 0) > 0)
    .sort(
      (a, b) =>
        (b.formSubmissionCount || 0) +
        (b.actionClickCount || 0) -
        ((a.formSubmissionCount || 0) + (a.actionClickCount || 0)) ||
        (b.clickCount || 0) - (a.clickCount || 0)
    )
    .slice(0, 5);

  const topPostIds = rankedLinks.map((l) => l.postId).filter(Boolean);
  const topPostDocs = topPostIds.length
    ? await postModel.Post.find({ _id: { $in: topPostIds }, workspaceId: req.workspaceId }, { content: 1, channel: 1 }).lean()
    : [];
  const postById = new Map(topPostDocs.map((p) => [p._id, p]));

  const topPosts = rankedLinks.map((l) => {
    const post = postById.get(l.postId);
    return {
      postId: l.postId,
      title: post?.content?.title || "Untitled Post",
      channel: post?.channel || "",
      shortSlug: l.shortSlug,
      url: smartLinkService.buildLandingUrl(l.shortSlug),
      clickCount: l.clickCount || 0,
      formSubmissionCount: l.formSubmissionCount || 0,
      actionClickCount: l.actionClickCount || 0,
      totalConversions: (l.formSubmissionCount || 0) + (l.actionClickCount || 0),
    };
  });

  return res.json({
    ...inquirySummary,
    totalSmartLinks: links.length,
    totalClicks,
    totalFormSubmissions,
    totalActionClicks,
    totalConversions,
    conversionRate,
    topPosts,
  });
}

async function getById(req, res) {
  const inquiry = await inquiryModel.findById(req.params.id);
  if (!inquiry || inquiry.workspaceId !== req.workspaceId) {
    return res.status(404).json({ error: "Inquiry not found" });
  }
  const [enriched] = await enrichInquiries([inquiry], req.workspaceId);
  return res.json(enriched);
}

async function update(req, res) {
  const existing = await inquiryModel.findById(req.params.id);
  if (!existing || existing.workspaceId !== req.workspaceId) {
    return res.status(404).json({ error: "Inquiry not found" });
  }

  const parsed = updateInquirySchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message || "Validation failed",
      details: parsed.error.issues,
    });
  }

  const updates = {};
  if (parsed.data.status !== undefined) updates.status = parsed.data.status;
  if (parsed.data.type !== undefined) updates.type = parsed.data.type;
  if (parsed.data.value !== undefined) updates.value = parsed.data.value;
  if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes;

  const updated = await inquiryModel.updateById(existing.id, updates);
  const [enriched] = await enrichInquiries([updated], req.workspaceId);
  return res.json(enriched);
}

async function remove(req, res) {
  const existing = await inquiryModel.findById(req.params.id);
  if (!existing || existing.workspaceId !== req.workspaceId) {
    return res.status(404).json({ error: "Inquiry not found" });
  }
  await inquiryModel.deleteOne({ _id: existing.id, workspaceId: req.workspaceId });
  return res.status(204).send();
}

module.exports = {
  list,
  summary,
  getById,
  update,
  remove,
};
