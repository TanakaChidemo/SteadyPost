"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useAppStore } from "../lib/store";
import { SignInPrompt } from "./SignInPrompt";
import { api } from "../lib/apiClient";
import {
  InstagramIcon,
  FacebookIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
  SparklesIcon,
  PlusIcon,
  SendIcon,
  CheckIcon,
  ClockIcon,
  RefreshIcon,
  SpinnerIcon,
} from "./Icons";
import { AIModal } from "./AIModal";
import { can } from "../lib/roles";
import { SetupWalkthroughModal } from "./SetupWalkthroughModal";
import { FeedPostPreview, PreviewDestinations } from "./FeedPostPreview";
import { DraftFeedPanel } from "./DraftFeedPanel";
import { PublishedPostPanel } from "./PublishedPostPanel";
import { PipelinePostPreview } from "./PipelinePostPreview";
import { GeneratedImagesCheck, GuardrailsAuditCard } from "./GuardrailsAuditCard";
import { AiImagePanel } from "./AiImagePanel";
import { EngagementPredictionCard } from "./EngagementPredictionCard";
import { SmartLinkCard } from "./SmartLinkCard";
import { insertLinkIntoCaption } from "../lib/inquiries";
import { browserTimezone, compactMediaUrlsForPrediction, formatSlotShort } from "../lib/engagementPrediction";
import { CampaignPicker } from "./CampaignPicker";
import { ScheduleButton } from "./ScheduleButton";
import { PostListRow, RowBadge, SeeMore } from "./PostListRow";
import { PlatformIcon } from "./PlatformIcon";
import { STATUS_LABELS } from "../lib/dashboard";
import { hasPostContent, postSnippet, postThumb, postTime, postTitleFor, visibleItems } from "../lib/postList";
import { isVideoUrl, normalizePlatformId, previewAccountFor, selectedOnPlatform } from "../lib/draftFeed";
import { imageDataUrls } from "../lib/aiImages";

const PLATFORMS = [
  { id: "instagram", label: "Instagram", icon: InstagramIcon, maxChars: 2200, color: "text-pink-600 dark:text-pink-400 border-pink-500/40 bg-pink-500/10" },
  { id: "facebook", label: "Facebook", icon: FacebookIcon, maxChars: 63206, color: "text-blue-500 border-blue-500/30 bg-blue-600/10" },
  { id: "twitter", label: "Twitter / X", icon: TwitterIcon, maxChars: 280, color: "text-sky-700 dark:text-sky-400 border-sky-500/40 bg-sky-500/10" },
  { id: "linkedin", label: "LinkedIn", icon: LinkedInIcon, maxChars: 3000, color: "text-blue-600 dark:text-blue-400 border-blue-500/40 bg-blue-500/10" },
  { id: "gbp", label: "GBP", icon: GoogleIcon, maxChars: 1500, color: "text-amber-700 dark:text-amber-400 border-amber-500/40 bg-amber-500/10" },
];

const PIPELINE_STATUS_STYLES = {
  draft: "bg-surface-2 text-fg border-line",
  pending_approval: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30",
  approved: "bg-indigo-500/10 text-accent-fg border-indigo-500/30",
  changes_requested: "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/30",
  rejected: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30",
  scheduled: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30",
  publishing: "bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/30",
  published: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  failed: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30",
};

function parseYmdDate(dateStr) {
  if (!dateStr) return null;
  if (typeof dateStr === "object" && dateStr.year && dateStr.month && dateStr.day) {
    return {
      year: Number(dateStr.year),
      month: Number(dateStr.month),
      day: Number(dateStr.day),
    };
  }
  if (typeof dateStr === "string") {
    const parts = dateStr.trim().split("-").map((p) => parseInt(p, 10));
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      return { year: parts[0], month: parts[1], day: parts[2] };
    }
  }
  return null;
}

