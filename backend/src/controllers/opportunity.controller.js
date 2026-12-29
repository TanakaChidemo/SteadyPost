const opportunityModel = require("../models/opportunity.model");
const postModel = require("../models/post.model");
const feedback = require("../services/opportunities/feedback");
const { snooze } = require("../services/opportunities/snooze");

async function list(req, res) {
  const { response } = req.query;
  const items = await opportunityModel.findByWorkspaceId(req.workspaceId, { response });
  return res.json({ items });
}

async function getById(req, res) {
  const item = await opportunityModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!item) return res.status(404).json({ error: "Opportunity not found" });
  return res.json(item);
}

async function respond(req, res) {
  const { response, feedbackNote } = req.body;
  if (!response) return res.status(400).json({ error: "Response is required" });
  if (!opportunityModel.OWNER_RESPONSES.includes(response)) {
    return res.status(400).json({ error: `Response must be one of: ${opportunityModel.OWNER_RESPONSES.join(", ")}` });
  }
  // "approved" is what happened to the post, not an answer: it's recorded when the post is approved (#24.4).
  if (response === "approved") {
    return res.status(400).json({ error: "Approve the suggested post itself. The opportunity is marked approved when the post is." });
  }

  const item = await opportunityModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!item) return res.status(404).json({ error: "Opportunity not found" });

  let recorded;
  if (response === "snoozed") {
    try {
      ({ recorded } = await snooze(item, { feedbackNote }));
    } catch (err) {
      if (err.status === 409) return res.status(409).json({ error: err.message, code: err.code });
      throw err;
    }
  } else {
    // Also moves the trigger type's weight for the workspace (F11, #24.3).
    recorded = await feedback.recordResponse(req.workspaceId, item.id, { response, feedbackNote });
  }
  if (!recorded) return res.status(404).json({ error: "Opportunity not found" }); // deleted since it was read
  return res.json(recorded.opportunity);
}

async function convertToDraft(req, res) {
  const item = await opportunityModel.findByIdForWorkspace(req.params.id, req.workspaceId);
  if (!item) return res.status(404).json({ error: "Opportunity not found" });

  const { title = "Opportunity Draft", body = "", channel = "facebook" } = req.body;

  const post = await postModel.create({
    workspaceId: req.workspaceId,
    authorId: req.user.id,
    channel,
    content: {
      title,
      body: body || item.sourceReference?.snippet || "",
      mediaUrls: [],
      hashtags: [],
    },
    status: "draft",
    origin: "opportunity",
    aiMetadata: {
      opportunityId: item.id,
      triggerType: item.triggerType,
      relevanceScore: item.relevanceScore,
    },
    versions: [{ body: body || item.sourceReference?.snippet || "", editedAt: new Date(), editedBy: req.user.id }],
  });

  // Only a draft so far: "approved" is recorded if the post is approved (#24.4).
  await feedback.recordResponse(req.workspaceId, item.id, {
    response: "edited",
    linkedDraftId: post.id,
  });

  return res.status(201).json({
    post,
    opportunityId: item.id,
  });
}

module.exports = { list, getById, respond, convertToDraft };