function formatYmdDate(dateObj) {
  if (!dateObj) return "";
  if (typeof dateObj === "string") return dateObj;
  const y = String(dateObj.year).padStart(4, "0");
  const m = String(dateObj.month).padStart(2, "0");
  const d = String(dateObj.day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const MAX_MEDIA = 4;
// Pipeline rows shown before "See more".
const PIPELINE_LIMIT = 3;

// How the latest approval step reads next to its comment in the pipeline.
const APPROVAL_STEP_WORDS = {
  submit: "note",
  request_changes: "changes requested",
  approve: "approved",
  reject: "rejected",
};

// How each step reads in a post's history.
const HISTORY_WORDS = {
  submit: "submitted it for approval",
  request_changes: "asked for changes",
  approve: "approved it",
  reject: "rejected it",
};

// Statuses an editor can pick a post back up from and resubmit.
const REVISABLE = ["draft", "changes_requested", "rejected"];

/** An ISO date as the value a datetime-local input expects, in local time. */
function toDateTimeLocal(iso) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function ContentStudio() {
  const {
    authReady,
    token,
    user,
    currentWorkspace,
    drafts,
    setDrafts,
    activeDraft,
    setActiveDraft,
    addToast,
    socialAccounts,
    setAiModalOpen,
  } = useAppStore();

  // What this person may do in the open business (F10), from the permissions
  // the API returns with it. No permissions loaded means nothing is allowed.
  const canWrite = can(currentWorkspace, "post.write");
  const canPublish = can(currentWorkspace, "post.publish");
  const canSubmit = can(currentWorkspace, "post.submit");
  const canReview = can(currentWorkspace, "post.review");
  const canManageAccounts = can(currentWorkspace, "accounts.manage");
  const canUseAi = can(currentWorkspace, "ai.use");
  // The owner deletes any post; editors only their own drafts.
  const canDeleteAny = can(currentWorkspace, "post.delete");
  // Editors send posts to the owner instead of publishing them.
  const sendsForApproval = canSubmit && !canPublish;

  // The campaign the post belongs to; the post's title is the campaign's name.
  const [campaignId, setCampaignId] = useState(null);
  const [body, setBody] = useState("");
  // Which connected accounts to publish to — not which platforms. Someone
  // can have more than one connected Facebook Page, so "Instagram vs
  // Facebook" isn't a fine-grained enough choice.
  const [selectedAccountIds, setSelectedAccountIds] = useState([]);
  const [mediaUrls, setMediaUrls] = useState([]);
  const [showImagePanel, setShowImagePanel] = useState(false);
  // Where focus goes back to when the AI image panel closes.
  const imageButtonRef = useRef(null);
  const imagePanelWasOpen = useRef(false);
  useEffect(() => {
    if (imagePanelWasOpen.current && !showImagePanel) imageButtonRef.current?.focus();
    imagePanelWasOpen.current = showImagePanel;
  }, [showImagePanel]);
  const [uploading, setUploading] = useState(false);
  const [previewPlatform, setPreviewPlatform] = useState("instagram");
  // The destination the Draft Live Feed View shows, when its platform has several.
  const [previewAccountId, setPreviewAccountId] = useState(null);
  // A published post shown in place of the Draft Live Feed View (#29).
  const [livePostId, setLivePostId] = useState(null);
  const rightColumnRef = useRef(null);
  // On desktop the editor column scrolls on its own (the page doesn't).
  const leftColumnRef = useRef(null);

  function showLivePost(postId) {
    setLivePostId(postId);
    rightColumnRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    rightColumnRef.current?.scrollTo?.({ top: 0, behavior: "smooth" });
  }
  const [previewMediaIndex, setPreviewMediaIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  // Publishing is async on the backend (submit -> poll for a result per
  // platform), so this names which stage is in flight for the button label —
  // otherwise a multi-second publish just looks like the click did nothing.
  const [publishStage, setPublishStage] = useState("");
  const [guardrailAudit, setGuardrailAudit] = useState(null);
  const [checkingGuardrails, setCheckingGuardrails] = useState(false);
  const [predictionResult, setPredictionResult] = useState(null);
  const [predictingEngagement, setPredictingEngagement] = useState(false);
  const [appliedSlotIso, setAppliedSlotIso] = useState(null);

  // Scheduling & GBP Local Posts (#13) state
  const [scheduledAtInput, setScheduledAtInput] = useState("");
  const [gbpTopicType, setGbpTopicType] = useState("STANDARD");
  const [gbpCtaAction, setGbpCtaAction] = useState("LEARN_MORE");
  const [gbpCtaUrl, setGbpCtaUrl] = useState("");
  const [gbpEventTitle, setGbpEventTitle] = useState("");
  const [gbpStartDate, setGbpStartDate] = useState("");
  const [gbpEndDate, setGbpEndDate] = useState("");
  const [gbpCouponCode, setGbpCouponCode] = useState("");
  const [gbpRedeemUrl, setGbpRedeemUrl] = useState("");
  const [gbpTerms, setGbpTerms] = useState("");
  const [gbpAlertType, setGbpAlertType] = useState("COVID_19");
  const [isWalkthroughOpen, setIsWalkthroughOpen] = useState(false);

  // Approval Pipeline & Post Metrics (#10) state
  const [pipelinePosts, setPipelinePosts] = useState([]);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [pipelineFilter, setPipelineFilter] = useState("all");
  // Which pipeline posts show their full preview. Unset means the default:
  // open for posts waiting for approval, so the owner sees what they review.
  // The pipeline is a short list: which post is open, and whether "See more" was pressed.
  const [openPipelineId, setOpenPipelineId] = useState(null);
  const [pipelineShowAll, setPipelineShowAll] = useState(false);
  // Guardrails report per pipeline post: which are open, and fresh re-checks
  // (shown here only; the post keeps the report saved when it was sent).
  const [guardrailsOpenByPost, setGuardrailsOpenByPost] = useState({});
  const [recheckedGuardrails, setRecheckedGuardrails] = useState({});
  const [recheckingGuardrailsId, setRecheckingGuardrailsId] = useState(null);
  const [campaigns, setCampaigns] = useState([]);
  const [campaignFilter, setCampaignFilter] = useState("all");
  const selectedCampaign = campaigns.find((c) => c.id === campaignId) || null;
  const title = postTitleFor(selectedCampaign);
  const [pendingDraftId, setPendingDraftId] = useState(null);
  // A pipeline post asked for with `?postId=...` (from Home), and the one
  // briefly highlighted once it's found.
  const [pendingPostId, setPendingPostId] = useState(null);
  const [highlightPostId, setHighlightPostId] = useState(null);
  const [postActionId, setPostActionId] = useState(null);

  // Editor: the note sent with a post, and the post being revised after the
  // owner sent it back (changes requested or rejected).
  const [approvalNote, setApprovalNote] = useState("");
  const [revisingPost, setRevisingPost] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Owner: the comment typed while reviewing each post, by post id.
  const [reviewComments, setReviewComments] = useState({});
  // Each open post history (the audit trail of who did what), by post id.
  const [historyByPost, setHistoryByPost] = useState({});

  // Runs the guardrails again on a pipeline post's current text.
  async function handleRecheckPostGuardrails(post) {
    setRecheckingGuardrailsId(post.id);
    try {
      const report = await api.guardrails.checkDraft({
        content: post.content?.body || "",
        channel: normalizePlatformId(post.channel),
        hashtags: post.content?.hashtags || [],
        mediaUrls: imageDataUrls(post.content?.mediaUrls),
      });
      setRecheckedGuardrails((prev) => ({ ...prev, [post.id]: report }));
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Could not check guardrails");
    } finally {
      setRecheckingGuardrailsId(null);
    }
  }

  async function handleCheckGuardrails() {
    if (!body.trim() && mediaUrls.length === 0) {
      return addToast("info", "Write the post or add an image first, then check it against the brand guardrails");
    }
    setCheckingGuardrails(true);
    try {
      const res = await api.guardrails.checkDraft({
        content: body,
        channel: previewPlatform,
        mediaUrls: imageDataUrls(mediaUrls),
      });
      setGuardrailAudit(res);
      addToast(
        res.passed ? "success" : "info",
        `Guardrail check: ${res.score}/100 (${res.passed ? "Passed" : "Issues flagged"})`
      );
    } catch (err) {
      addToast("error", err.message || "Failed to check guardrails");
    } finally {
      setCheckingGuardrails(false);
    }
  }

  async function handlePredictEngagement() {
    if (!hasContent) {
      return addToast("info", "Add post copy or media first to forecast engagement");
    }
    setPredictingEngagement(true);
    try {
      const scheduledIso = draftScheduleIso();
      const targetChannel = accountFor(selectedAccountIds[0])?.platform || previewPlatform;
      const res = await api.predictions.score({
        postId: activeDraft?.id || null,
        channel: targetChannel,
        body,
        mediaUrls: compactMediaUrlsForPrediction(mediaUrls),
        scheduledAt: scheduledIso,
        timezone: browserTimezone(),
        gbpOptions: hasGbpSelected ? gbpOptionsPayload : null,
        persist: false,
      });
      setPredictionResult(res);
      setAppliedSlotIso(null);
      addToast(
        "success",
        `Engagement forecast: ${res.normalizedScore}/100 (${res.modelVersion})`
      );
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to predict engagement");
    } finally {
      setPredictingEngagement(false);
    }
  }

  function handleApplyRecommendedSlot(slot) {
    if (!slot?.nextOccurrenceIso) return;
    setScheduledAtInput(toDateTimeLocal(slot.nextOccurrenceIso));
    setAppliedSlotIso(slot.nextOccurrenceIso);
    addToast(
      "success",
      `Schedule time set to ${formatSlotShort(slot)} — click "${sendsForApproval ? "Submit for later" : "Publish later"}" to schedule it.`
    );
  }

  // Draft metadata stores platform types (instagram, facebook, twitter, linkedin, gbp) —
  // derive that list cleanly from selected connected accounts.
  const selectedPlatforms = Array.from(
    new Set(
      selectedAccountIds
        .map((id) => normalizePlatformId(socialAccounts.find((a) => a.id === id)?.platform))
        .filter(Boolean)
    )
  );
  const hasGbpSelected = selectedPlatforms.includes("gbp");
  const hasInstagramSelected = selectedPlatforms.includes("instagram");
  const hasLiveInstagramSelected = selectedAccountIds
    .map((id) => socialAccounts.find((a) => a.id === id))
    .some((a) => normalizePlatformId(a?.platform) === "instagram" && Boolean(a?.isLive));

  // Check if any selected GBP account is unverified (#13 verification guardrail)
  const unverifiedGbpAccount = selectedAccountIds
    .map((id) => socialAccounts.find((a) => a.id === id))
    .find(
      (a) =>
        normalizePlatformId(a?.platform) === "gbp" &&
        (String(a?.verificationState || "").toUpperCase() !== "VERIFIED" || a?.verified === false)
    );

  const gbpOptionsPayload = hasGbpSelected
    ? {
        topicType: gbpTopicType,
        ...(gbpCtaAction
          ? {
              callToAction: {
                actionType: gbpCtaAction,
                ...(gbpCtaAction !== "CALL" && gbpCtaUrl.trim() ? { url: gbpCtaUrl.trim() } : {}),
              },
            }
          : {}),
        ...(gbpTopicType === "EVENT"
          ? {
              event: {
                title: gbpEventTitle.trim() || undefined,
                ...(parseYmdDate(gbpStartDate) ? { startDate: parseYmdDate(gbpStartDate) } : {}),
                ...(parseYmdDate(gbpEndDate) ? { endDate: parseYmdDate(gbpEndDate) } : {}),
              },
            }
          : {}),
        ...(gbpTopicType === "OFFER"
          ? {
              offer: {
                couponCode: gbpCouponCode.trim() || undefined,
                redeemOnlineUrl: gbpRedeemUrl.trim() || undefined,
                termsConditions: gbpTerms.trim() || undefined,
              },
            }
          : {}),
        ...(gbpTopicType === "ALERT" ? { alertType: gbpAlertType } : {}),
      }
    : {};

  // Fills the schedule and Google Business options from a saved draft or a
  // post being revised, so they aren't lost between saves.
  function restoreSchedule(iso) {
    setScheduledAtInput(iso ? toDateTimeLocal(iso) : "");
  }
  function restoreGbpOptions(options) {
    setGbpTopicType(options?.topicType || "STANDARD");
    // No saved options: the default call to action. Saved without one: none.
    setGbpCtaAction(options ? options.callToAction?.actionType || "" : "LEARN_MORE");
    setGbpCtaUrl(options?.callToAction?.url || "");
    const ev = options?.event || {};
    const sch = ev.schedule || {};
    setGbpEventTitle(ev.title || "");
    setGbpStartDate(formatYmdDate(sch.startDate || ev.startDate));
    setGbpEndDate(formatYmdDate(sch.endDate || ev.endDate));
    const off = options?.offer || {};
    setGbpCouponCode(off.couponCode || options?.couponCode || "");
    setGbpRedeemUrl(off.redeemOnlineUrl || options?.redeemOnlineUrl || "");
    setGbpTerms(off.termsConditions || options?.termsConditions || "");
    setGbpAlertType(options?.alertType || "COVID_19");
  }

  const prevWorkspaceIdRef = useRef(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const cid = params.get("campaignId");
    const did = params.get("draftId");
    const pid = params.get("postId");
    if (cid) {
      setCampaignFilter(cid);
      setCampaignId(cid);
    }
    if (did) setPendingDraftId(did);
    if (pid) setPendingPostId(pid);
  }, []);

  // Show a post asked for via `?postId=...` once the pipeline has loaded:
  // clear the filters that could hide it, open its preview and highlight it.
  useEffect(() => {
    if (!pendingPostId || pipelinePosts.length === 0) return;
    setPendingPostId(null);
    if (!pipelinePosts.some((p) => p.id === pendingPostId)) {
      addToast("info", "That post is no longer in the pipeline.");
      return;
    }
    setPipelineFilter("all");
    setCampaignFilter("all");
    setOpenPipelineId(pendingPostId);
    setHighlightPostId(pendingPostId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPostId, pipelinePosts]);

  // Scroll to the highlighted post, then let the highlight fade. The scroll
  // waits a moment: Next.js scrolls a newly opened page to the top, which
  // would undo a scroll made straight away.
  useEffect(() => {
    if (!highlightPostId) return undefined;
    const scrollTimer = setTimeout(() => {
      document
        .getElementById(`pipeline-post-${highlightPostId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 400);
    const fadeTimer = setTimeout(() => setHighlightPostId(null), 4000);
    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(fadeTimer);
    };
  }, [highlightPostId]);

  // Reset campaign filter when switching between workspaces so the new venture's drafts aren't hidden.
  useEffect(() => {
    const nextWsId = currentWorkspace?.id || currentWorkspace?._id || null;
    if (prevWorkspaceIdRef.current && nextWsId && prevWorkspaceIdRef.current !== nextWsId) {
      setCampaignFilter("all");
      setPendingDraftId(null);
      // Generated images belong to the business they were made for.
      setShowImagePanel(false);
      setPredictionResult(null);
      setAppliedSlotIso(null);
    }
    if (nextWsId) {
      prevWorkspaceIdRef.current = nextWsId;
    }
  }, [currentWorkspace]);

  // Open a draft requested via `?draftId=...` once drafts have loaded (works for client-side navigation too).
  useEffect(() => {
    if (!pendingDraftId || drafts.length === 0) return;
    const matched = drafts.find((d) => d.id === pendingDraftId);
    if (matched) {
      setRevisingPost(null);
      setActiveDraft(matched);
      setPendingDraftId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDraftId, drafts]);

  useEffect(() => {
    if (authReady && user) {
      loadDrafts();
      loadPosts();
      api.campaigns.list().then(setCampaigns).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, token, user, currentWorkspace]);

  // Default to every connected account when starting a fresh (non-draft) post.
  useEffect(() => {
    if (!activeDraft && socialAccounts.length > 0 && selectedAccountIds.length === 0) {
      setSelectedAccountIds(socialAccounts.map((a) => a.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socialAccounts]);

  // Opening a draft (a draft post of the business, F10) fills the editor.
  useEffect(() => {
    if (activeDraft) {
      setCampaignId(activeDraft.campaignId || null);
      setBody(activeDraft.content?.body || "");
      const connected = (id) => socialAccounts.some((a) => a.id === id);
      const targets = (activeDraft.targetAccountIds || []).filter(connected);
      const accountIds =
        targets.length > 0
          ? targets
          : activeDraft.socialAccountId && connected(activeDraft.socialAccountId)
          ? [activeDraft.socialAccountId]
          : socialAccounts
              .filter((a) => normalizePlatformId(a.platform) === normalizePlatformId(activeDraft.channel))
              .map((a) => a.id);
      setSelectedAccountIds(accountIds);
      setMediaUrls(activeDraft.content?.mediaUrls || []);
      setPreviewMediaIndex(0);
      setGuardrailAudit(activeDraft.aiMetadata?.guardrails || null);
      setPredictionResult(null);
      setAppliedSlotIso(null);
      restoreSchedule(activeDraft.scheduledAt);
      restoreGbpOptions(activeDraft.aiMetadata?.gbpOptions);
      const firstAccount = socialAccounts.find((a) => a.id === accountIds[0]);
      setPreviewPlatform(normalizePlatformId(firstAccount?.platform || activeDraft.channel));
      setPreviewAccountId(accountIds[0] ?? null);
      setLivePostId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDraft, socialAccounts]);

  async function loadDrafts() {
    try {
      // Drafts are the business's draft posts, shared with the team (F10).
      const items = await api.posts.list({ status: "draft" });
      setDrafts(items);
      // Deliberately not auto-selecting a saved draft here — the compose box
      // should start blank on load. Users open a saved draft explicitly by
      // opening it from the Saved Drafts Feed.
    } catch (err) {
      // fallback
    }
  }

  async function loadPosts() {
    setLoadingPosts(true);
    try {
      const items = await api.posts.list();
      // Drafts are shown in the Saved Drafts Feed, not in the pipeline.
      setPipelinePosts(items.filter((p) => p.status !== "draft"));
    } catch (err) {
      // fallback
    } finally {
      setLoadingPosts(false);
    }
  }

  function toggleAccount(accountId) {
    if (revisingPost) {
      return addToast("info", "This post goes to one account. Cancel revising to start a new post.");
    }
    const account = socialAccounts.find((a) => a.id === accountId);
    const normalizedAccPlatform = normalizePlatformId(account?.platform);
    if (selectedAccountIds.includes(accountId)) {
      if (selectedAccountIds.length === 1) return addToast("info", "At least one account must be selected");
      const remainingIds = selectedAccountIds.filter((id) => id !== accountId);
      setSelectedAccountIds(remainingIds);
      if (account && normalizePlatformId(previewPlatform) === normalizedAccPlatform) {
        const stillHasPlatform = remainingIds.some(
          (id) => normalizePlatformId(socialAccounts.find((a) => a.id === id)?.platform) === normalizedAccPlatform
        );
        if (!stillHasPlatform) {
          const remainingPlatform = normalizePlatformId(
            socialAccounts.find((a) => remainingIds.includes(a.id))?.platform
          );
          if (remainingPlatform) setPreviewPlatform(remainingPlatform);
        }
      }
    } else {
      setSelectedAccountIds([...selectedAccountIds, accountId]);
      if (normalizedAccPlatform) setPreviewPlatform(normalizedAccPlatform);
      setPreviewAccountId(accountId);
    }
  }

  async function handleSaveDraft() {
    if (!hasContent) return addToast("error", "Add some text or a photo or video first");

    setLoading(true);
    try {
      const wasNew = !activeDraft?.id;
      await saveDraftPost();
      addToast("success", wasNew ? "New draft created!" : "Draft updated successfully!");
      loadDrafts();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to save draft");
    } finally {
      setLoading(false);
    }
  }

  const accountFor = (id) => socialAccounts.find((a) => a.id === id);
  const isGbpAccount = (id) => normalizePlatformId(accountFor(id)?.platform) === "gbp";

  // Saves the editor as a draft post of the business, meant for the selected
  // accounts, and returns it.
  async function saveDraftPost() {
    const fields = {
      title,
      body,
      mediaUrls,
      campaignId,
      targetAccountIds: selectedAccountIds,
      channel: accountFor(selectedAccountIds[0])?.platform || previewPlatform,
      scheduledAt: draftScheduleIso(),
    };
    const gbpOptions = hasGbpSelected ? gbpOptionsPayload : null;
    const saved = activeDraft?.id
      ? await api.posts.update(activeDraft.id, { ...fields, gbpOptions })
      : await api.posts.create({ ...fields, ...(gbpOptions ? { aiMetadata: { gbpOptions } } : {}) });
    setActiveDraft(saved);
    return saved;
  }

  // A post goes to one account, so sending a draft makes one post per selected
  // account: the draft itself becomes the first account's post and the others
  // are copies. Each then gets its own approval and publish (F10).
  async function splitDraftIntoPosts(draft, scheduledIso) {
    const [firstId, ...otherIds] = selectedAccountIds;
    const gbpFields = (id) => (isGbpAccount(id) ? { gbpOptions: gbpOptionsPayload } : {});
    const first = await api.posts.update(draft.id, {
      title,
      body,
      mediaUrls,
      campaignId,
      scheduledAt: scheduledIso,
      socialAccountId: firstId,
      channel: accountFor(firstId)?.platform,
      targetAccountIds: [],
      ...gbpFields(firstId),
    });
    const copies = await Promise.all(
      otherIds.map((id) =>
        api.posts.create({
          title,
          body,
          mediaUrls,
          campaignId,
          scheduledAt: scheduledIso,
          socialAccountId: id,
          channel: accountFor(id)?.platform,
          ...(isGbpAccount(id) ? { aiMetadata: { gbpOptions: gbpOptionsPayload } } : {}),
        })
      )
    );
    return [first, ...copies];
  }

  // The time kept on a draft or a post being revised (picked with "Publish
  // later"). A draft may hold a time that's passed.
  function draftScheduleIso() {
    if (!scheduledAtInput) return null;
    const d = new Date(scheduledAtInput);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // The saved time, if it's still ahead: sending for approval keeps it.
  function upcomingScheduleIso() {
    const iso = draftScheduleIso();
    return iso && new Date(iso).getTime() > Date.now() ? iso : null;
  }

  async function handleCreateCampaign(name) {
    const campaign = await api.campaigns.create({ name });
    setCampaigns((prev) => [campaign, ...prev]);
    addToast("success", `Campaign "${campaign.name}" created`);
    return campaign;
  }

  // Publishes now, or at `scheduledIso` when picked with "Publish later".
  async function handlePublishNow(scheduledIso = null) {
    if (!hasContent) return addToast("error", "Add some text or a photo or video first");
    if (selectedAccountIds.length === 0) {
      return addToast("error", "Connect a social account first — see the Social Accounts page.");
    }
    if (!canPublish) {
      return addToast("error", "Only the business owner can publish.");
    }

    if (unverifiedGbpAccount) {
      setIsWalkthroughOpen(true);
      return addToast(
        "error",
        "Google Business Profile listing is unverified. Verification takes several business days. Opening the Setup Walkthrough..."
      );
    }

    if (hasInstagramSelected) {
      if (mediaUrls.length === 0) {
        return addToast("error", "Instagram posts require at least one photo. Add an image before publishing.");
      }
      if (hasLiveInstagramSelected && mediaUrls.some((u) => String(u).trim().startsWith("data:"))) {
        return addToast(
          "error",
          "Instagram cannot publish inline image data. Re-upload your photo so it has a public HTTPS URL."
        );
      }
    }

    if (hasGbpSelected && gbpTopicType === "EVENT") {
      if (!gbpStartDate || !gbpEndDate) {
        return addToast("error", "Google Business Profile EVENT posts require both a start date and an end date.");
      }
      if (gbpEndDate < gbpStartDate) {
        return addToast("error", "Google Business Profile EVENT post end date must be on or after start date.");
      }
    }

    if (scheduledIso) setScheduledAtInput(toDateTimeLocal(scheduledIso));
    setPublishing(true);
    setPublishStage(scheduledIso ? "Scheduling…" : "Submitting…");
    let keepLivePostId = null;
    try {
      // One publish path: every post is a business post published through
      // /posts/:id/publish-now, so it has approval history and metrics (F10).
      const draft = await saveDraftPost();
      const posts = await splitDraftIntoPosts(draft, scheduledIso);
      setActiveDraft(null);
      const items = await Promise.all(
        posts.map(async (post) => {
          const res = await api.posts.publishNow(post.id, scheduledIso ? { scheduledAt: scheduledIso } : {});
          return { ...res, postId: res.postId || post.id, socialAccountId: post.socialAccountId };
        })
      );

      const scheduledItems = items.filter((item) => item.status === "scheduled");
      const immediateItems = items.filter((item) => item.status !== "scheduled");

      if (scheduledItems.length > 0) {
        const labels = scheduledItems.map(
          (item) => socialAccounts.find((a) => a.id === item.socialAccountId)?.displayName || item.platform
        );
        addToast(
          "success",
          `Scheduled for ${labels.join(", ")} (${new Date(scheduledIso).toLocaleString()})`
        );
      }

      if (immediateItems.length > 0) {
        setPublishStage("Publishing…");
        // Show the post in the right column straight away; the panel waits
        // for the platform to confirm it (#29).
        showLivePost(immediateItems[0].postId);
        const results = await Promise.all(
          immediateItems.map(async (item) => ({
            postId: item.postId,
            account: socialAccounts.find((a) => a.id === item.socialAccountId) || {
              displayName: item.platform,
            },
            result: await api.publish.waitForResult(item.postId),
          }))
        );

        const published = results.filter((r) => r.result.status === "published");
        const succeeded = published.map((r) => r.account.displayName);
        // Keep showing a published post: the first one, if the one shown failed.
        keepLivePostId = published[0]?.postId || immediateItems[0].postId;
        const failed = results.filter((r) => r.result.status !== "published");

        if (succeeded.length > 0) {
          addToast("success", `🚀 Published to ${succeeded.join(", ")} successfully!`);
        }
        failed.forEach((f) => {
          addToast(
            "error",
            `Failed to publish to ${f.account.displayName}: ${
              f.result.errorMessage || "Publishing did not complete"
            }`
          );
        });
      }

      handleCreateNew({ keepLivePost: true });
      if (keepLivePostId) setLivePostId(keepLivePostId);
      loadDrafts();
      loadPosts();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Publishing failed");
    } finally {
      setPublishing(false);
      setPublishStage("");
    }
  }

  async function handlePublishPipelinePost(post) {
    setPostActionId(post.id);
    try {
      const res = await api.posts.publishNow(post.id);
      if (res.status !== "scheduled") showLivePost(res.postId || post.id);
      if (res.status === "scheduled") {
        addToast("success", `Scheduled ${post.channel} post via queue`);
      } else {
        const result = await api.publish.waitForResult(res.postId || post.id);
        if (result.status === "published") {
          addToast("success", `Published ${post.channel} post successfully!`);
        } else {
          addToast("error", result.errorMessage || "Publishing did not complete");
        }
      }
      loadPosts();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Publish failed");
    } finally {
      setPostActionId(null);
    }
  }

  async function handlePublishAllApproved() {
    setPostActionId("batch");
    try {
      const res = await api.posts.publishApproved();
      if (!res.queuedCount) {
        addToast("info", "No approved posts waiting to publish");
        return;
      }

      const items = res.items || [];
      const immediate = items.filter((i) => i.status !== "scheduled");
      const scheduled = items.filter((i) => i.status === "scheduled");

      if (scheduled.length > 0) {
        addToast("success", `Queued ${scheduled.length} scheduled approved post(s)`);
      }

      if (immediate.length > 0) {
        const settled = await Promise.allSettled(
          immediate.map(async (item) => ({ item, res: await api.publish.waitForResult(item.postId) }))
        );
        const results = settled
          .filter((s) => s.status === "fulfilled")
          .map((s) => s.value);
        const okCount = results.filter((r) => r.res.status === "published").length;
        const failCount = immediate.length - okCount;
        if (okCount > 0) addToast("success", `Published ${okCount} approved post(s)!`);
        if (failCount > 0) addToast("error", `${failCount} post(s) failed to publish`);
      }

      loadPosts();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Batch publish failed");
    } finally {
      setPostActionId(null);
    }
  }

  // Editor: sends the post to the owner. A new post becomes one post per
  // selected account; a post being revised is updated and resubmitted.
  // Sends the post to the owner, with `scheduledIso` when picked with "Submit
  // for later", else any time it already had.
  async function handleSubmitForApproval(pickedIso = null) {
    if (!hasContent) return addToast("error", "Add some text or a photo or video first");
    if (!revisingPost && selectedAccountIds.length === 0) {
      return addToast("error", "Choose at least one account to post to");
    }
    if (hasInstagramSelected && mediaUrls.length === 0) {
      return addToast("error", "Instagram posts require at least one photo. Add an image before submitting.");
    }
    if (hasGbpSelected && gbpTopicType === "EVENT") {
      if (!gbpStartDate || !gbpEndDate) {
        return addToast("error", "Google Business Profile EVENT posts require both a start date and an end date.");
      }
      if (gbpEndDate < gbpStartDate) {
        return addToast("error", "Google Business Profile EVENT post end date must be on or after start date.");
      }
    }
    const scheduledIso = pickedIso || upcomingScheduleIso();
    const comment = approvalNote.trim();

    setSubmitting(true);
    try {
      let submitted;
      if (revisingPost) {
        await api.posts.update(revisingPost.id, {
          title,
          body,
          mediaUrls,
          campaignId,
          scheduledAt: scheduledIso,
          ...(isGbpAccount(revisingPost.socialAccountId) ? { gbpOptions: gbpOptionsPayload } : {}),
        });
        submitted = [await api.posts.submitApproval(revisingPost.id, { comment })];
      } else {
        const draft = await saveDraftPost();
        const posts = await splitDraftIntoPosts(draft, scheduledIso);
        setActiveDraft(null);
        submitted = await Promise.all(posts.map((post) => api.posts.submitApproval(post.id, { comment })));
      }

      addToast(
        "success",
        submitted.length === 1
          ? "Sent to the owner for approval"
          : `Sent ${submitted.length} posts to the owner for approval`
      );
      const warning = submitted.find((p) => p.guardrailsWarning)?.guardrailsWarning;
      if (warning) addToast("info", warning);
      handleCreateNew();
      loadDrafts();
      loadPosts();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Could not send for approval");
    } finally {
      setSubmitting(false);
    }
  }

  // Editor: loads a post the owner sent back into the editor to fix and resubmit.
  function handleRevise(post) {
    setActiveDraft(null);
    setRevisingPost(post);
    setCampaignId(post.campaignId || null);
    setBody(post.content?.body || "");
    setMediaUrls(post.content?.mediaUrls || []);
    setPreviewMediaIndex(0);
    if (post.socialAccountId) setSelectedAccountIds([post.socialAccountId]);
    setPreviewPlatform(normalizePlatformId(post.channel));
    setPreviewAccountId(post.socialAccountId || null);
    setLivePostId(null);
    restoreSchedule(post.scheduledAt);
    restoreGbpOptions(post.aiMetadata?.gbpOptions);
    setApprovalNote("");
    // Back to the editor: the column on desktop, the page on phones.
    leftColumnRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Owner: approve, send back for changes (comment needed), or reject.
  async function handleReview(post, action) {
    const comment = (reviewComments[post.id] || "").trim();
    if (action === "request_changes" && !comment) {
      return addToast("error", "Add a comment so the editor knows what to change");
    }
    const call = {
      approve: api.posts.approve,
      request_changes: api.posts.requestChanges,
      reject: api.posts.reject,
    }[action];

    setPostActionId(post.id);
    try {
      const updated = await call(post.id, { comment });
      addToast(
        "success",
        action === "approve"
          ? updated.status === "scheduled"
            ? "Approved. It will go out at its scheduled time."
            : "Approved. It's ready to publish."
          : action === "request_changes"
          ? "Sent back to the editor with your comment"
          : "Rejected"
      );
      setReviewComments((prev) => {
        const next = { ...prev };
        delete next[post.id];
        return next;
      });
      loadPosts();
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Could not update the post");
    } finally {
      setPostActionId(null);
    }
  }

  // Shows or hides a post's approval history: who submitted, approved, asked
  // for changes or rejected it, when, and what they said (F10 audit trail).
  async function handleToggleHistory(postId) {
    if (historyByPost[postId]) {
      setHistoryByPost((prev) => {
        const next = { ...prev };
        delete next[postId];
        return next;
      });
      return;
    }
    try {
      const post = await api.posts.getById(postId);
      setHistoryByPost((prev) => ({ ...prev, [postId]: post.approvalEvents || [] }));
    } catch (err) {
      addToast("error", err.response?.data?.error || "Could not load the history");
    }
  }

  function accountName(post) {
    return socialAccounts.find((a) => a.id === post.socialAccountId)?.displayName || normalizePlatformId(post.channel);
  }

  function handleCreateNew({ keepLivePost = false } = {}) {
    setActiveDraft(null);
    setRevisingPost(null);
    setApprovalNote("");
    // A new post starts in the campaign being looked at, if any.
    setCampaignId(campaignFilter !== "all" ? campaignFilter : null);
    setBody("");
    setSelectedAccountIds(socialAccounts.map((a) => a.id));
    setPreviewAccountId(null);
    if (!keepLivePost) setLivePostId(null);
    setMediaUrls([]);
    setPreviewMediaIndex(0);
    restoreSchedule(null);
    restoreGbpOptions(null);
  }

  async function handleFilesSelected(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    const room = MAX_MEDIA - mediaUrls.length;
    if (room <= 0) {
      return addToast("info", `You can attach up to ${MAX_MEDIA} files per post`);
    }
    const filesToUpload = files.slice(0, room);
    if (files.length > filesToUpload.length) {
      addToast("info", `Only added ${filesToUpload.length} of ${files.length} files (max ${MAX_MEDIA} per post)`);
    }

    setUploading(true);
    try {
      const res = await api.content.uploadMediaFiles(filesToUpload);
      setMediaUrls((prev) => [...prev, ...(res.mediaUrls || [])]);
      setGuardrailAudit(null);
      setPredictionResult(null);
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  function handleRemoveMedia(index) {
    setMediaUrls((prev) => prev.filter((_, i) => i !== index));
    // The guardrail report covered the old set of images.
    setGuardrailAudit(null);
    setPredictionResult(null);
    setPreviewMediaIndex(0);
  }

  async function handleDeleteDraft(id) {
    try {
      await api.posts.delete(id);
      addToast("info", "Draft deleted");
      if (activeDraft?.id === id) {
        handleCreateNew();
      }
      loadDrafts();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Could not delete draft");
    }
  }

  const previewTabs =
    selectedPlatforms.length > 0 ? selectedPlatforms : PLATFORMS.map((p) => p.id);
  const effectivePreviewPlatform = previewTabs.includes(normalizePlatformId(previewPlatform))
    ? normalizePlatformId(previewPlatform)
    : previewTabs[0];

  // The selected destinations on the tab being shown, and the one the Live
  // Feed Preview labels itself with (see previewAccountFor).
  const previewDestinations = selectedOnPlatform(socialAccounts, selectedAccountIds, effectivePreviewPlatform);
  const previewAccount = previewAccountFor(
    socialAccounts,
    selectedAccountIds,
    effectivePreviewPlatform,
    previewAccountId
  );

  const visibleDrafts =
    campaignFilter === "all"
      ? drafts
      : drafts.filter((d) => d.campaignId === campaignFilter);

  const hasContent = hasPostContent(body, mediaUrls);
  const campaignNameById = Object.fromEntries(campaigns.map((c) => [c.id, c.name]));
  const approvedCount = pipelinePosts.filter((p) => p.status === "approved").length;
  const pendingCount = pipelinePosts.filter((p) => p.status === "pending_approval").length;
  const filteredPipelinePosts = pipelinePosts.filter((p) => {
    const statusOk = pipelineFilter === "all" || p.status === pipelineFilter;
    const campaignOk = campaignFilter === "all" || p.campaignId === campaignFilter;
    return statusOk && campaignOk;
  });
  const { shown: shownPipelinePosts, hidden: hiddenPipelineCount } = visibleItems(
    filteredPipelinePosts,
    PIPELINE_LIMIT,
    pipelineShowAll,
    openPipelineId || highlightPostId
  );

  if (!authReady) {
    return <div className="py-12 text-center text-xs text-subtle animate-pulse">Loading studio...</div>;
  }

  if (!user) {
    return (
      <SignInPrompt title="Sign in to create posts">
        Drafts, AI captions and publishing all belong to a business profile, so you need to be signed in first.
      </SignInPrompt>
    );
  }

  return (
    // Like Home: on desktop the studio fills the space between the navbar and
    // the footer, and each column scrolls on its own instead of the page.
    // No fade-in animation here: its leftover transform would trap the
    // modals' full-screen backdrops inside this box.
    <div className="flex flex-col gap-4 lg:h-[calc(100dvh-10.75rem-2px)] lg:min-h-[36rem]">
      {/* Studio Header */}
      <header className="shrink-0 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          {currentWorkspace?.name && <p className="text-xs font-medium text-subtle">{currentWorkspace.name}</p>}
          <h1 className="mt-0.5 text-2xl font-bold text-fg tracking-tight">Content Studio</h1>
          <p className="mt-1 text-sm text-muted">
            Write, preview and publish posts, and approve your team&apos;s.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {canWrite && (
            <button
              onClick={handleCreateNew}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg gradient-brand text-white text-sm font-semibold shadow-sm shadow-indigo-500/25 hover:opacity-95 transition"
            >
              <PlusIcon className="w-4 h-4" />
              <span>New draft</span>
            </button>
          )}

          {/* Enhance with AI and publishing sit under the post copy. */}
          {!canPublish && !sendsForApproval && (
            <span className="px-3 py-2 rounded-lg bg-surface border border-line text-xs text-muted">
              View only: viewers can see posts but not change them
            </span>
          )}
        </div>
      </header>

      {/* Main Studio Grid */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left column (7 cols): the editor, read-only for viewers */}
        <div ref={leftColumnRef} className="lg:col-span-7 space-y-5 min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
        <fieldset disabled={!canWrite} className="space-y-5 min-w-0">
          {/* Target Accounts Bar — one toggle per connected account, since a
              user can have more than one Page per platform */}
          <div className="p-4 rounded-2xl bg-surface border border-line space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">Publish to</h2>
              {canManageAccounts && (
                <Link
                  href="/dashboard/accounts?connect=1"
                  className="text-[11px] font-semibold text-accent-fg hover:text-accent-fg"
                >
                  + Connect Channel
                </Link>
              )}
            </div>
            {socialAccounts.length === 0 ? (
              <p className="text-xs text-subtle">
                No accounts connected yet.{" "}
                {canManageAccounts ? (
                  <>
                    <Link href="/dashboard/accounts?walkthrough=1" className="text-accent-fg hover:text-accent-fg">
                      Open Setup Walkthrough
                    </Link>
                    .
                  </>
                ) : (
                  "Ask the business owner to connect one."
                )}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {socialAccounts.map((account) => {
                  const platformMeta = PLATFORMS.find(
                    (p) => p.id === normalizePlatformId(account.platform)
                  );
                  const Icon = platformMeta?.icon || FacebookIcon;
                  const isSelected = selectedAccountIds.includes(account.id);
                  return (
                    <button
                      key={account.id}
                      onClick={() => toggleAccount(account.id)}
                      className={`flex items-center gap-2 p-2.5 rounded-md border text-xs font-semibold transition-all text-left ${
                        isSelected
                          ? platformMeta?.color || "text-fg border-subtle/50 bg-surface-2/60"
                          : "border-line bg-canvas/40 text-subtle hover:border-subtle hover:text-fg"
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{account.displayName}</span>
                      {isSelected && <CheckIcon className="w-3.5 h-3.5 ml-auto shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Editor Body */}
          <div className="p-5 rounded-2xl bg-surface border border-line space-y-4">
            {revisingPost && (
              <div className="p-3 rounded-md bg-orange-500/10 border border-orange-500/30 text-xs text-orange-800 dark:text-orange-200 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    Revising &ldquo;{revisingPost.content?.title || "Untitled post"}&rdquo; for {accountName(revisingPost)}
                  </span>
                  <button type="button" onClick={handleCreateNew} className="text-orange-700 dark:text-orange-300 hover:text-fg underline shrink-0">
                    Cancel
                  </button>
                </div>
                {revisingPost.lastApprovalEvent?.comment && (
                  <p className="text-orange-900/90 dark:text-orange-100/90">
                    {revisingPost.lastApprovalEvent.actorName}: &ldquo;{revisingPost.lastApprovalEvent.comment}&rdquo;
                  </p>
                )}
              </div>
            )}
            <div>
              <span className="block text-xs font-medium text-muted mb-1">Campaign</span>
              <CampaignPicker
                campaigns={campaigns}
                value={campaignId}
                onChange={setCampaignId}
                onCreate={handleCreateCampaign}
                canCreate={canWrite}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="post-copy" className="block text-xs font-medium text-muted">Post copy</label>
                <span className="text-[11px] text-subtle">{body.length} characters</span>
              </div>
              <textarea
                id="post-copy"
                rows={6}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  if (guardrailAudit) setGuardrailAudit(null);
                }}
                placeholder='Write your post here, or use "Enhance with AI" below. A photo or video on its own is fine too.'
                className="w-full px-4 py-3 rounded-md bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500 leading-relaxed font-sans"
              />

              {/* Editor: a note to the owner, sent with the post */}
              {sendsForApproval && (
                <div className="pt-3 space-y-1.5">
                  <label htmlFor="approval-note" className="block text-xs font-medium text-muted">
                    Note to the owner (optional)
                  </label>
                  <textarea
                    id="approval-note"
                    rows={2}
                    maxLength={1000}
                    value={approvalNote}
                    onChange={(e) => setApprovalNote(e.target.value)}
                    placeholder="e.g. Could this go out Friday morning? I used the new menu photo."
                    className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                  />
                  <p className="text-[10px] text-subtle">
                    The owner approves it, rejects it, or sends it back with a comment. Nothing is published until they approve.
                  </p>
                </div>
              )}

              {/* Editor actions in one row under the post copy: helpers on the
                  left, saving and sending on the right. Sending needs text or
                  a photo or video. */}
              <div className="flex flex-wrap items-center gap-2 pt-3">
                {canUseAi && (
                  <button
                    type="button"
                    onClick={() => setAiModalOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-accent-fg hover:border-indigo-400 text-xs font-semibold transition whitespace-nowrap"
                  >
                    <SparklesIcon className="w-3.5 h-3.5" />
                    <span>Enhance with AI</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCheckGuardrails}
                  disabled={checkingGuardrails || (!body.trim() && mediaUrls.length === 0)}
                  title="Check the post's text and AI images against your brand guardrails"
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-surface-2 hover:bg-line border border-line text-xs font-semibold text-fg disabled:opacity-50 disabled:cursor-not-allowed transition whitespace-nowrap"
                >
                  <span aria-hidden="true">🛡️</span>
                  <span>{checkingGuardrails ? "Checking…" : "Guardrails"}</span>
                </button>
                {canUseAi && (
                  <button
                    type="button"
                    onClick={handlePredictEngagement}
                    disabled={predictingEngagement || !hasContent}
                    title="Score likely engagement and get format & timing recommendations (F06)"
                    className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-surface-2 hover:bg-line border border-line text-xs font-semibold text-fg disabled:opacity-50 disabled:cursor-not-allowed transition whitespace-nowrap"
                  >
                    <span aria-hidden="true">📈</span>
                    <span>{predictingEngagement ? "Scoring…" : "Predict"}</span>
                  </button>
                )}

                {/* Phones: helpers on one row, saving and sending on the next. */}
                <div className="basis-full h-0 sm:basis-auto sm:h-auto sm:flex-1" />

                {!revisingPost && (
                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    disabled={loading || publishing || !hasContent}
                    className="flex-1 sm:flex-none px-3 py-2 rounded-md bg-surface-2 hover:bg-line border border-line text-xs font-semibold text-fg transition disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    {loading ? "Saving…" : "Save draft"}
                  </button>
                )}
                {sendsForApproval && (
                  <>
                    <ScheduleButton
                      className="flex-1 sm:flex-none"
                      label="Submit for later"
                      confirmLabel="Submit for approval"
                      initial={scheduledAtInput}
                      disabled={loading || !hasContent}
                      busy={submitting}
                      onConfirm={(iso) => handleSubmitForApproval(iso)}
                    />
                    <button
                      type="button"
                      onClick={() => handleSubmitForApproval()}
                      disabled={loading || submitting || !hasContent}
                      className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 transition disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <SendIcon className="w-3.5 h-3.5" />
                      <span>{submitting ? "Sending…" : revisingPost ? "Resubmit" : "Submit for approval"}</span>
                    </button>
                  </>
                )}
                {canPublish && !revisingPost && (
                  <>
                    <ScheduleButton
                      className="flex-1 sm:flex-none"
                      label="Publish later"
                      confirmLabel="Schedule post"
                      initial={scheduledAtInput}
                      disabled={loading || !hasContent}
                      busy={publishing}
                      onConfirm={(iso) => handlePublishNow(iso)}
                    />
                    <button
                      type="button"
                      onClick={() => handlePublishNow()}
                      disabled={loading || publishing || !hasContent}
                      className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 transition disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {publishing ? (
                        <>
                          <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                          <span>{publishStage || "Publishing…"}</span>
                        </>
                      ) : (
                        <>
                          <SendIcon className="w-3.5 h-3.5" />
                          <span>Publish now</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
              {!hasContent && (canPublish || sendsForApproval) && (
                <p className="pt-1.5 text-[11px] text-subtle text-right">Add some text or a photo or video to save or publish.</p>
              )}

              {/* Engagement Prediction Card (F06) */}
              {(predictingEngagement || predictionResult) && (
                <div className="pt-3">
                  <EngagementPredictionCard
                    prediction={predictionResult}
                    loading={predictingEngagement}
                    onRepredict={handlePredictEngagement}
                    onApplyTimeSlot={handleApplyRecommendedSlot}
                    appliedSlotIso={appliedSlotIso}
                  />
                </div>
              )}

              {/* Guardrails Check Trigger & Audit Panel */}
              <div className={guardrailAudit ? "pt-3" : ""}>
                <div className="flex items-center justify-between">
                  {guardrailAudit && <span className="text-xs font-semibold text-fg">Brand guardrails</span>}
                  {guardrailAudit && (
                    <span
                      className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                        guardrailAudit.passed
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                          : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                      }`}
                    >
                      Score: {guardrailAudit.score}/100 — {guardrailAudit.passed ? "PASSED" : "ISSUES FLAGGED"}
                    </span>
                  )}
                </div>

                {guardrailAudit && (
                  <div className="mt-3 p-3.5 rounded-lg bg-canvas border border-line space-y-2 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="p-2 rounded bg-surface/60 border border-line/80">
                        <span className="text-[10px] uppercase font-bold text-muted block">Tone Match</span>
                        <span className={guardrailAudit.tone?.passed ? "text-emerald-700 dark:text-emerald-400 font-semibold" : "text-amber-700 dark:text-amber-400 font-semibold"}>
                          {guardrailAudit.tone?.passed ? "✓ Matches Profile" : "✗ Tone Drift Detected"}
                        </span>
                        <p className="text-[10px] text-muted mt-0.5">
                          Target: {guardrailAudit.tone?.targetTone?.join(", ") || "professional"}
                        </p>
                      </div>

                      <div className="p-2 rounded bg-surface/60 border border-line/80">
                        <span className="text-[10px] uppercase font-bold text-muted block">Banned Claims</span>
                        <span className={guardrailAudit.bannedClaims?.passed ? "text-emerald-700 dark:text-emerald-400 font-semibold" : "text-rose-600 dark:text-rose-400 font-semibold"}>
                          {guardrailAudit.bannedClaims?.passed ? "✓ Clear" : `✗ ${guardrailAudit.bannedClaims?.violations?.length} Violation(s)`}
                        </span>
                        <p className="text-[10px] text-muted mt-0.5">
                          No unauthorized guarantees or baseline claims
                        </p>
                      </div>

                      <div className="p-2 rounded bg-surface/60 border border-line/80">
                        <span className="text-[10px] uppercase font-bold text-muted block">Disclosures</span>
                        <span className={guardrailAudit.disclosures?.passed ? "text-emerald-700 dark:text-emerald-400 font-semibold" : "text-amber-700 dark:text-amber-400 font-semibold"}>
                          {guardrailAudit.disclosures?.passed ? "✓ Clear" : `✗ Missing Disclosures`}
                        </span>
                        <p className="text-[10px] text-muted mt-0.5">
                          FTC #ad / #sponsored / legal tags
                        </p>
                      </div>
                    </div>

                    <GeneratedImagesCheck images={guardrailAudit.images} />

                    {guardrailAudit.violations?.length > 0 && (
                      <div className="p-2 rounded bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-[11px] space-y-1">
                        <span className="font-bold block">Issues to Resolve:</span>
                        {guardrailAudit.violations.map((v, i) => (
                          <div key={i} className="flex items-start gap-1.5">
                            <span>•</span>
                            <span>{v.message || v.reason || v.phrase || "Policy violation"}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="text-[10px] text-muted flex items-center justify-between border-t border-line pt-1.5">
                      <span>Approval remains mandatory even when guardrails pass.</span>
                      <span className="text-accent-fg font-medium">Safety Net Active</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Media Attachment */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-medium text-muted">Photos or Videos</label>
                <span className="text-[10px] text-subtle">{mediaUrls.length}/{MAX_MEDIA} attached</span>
              </div>

              {mediaUrls.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  {mediaUrls.map((url, i) => (
                    <div
                      key={i}
                      className="relative w-16 h-16 rounded-md overflow-hidden bg-surface border border-line shrink-0"
                    >
                      {isVideoUrl(url) ? (
                        <video src={url} className="w-full h-full object-cover" muted />
                      ) : (
                        <img src={url} alt={`Attachment ${i + 1}`} className="w-full h-full object-cover" />
                      )}
                      <button
                        onClick={() => handleRemoveMedia(i)}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded bg-canvas/80 text-fg hover:text-rose-600 dark:hover:text-rose-400 text-[10px] leading-none flex items-center justify-center"
                        title="Remove"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {mediaUrls.length < MAX_MEDIA ? (
                <label className="flex flex-col items-center justify-center gap-1 py-3 rounded-md bg-canvas border border-dashed border-line hover:border-indigo-500/50 text-muted hover:text-accent-fg cursor-pointer transition">
                  <span className="text-xs font-semibold">
                    {uploading ? "Uploading..." : mediaUrls.length > 0 ? "Add another image or video" : "Click to upload an image or video"}
                  </span>
                  <span className="text-[10px] text-subtle">JPG, PNG, WebP up to 10MB (MP4 up to 25MB), {MAX_MEDIA} max</span>
                  <input
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    onChange={handleFilesSelected}
                    disabled={uploading}
                    className="hidden"
                  />
                </label>
              ) : (
                <p className="text-[10px] text-subtle text-center py-1">Maximum of {MAX_MEDIA} files reached</p>
              )}

              {hasInstagramSelected && mediaUrls.length === 0 && (
                <p className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                  Instagram requires at least one photo before publishing.
                </p>
              )}
              {hasInstagramSelected && mediaUrls.length >= 2 && (
                <p className="mt-1.5 text-[11px] text-subtle">
                  {mediaUrls.length} photos attached — will publish as an Instagram carousel.
                </p>
              )}

              {/* F18: AI images, just under the upload box. */}
              {canUseAi && !showImagePanel && (
                <button
                  ref={imageButtonRef}
                  type="button"
                  onClick={() => setShowImagePanel(true)}
                  className="mt-2 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-accent-fg hover:border-indigo-400 text-xs font-semibold transition"
                >
                  <SparklesIcon className="w-3.5 h-3.5" />
                  Create images with AI
                </button>
              )}

              {showImagePanel && canUseAi && (
                <AiImagePanel
                  caption={body}
                  platforms={selectedPlatforms}
                  mediaUrls={mediaUrls}
                  maxMedia={MAX_MEDIA}
                  onAttach={(url) => {
                    setMediaUrls((prev) => (prev.length < MAX_MEDIA && !prev.includes(url) ? [...prev, url] : prev));
                    setGuardrailAudit(null);
                    setPredictionResult(null);
                  }}
                  onClose={() => setShowImagePanel(false)}
                  addToast={addToast}
                />
              )}
            </div>

            {/* Google Business Profile options, when a Google listing is selected.
                When to publish is chosen with "Publish later". */}
            {hasGbpSelected && (
              <div className="p-4 rounded-lg bg-canvas/70 border border-line space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                      <GoogleIcon className="w-3.5 h-3.5" />
                      <span>Google Business Profile post options</span>
                    </div>
                    <span className="text-[10px] text-muted">Search &amp; Maps</span>
                  </div>

                  {unverifiedGbpAccount && (
                    <div className="p-3 rounded-md bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
                      <div className="flex items-center gap-2">
                        <span className="text-base">⚠️</span>
                        <span>
                          <strong>Listing Verification Required:</strong> {unverifiedGbpAccount.displayName || "Google Business Profile"} is unverified. Verification takes several business days.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsWalkthroughOpen(true)}
                        className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-100 border border-amber-500/40 text-[11px] font-semibold transition shrink-0"
                      >
                        Setup Walkthrough →
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-medium text-muted mb-1">
                        Topic Type (4 GBP post types)
                      </label>
                      <select
                        value={gbpTopicType}
                        onChange={(e) => setGbpTopicType(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg focus:outline-none focus:border-amber-500"
                      >
                        <option value="STANDARD">Standard Update</option>
                        <option value="EVENT">Event</option>
                        <option value="OFFER">Special Offer</option>
                        <option value="ALERT">COVID-19 / Safety Alert</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-muted mb-1">
                        Call to Action (CTA Button)
                      </label>
                      <select
                        value={gbpCtaAction}
                        onChange={(e) => setGbpCtaAction(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg focus:outline-none focus:border-amber-500"
                      >
                        <option value="">None</option>
                        <option value="LEARN_MORE">Learn More</option>
                        <option value="ORDER">Order Online</option>
                        <option value="BOOK">Book</option>
                        <option value="SHOP">Shop</option>
                        <option value="SIGN_UP">Sign Up</option>
                        <option value="CALL">Call Now (Uses listing phone)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-muted mb-1">
                        CTA Target URL {gbpCtaAction === "CALL" ? "(Not needed for Call)" : ""}
                      </label>
                      <input
                        type="url"
                        disabled={gbpCtaAction === "CALL" || !gbpCtaAction}
                        value={gbpCtaUrl}
                        onChange={(e) => setGbpCtaUrl(e.target.value)}
                        placeholder={gbpCtaAction === "CALL" ? "Uses listing phone" : "https://yourbusiness.com/deal"}
                        className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-amber-500 disabled:opacity-40"
                      />
                    </div>
                  </div>

                  {/* EVENT specific fields */}
                  {gbpTopicType === "EVENT" && (
                    <div className="p-3 rounded-md bg-canvas/60 border border-line space-y-2">
                      <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">Event Details</span>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-medium text-muted mb-1">Event Title</label>
                          <input
                            type="text"
                            value={gbpEventTitle}
                            onChange={(e) => setGbpEventTitle(e.target.value)}
                            placeholder="e.g. Weekend Artisan Tasting"
                            className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-muted mb-1">
                            Start Date <span className="text-amber-700 dark:text-amber-400 font-semibold">* (Required for publish)</span>
                          </label>
                          <input
                            type="date"
                            value={gbpStartDate}
                            onChange={(e) => setGbpStartDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg focus:outline-none focus:border-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-muted mb-1">
                            End Date <span className="text-amber-700 dark:text-amber-400 font-semibold">* (Required for publish)</span>
                          </label>
                          <input
                            type="date"
                            value={gbpEndDate}
                            onChange={(e) => setGbpEndDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg focus:outline-none focus:border-amber-500"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* OFFER specific fields */}
                  {gbpTopicType === "OFFER" && (
                    <div className="p-3 rounded-md bg-canvas/60 border border-line space-y-2">
                      <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">Offer Details</span>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-medium text-muted mb-1">Coupon Code (optional)</label>
                          <input
                            type="text"
                            value={gbpCouponCode}
                            onChange={(e) => setGbpCouponCode(e.target.value)}
                            placeholder="e.g. TASTE20"
                            className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-muted mb-1">Redeem Online URL</label>
                          <input
                            type="url"
                            value={gbpRedeemUrl}
                            onChange={(e) => setGbpRedeemUrl(e.target.value)}
                            placeholder="https://yourbusiness.com/redeem"
                            className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-muted mb-1">Terms &amp; Conditions</label>
                          <input
                            type="text"
                            value={gbpTerms}
                            onChange={(e) => setGbpTerms(e.target.value)}
                            placeholder="e.g. One per customer. Valid this weekend."
                            className="w-full px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-amber-500"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ALERT specific fields */}
                  {gbpTopicType === "ALERT" && (
                    <div className="p-3 rounded-md bg-amber-500/10 border border-amber-500/20 space-y-1.5">
                      <label className="block text-[10px] font-medium text-amber-700 dark:text-amber-300">Alert Type</label>
                      <select
                        value={gbpAlertType}
                        onChange={(e) => setGbpAlertType(e.target.value)}
                        className="w-full sm:w-60 px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg focus:outline-none focus:border-amber-500"
                      >
                        <option value="COVID_19">COVID-19 / Public Safety Advisory</option>
                      </select>
                      <p className="text-[10px] text-amber-800/80 dark:text-amber-200/80">
                        Alert posts are pinned prominently to your Google Business Profile to inform local customers.
                      </p>
                    </div>
                  )}
              </div>
            )}

          </div>
        </fieldset>

        {/* Smart Link & Lead Capture (F25): available on every post regardless of channel */}
        <SmartLinkCard
          postId={revisingPost?.id || activeDraft?.id || null}
          postStatus={revisingPost?.status || activeDraft?.status || "draft"}
          initialSmartLink={revisingPost?.smartLink || activeDraft?.smartLink || null}
          canManage={can(currentWorkspace, "inquiry.manage")}
          canReadInquiries={can(currentWorkspace, "inquiry.read")}
          hasGbpSelected={hasGbpSelected}
          onInsertIntoCaption={
            canWrite
              ? (url) => {
                  setBody((prev) => insertLinkIntoCaption(prev, url));
                  addToast("success", "Added Smart Link to your post caption");
                }
              : null
          }
          onUseAsGbpCta={
            canWrite
              ? (url) => {
                  setGbpCtaUrl(url);
                  if (!gbpCtaAction || gbpCtaAction === "CALL") setGbpCtaAction("LEARN_MORE");
                  addToast("success", "Set Smart Link as GBP call-to-action URL");
                }
              : null
          }
          onToast={addToast}
        />

        </div>

        {/* Right column (5 cols): the live preview (or the published post), the
            publishing pipeline and the saved drafts */}
        <div
          ref={rightColumnRef}
          className="lg:col-span-5 space-y-3 scroll-mt-24 min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1"
        >
          {livePostId ? (
            <PublishedPostPanel
              postId={livePostId}
              socialAccounts={socialAccounts}
              canRefreshMetrics={canWrite}
              canReadInquiries={can(currentWorkspace, "inquiry.read")}
              onClose={() => setLivePostId(null)}
            />
          ) : (
          <div className="p-3.5 rounded-2xl bg-surface border border-line space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-fg shrink-0">Live preview</h2>
              {/* Preview platform selector */}
              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded bg-canvas border border-line">
                {previewTabs.map((plt) => {
                  const meta = PLATFORMS.find((p) => p.id === plt);
                  // How many selected destinations get the post on this
                  // platform; no count when nothing is selected.
                  const count =
                    selectedPlatforms.length > 0
                      ? selectedOnPlatform(socialAccounts, selectedAccountIds, plt).length
                      : 0;
                  return (
                    <button
                      key={plt}
                      type="button"
                      onClick={() => setPreviewPlatform(plt)}
                      aria-pressed={effectivePreviewPlatform === plt}
                      className={`px-2 py-1 rounded text-[11px] font-semibold transition ${
                        effectivePreviewPlatform === plt
                          ? "bg-indigo-600 text-white"
                          : "text-muted hover:text-fg"
                      }`}
                    >
                      {meta?.label || plt}
                      {count > 0 && ` (${count})`}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Feed card; on desktop it's capped so the lists below stay in view */}
            <div className="rounded-md bg-canvas border border-line p-3 lg:max-h-[13rem] lg:overflow-y-auto">
              <FeedPostPreview
                platform={effectivePreviewPlatform}
                accountName={previewAccount?.displayName}
                body={body}
                mediaUrls={mediaUrls}
                mediaIndex={previewMediaIndex}
                onSelectMedia={setPreviewMediaIndex}
                gbp={{
                  topicType: gbpTopicType,
                  eventTitle: gbpEventTitle,
                  startDate: gbpStartDate,
                  endDate: gbpEndDate,
                  couponCode: gbpCouponCode,
                  redeemUrl: gbpRedeemUrl,
                  terms: gbpTerms,
                  ctaAction: gbpCtaAction,
                }}
              />
            </div>

            <PreviewDestinations
              platform={effectivePreviewPlatform}
              accounts={previewDestinations}
              activeId={previewAccount?.id}
              onSelect={setPreviewAccountId}
            />
          </div>
          )}

          {/* Publishing pipeline: a short list; a post opens in place. Outside
              the editor's fieldset, so viewers can still open posts. */}
          <section className="p-3.5 rounded-2xl bg-surface border border-line space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-fg shrink-0">
                Publishing pipeline <span className="text-subtle font-medium">{filteredPipelinePosts.length}</span>
              </h2>
              <div className="flex items-center gap-1.5">
                <select
                  value={pipelineFilter}
                  onChange={(e) => setPipelineFilter(e.target.value)}
                  aria-label="Filter the pipeline by status"
                  className="px-2 py-1 rounded bg-canvas border border-line text-[11px] text-fg focus:outline-none focus:border-indigo-500"
                >
                  <option value="all">All statuses</option>
                  <option value="pending_approval">Needs approval{pendingCount ? ` (${pendingCount})` : ""}</option>
                  <option value="changes_requested">Changes requested</option>
                  <option value="rejected">Rejected</option>
                  <option value="approved">Approved{approvedCount ? ` (${approvedCount})` : ""}</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="published">Published</option>
                  <option value="failed">Failed</option>
                </select>
                {/* Campaign filter (#26), shared with the saved drafts. */}
                {campaigns.length > 0 && (
                  <select
                    value={campaignFilter}
                    onChange={(e) => setCampaignFilter(e.target.value)}
                    aria-label="Filter the pipeline by campaign"
                    className="px-2 py-1 rounded bg-canvas border border-line text-[11px] text-fg focus:outline-none focus:border-indigo-500 max-w-[140px]"
                  >
                    <option value="all">All campaigns</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={loadPosts}
                  disabled={loadingPosts}
                  title="Refresh"
                  aria-label="Refresh the pipeline"
                  className="p-1.5 rounded bg-canvas border border-line text-muted hover:text-fg transition"
                >
                  <RefreshIcon className={`w-3.5 h-3.5 ${loadingPosts ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

            {canPublish && approvedCount > 0 && (
              <button
                type="button"
                onClick={handlePublishAllApproved}
                disabled={postActionId === "batch"}
                className="w-full px-3 py-1.5 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 transition flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                <SendIcon className="w-3.5 h-3.5" />
                <span>{postActionId === "batch" ? "Queuing…" : `Publish all approved (${approvedCount})`}</span>
              </button>
            )}

            {filteredPipelinePosts.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-4 py-5 text-center text-xs text-subtle">
                {pipelinePosts.length === 0
                  ? "Posts sent for approval, scheduled or published appear here."
                  : "No posts match these filters."}
              </p>
            ) : (
              <div className="space-y-1">
                {shownPipelinePosts.map((post) => {
                  const isBusy = postActionId === post.id;
                  const isOpen = openPipelineId === post.id;
                  const guardrails = recheckedGuardrails[post.id] || post.aiMetadata?.guardrails;
                  const guardrailsOpen = Boolean(guardrailsOpenByPost[post.id]);
                  const campaignName = post.campaignId && campaignNameById[post.campaignId];

                  return (
                    <PostListRow
                      key={post.id}
                      id={`pipeline-post-${post.id}`}
                      icon={<PlatformIcon platform={post.channel} className="w-4 h-4" />}
                      thumb={postThumb(post)}
                      snippet={postSnippet(post)}
                      badges={
                        <>
                          <RowBadge className={PIPELINE_STATUS_STYLES[post.status] || PIPELINE_STATUS_STYLES.draft}>
                            {STATUS_LABELS[post.status] || post.status}
                          </RowBadge>
                          {guardrails && !guardrails.passed && (
                            <RowBadge
                              className="bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                              title={`${guardrails.violations?.length || 1} brand guardrail issue(s) flagged`}
                            >
                              ⚠
                            </RowBadge>
                          )}
                        </>
                      }
                      meta={[post.authorName, accountName(post), postTime(post)].filter(Boolean).join(" · ")}
                      open={isOpen}
                      highlighted={highlightPostId === post.id}
                      onToggle={() => setOpenPipelineId(isOpen ? null : post.id)}
                    >
                      <PipelinePostPreview post={post} accountName={accountName(post)} />

                      {campaignName && (
                        <p className="text-[11px] text-muted">
                          Campaign: <span className="font-semibold text-fg">{campaignName}</span>
                        </p>
                      )}

                      {post.scheduledAt && (
                        <div className="text-[11px] text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                          <ClockIcon className="w-3.5 h-3.5" />
                          <span>Scheduled: {new Date(post.scheduledAt).toLocaleString()}</span>
                        </div>
                      )}

                      {post.errorMessage && (
                        <div className="p-2 rounded bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-700 dark:text-rose-300 break-words [overflow-wrap:anywhere]">
                          {post.errorMessage}
                        </div>
                      )}

                      {guardrails && (
                        <button
                          type="button"
                          onClick={() => setGuardrailsOpenByPost((prev) => ({ ...prev, [post.id]: !guardrailsOpen }))}
                          aria-expanded={guardrailsOpen}
                          className={`text-[11px] font-semibold hover:underline ${
                            guardrails.passed ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"
                          }`}
                        >
                          {guardrails.passed
                            ? "✓ Brand guardrails passed"
                            : `⚠️ ${guardrails.violations?.length || 1} brand guardrail issue(s) flagged`}
                          {guardrailsOpen ? " · Hide details" : " · Show details"}
                        </button>
                      )}
                      {guardrails && guardrailsOpen && (
                        <GuardrailsAuditCard
                          report={guardrails}
                          loading={recheckingGuardrailsId === post.id}
                          onReaudit={() => handleRecheckPostGuardrails(post)}
                        />
                      )}

                      {post.lastApprovalEvent?.comment && (
                        <div className="p-2 rounded bg-surface/70 border border-line text-[11px] text-fg">
                          <span className="font-semibold text-fg">{post.lastApprovalEvent.actorName}</span>
                          <span className="text-subtle"> · {APPROVAL_STEP_WORDS[post.lastApprovalEvent.action]}: </span>
                          &ldquo;{post.lastApprovalEvent.comment}&rdquo;
                        </div>
                      )}

                      {canReview && post.status === "pending_approval" && (
                        <div className="p-2.5 rounded bg-amber-500/5 border border-amber-500/20 space-y-2">
                          <textarea
                            rows={2}
                            maxLength={1000}
                            aria-label="Comment for the editor"
                            value={reviewComments[post.id] || ""}
                            onChange={(e) => setReviewComments((prev) => ({ ...prev, [post.id]: e.target.value }))}
                            placeholder="Comment for the editor (needed to request changes)"
                            className="w-full px-2.5 py-1.5 rounded bg-canvas border border-line text-[11px] text-fg placeholder:text-subtle focus:outline-none focus:border-amber-500"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleReview(post, "approve")}
                              disabled={isBusy}
                              className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition disabled:opacity-60"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReview(post, "request_changes")}
                              disabled={isBusy}
                              className="px-2.5 py-1 rounded bg-orange-600/20 hover:bg-orange-600/30 border border-orange-500/40 text-orange-800 dark:text-orange-200 font-semibold transition disabled:opacity-60"
                            >
                              Request changes
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReview(post, "reject")}
                              disabled={isBusy}
                              className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-800 dark:text-rose-200 font-semibold transition disabled:opacity-60"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        {sendsForApproval && REVISABLE.includes(post.status) && (
                          <button
                            type="button"
                            onClick={() => handleRevise(post)}
                            className="px-2.5 py-1 rounded bg-orange-600/20 hover:bg-orange-600/30 border border-orange-500/40 text-orange-800 dark:text-orange-200 font-semibold transition"
                          >
                            {post.status === "draft" ? "Edit & submit" : "Revise"}
                          </button>
                        )}
                        {(post.status === "approved" || post.status === "failed") && canPublish && (
                          <button
                            type="button"
                            onClick={() => handlePublishPipelinePost(post)}
                            disabled={isBusy}
                            className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold transition"
                          >
                            {isBusy ? "Queuing…" : post.status === "failed" ? "Retry publish" : "Publish now"}
                          </button>
                        )}
                        {post.status === "published" && (
                          <button
                            type="button"
                            onClick={() => showLivePost(post.id)}
                            aria-pressed={livePostId === post.id}
                            className="px-2.5 py-1 rounded bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-semibold transition"
                          >
                            View live post
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleHistory(post.id)}
                          className="px-2.5 py-1 rounded bg-surface-2 hover:bg-line border border-line text-fg font-semibold transition"
                        >
                          {historyByPost[post.id] ? "Hide history" : "History"}
                        </button>
                      </div>

                      {historyByPost[post.id] && (
                        <ol className="p-2.5 rounded bg-surface/70 border border-line space-y-1.5 text-[11px]">
                          {historyByPost[post.id].length === 0 ? (
                            <li className="text-subtle">No approval steps yet.</li>
                          ) : (
                            historyByPost[post.id].map((event) => (
                              <li key={event.id} className="text-fg">
                                <span className="text-subtle">{new Date(event.timestamp).toLocaleString()} · </span>
                                <span className="font-semibold text-fg">{event.actorName}</span>{" "}
                                {HISTORY_WORDS[event.action] || event.action}
                                {event.comment && <>: &ldquo;{event.comment}&rdquo;</>}
                              </li>
                            ))
                          )}
                        </ol>
                      )}
                    </PostListRow>
                  );
                })}
                <SeeMore hidden={hiddenPipelineCount} expanded={pipelineShowAll} onToggle={() => setPipelineShowAll(!pipelineShowAll)} />
              </div>
            )}
          </section>

          {/* Saved drafts, a short list like the pipeline */}
          <DraftFeedPanel
            drafts={visibleDrafts}
            socialAccounts={socialAccounts}
            activeDraftId={activeDraft?.id}
            onOpenDraft={(d) => {
              setRevisingPost(null);
              setActiveDraft(d);
            }}
            onDeleteDraft={(d) => handleDeleteDraft(d.id)}
            canDelete={(d) => canDeleteAny || (canWrite && d.authorId === user?.id)}
            campaigns={campaigns}
            campaignFilter={campaignFilter}
            onCampaignFilterChange={setCampaignFilter}
          />
        </div>
      </div>

      {/* AI Assistant Modal */}
      <AIModal
        connectedPlatforms={socialAccounts}
        selectedPlatforms={selectedPlatforms}
        initialContent={body}
        onInsert={(text) => setBody((prev) => (prev ? `${prev}\n\n${text}` : text))}
        onDraftCreated={() => {
          loadDrafts();
          loadPosts();
        }}
      />

      {/* Setup Walkthrough Modal (#08, F27) */}
      <SetupWalkthroughModal
        isOpen={isWalkthroughOpen}
        initialPlatform="gbp"
        activeBlocker={{ platform: "gbp", blockerReason: "unverified_gbp" }}
        onClose={() => setIsWalkthroughOpen(false)}
      />
    </div>
  );
}
