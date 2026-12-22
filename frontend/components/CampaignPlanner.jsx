"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { useAppStore } from "../lib/store";
import { api } from "../lib/apiClient";
import { can } from "../lib/roles";
import { SignInPrompt } from "./SignInPrompt";
import {
  DEFAULT_MODEL_LIST,
  FailoverNoticeBanner,
  ModelSelector,
  ProviderBadge,
} from "./ModelSelector";
import { MonthlyPlannerForm } from "./MonthlyPlannerForm";
import { STATUS_LABELS } from "../lib/dashboard";
import {
  buildCalendarDays,
  groupPostsByDay,
  getDefaultDateRange,
  toDateTimeLocalValue,
  computeCampaignProgress,
} from "../lib/campaignCalendar";
import {
  SparklesIcon,
  PlusIcon,
  TrashIcon,
  CheckIcon,
  ClockIcon,
  RefreshIcon,
  SendIcon,
  SpinnerIcon,
  InstagramIcon,
  FacebookIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
  XIcon,
} from "./Icons";

const CHANNELS = [
  {
    id: "instagram",
    label: "Instagram",
    short: "IG",
    icon: InstagramIcon,
    maxChars: 2200,
    badge: "text-pink-700 dark:text-pink-300 border-pink-500/40 bg-pink-500/10",
  },
  {
    id: "facebook",
    label: "Facebook",
    short: "FB",
    icon: FacebookIcon,
    maxChars: 5000,
    badge: "text-blue-700 dark:text-blue-300 border-blue-500/40 bg-blue-500/10",
  },
  {
    id: "twitter",
    label: "Twitter / X",
    short: "X",
    icon: TwitterIcon,
    maxChars: 280,
    badge: "text-sky-700 dark:text-sky-300 border-sky-500/40 bg-sky-500/10",
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    short: "LI",
    icon: LinkedInIcon,
    maxChars: 3000,
    badge: "text-blue-800 dark:text-blue-200 border-blue-400/40 bg-blue-400/10",
  },
  {
    id: "gbp",
    label: "Google Business",
    short: "GBP",
    icon: GoogleIcon,
    maxChars: 1500,
    badge: "text-amber-700 dark:text-amber-300 border-amber-500/40 bg-amber-500/10",
  },
];

const CHANNEL_MAP = Object.fromEntries(CHANNELS.map((c) => [c.id, c]));

const GOAL_PRESETS = [
  "Promote our new service launch and drive bookings this week",
  "Run a limited-time weekend offer to attract local customers",
  "Share customer stories and behind-the-scenes proof to build trust",
  "Re-engage past customers with helpful tips and a clear invitation to visit",
];

const TONE_OPTIONS = [
  { value: "professional", label: "Professional" },
  { value: "friendly", label: "Friendly" },
  { value: "casual", label: "Casual" },
  { value: "bold", label: "Bold" },
  { value: "playful", label: "Playful" },
  { value: "authoritative", label: "Authoritative" },
];

const CAMPAIGN_STATUS_STYLES = {
  planning: "bg-surface-2 text-fg border-line",
  active: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  paused: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  completed: "bg-indigo-500/15 text-accent-fg border-indigo-500/30",
};

// Reuses the exact post status palette from ContentStudio.jsx so statuses look identical everywhere (#01 / #18).
const POST_STATUS_STYLES = {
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

function normalizeChannelId(ch) {
  const key = String(ch || "").toLowerCase().trim();
  if (key === "google_business" || key === "google") return "gbp";
  if (key === "x") return "twitter";
  return CHANNEL_MAP[key] ? key : "instagram";
}

function formatShortDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return format(d, "MMM d, yyyy");
}

/** "Dec 16, 2026 – Dec 22, 2026", one end if only one is set, or "No dates yet". */
function formatDateRange(start, end) {
  const [a, b] = [start, end].map((iso) => (iso && !Number.isNaN(new Date(iso).getTime()) ? formatShortDate(iso) : null));
  if (a && b) return `${a} – ${b}`;
  if (a) return `From ${a}`;
  if (b) return `Until ${b}`;
  return "No dates yet";
}

function formatTime(iso) {
  if (!iso) return "Unscheduled";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unscheduled";
  return format(d, "h:mm a");
}

function parseHashtagsInput(text) {
  return String(text || "")
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith("#") ? t : `#${t.replace(/^#+/, "")}`));
}

export function CampaignPlanner() {
  const {
    user,
    authReady,
    token,
    currentWorkspace,
    socialAccounts,
    addToast,
    setBusinessProfileOpen,
  } = useAppStore();

  const canWrite = can(currentWorkspace, "campaign.write");
  const canDelete = can(currentWorkspace, "campaign.delete");
  const canSubmit = can(currentWorkspace, "post.submit");
  const canReview = can(currentWorkspace, "post.review");
  const canPublish = can(currentWorkspace, "post.publish");

  const defaultDates = useMemo(() => getDefaultDateRange(7), []);

  // Workspace data
  const [campaigns, setCampaigns] = useState([]);
  const detailRef = useRef(null);
  const [loadingList, setLoadingList] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedCampaignId, setSelectedCampaignId] = useState(null);
  const [selectedCampaign, setSelectedCampaign] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [businessProfile, setBusinessProfile] = useState(null);

  // Mode: "builder" (create/plan new campaign) vs "detail" (viewing saved campaign)
  const [mode, setMode] = useState("builder");
  const [builderType, setBuilderType] = useState("monthly"); // "monthly" | "goal"
  const [viewLayout, setViewLayout] = useState("calendar"); // "calendar" | "timeline"

  // Goal Builder form state
  const [goal, setGoal] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [startDate, setStartDate] = useState(defaultDates.startDate);
  const [endDate, setEndDate] = useState(defaultDates.endDate);
  const [selectedChannels, setSelectedChannels] = useState(["instagram", "facebook"]);
  const [channelsInitialized, setChannelsInitialized] = useState(false);
  const [postsPerWeek, setPostsPerWeek] = useState(5);
  const [tone, setTone] = useState("professional");
  const [notes, setNotes] = useState("");
  const [selectedModelProvider, setSelectedModelProvider] = useState("auto");
  const [availableModels, setAvailableModels] = useState(DEFAULT_MODEL_LIST);
  const [nextProvider, setNextProvider] = useState("groq");

  // Generated preview state (preview-then-save flow)
  const [generating, setGenerating] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [previewPlan, setPreviewPlan] = useState(null);

  // Inline post editor modal (used for both preview posts and saved campaign posts)
  const [editingPost, setEditingPost] = useState(null); // { kind: "preview" | "saved" | "new", index?, post }
  const [savingPostEdit, setSavingPostEdit] = useState(false);

  // Delete campaign modal
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteDraftsToo, setDeleteDraftsToo] = useState(false);
  const [deletingCampaign, setDeletingCampaign] = useState(false);

  // Bulk workflow actions loading state
  const [bulkBusy, setBulkBusy] = useState(null); // "submit" | "approve" | "publish" | null

  // Connected platform IDs for visual indicators
  const connectedPlatforms = useMemo(() => {
    return new Set(socialAccounts.map((a) => normalizeChannelId(a.platform)));
  }, [socialAccounts]);
  // A channel can be picked once it's connected; with nothing connected yet,
  // any channel can be planned for.
  const channelUsable = (id) => connectedPlatforms.size === 0 || connectedPlatforms.has(id);

  // Load workspace campaigns + business profile on auth/workspace change
  useEffect(() => {
    if (!authReady || !user) return;
    setPreviewPlan(null);
    setSelectedCampaign(null);
    setSelectedCampaignId(null);
    setChannelsInitialized(false);
    loadCampaigns();
    api.businessProfile
      .get()
      .then((bp) => {
        setBusinessProfile(bp);
        if (bp?.tone?.length) setTone(bp.tone[0]);
      })
      .catch(() => {});
    api.ai
      .getModels()
      .then((status) => {
        if (Array.isArray(status?.models) && status.models.length > 0) {
          setAvailableModels(status.models);
        }
        if (status?.nextProvider) {
          setNextProvider(status.nextProvider);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, token, user, currentWorkspace]);

  // Pre-select connected channels or profile activeChannels once loaded
  useEffect(() => {
    if (channelsInitialized) return;
    const connectedList = [...connectedPlatforms].filter((c) => CHANNEL_MAP[c]);
    if (connectedList.length > 0) {
      setSelectedChannels(connectedList);
      setChannelsInitialized(true);
    } else if (businessProfile?.activeChannels?.length > 0) {
      const fromProfile = [...new Set(businessProfile.activeChannels.map(normalizeChannelId))];
      if (fromProfile.length > 0) {
        setSelectedChannels(fromProfile);
        setChannelsInitialized(true);
      }
    }
  }, [connectedPlatforms, businessProfile, channelsInitialized]);

  async function loadCampaigns(selectId = null) {
    setLoadingList(true);
    try {
      const items = await api.campaigns.list();
      setCampaigns(items);
      if (selectId) {
        setSelectedCampaignId(selectId);
        setMode("detail");
        await loadCampaignDetail(selectId);
      } else if (items.length > 0 && !canWrite) {
        // Viewers cannot create campaigns, so open the first existing campaign automatically
        setSelectedCampaignId(items[0].id);
        setMode("detail");
        await loadCampaignDetail(items[0].id);
      }
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to load campaigns");
    } finally {
      setLoadingList(false);
    }
  }

  async function loadCampaignDetail(id) {
    if (!id) return;
    setLoadingDetail(true);
    try {
      const data = await api.campaigns.getById(id);
      setSelectedCampaign(data);
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to load campaign details");
    } finally {
      setLoadingDetail(false);
    }
  }

  function applyDurationPreset(days) {
    const base = startDate ? new Date(`${startDate}T00:00:00`) : new Date();
    const start = Number.isNaN(base.getTime()) ? new Date() : base;
    const end = new Date(start.getTime() + Math.max(0, days - 1) * 24 * 60 * 60 * 1000);
    setStartDate(format(start, "yyyy-MM-dd"));
    setEndDate(format(end, "yyyy-MM-dd"));
  }

  function toggleChannel(channelId) {
    setSelectedChannels((prev) => {
      if (prev.includes(channelId)) {
        if (prev.length === 1) {
          addToast("info", "Select at least one target channel");
          return prev;
        }
        return prev.filter((c) => c !== channelId);
      }
      return [...prev, channelId];
    });
  }

  async function handleGeneratePlan(e) {
    e?.preventDefault();
    if (!goal.trim()) {
      return addToast("error", "Enter a campaign goal first (e.g. 'Promote my new service')");
    }
    if (selectedChannels.length === 0) {
      return addToast("error", "Select at least one channel");
    }

    setGenerating(true);
    try {
      const res = await api.campaigns.plan({
        goal: goal.trim(),
        name: campaignName.trim() || undefined,
        channels: selectedChannels,
        startDate,
        endDate,
        postsPerWeek: Number(postsPerWeek) || 5,
        tone,
        notes: notes.trim() || undefined,
        save: false,
        modelProvider: selectedModelProvider,
      });
      setPreviewPlan(res.plan);
      if (res.plan?.nextProvider) {
        setNextProvider(res.plan.nextProvider);
      }
      if (res.plan?.fallbackUsed && res.plan?.fallbackNotice) {
        addToast("info", res.plan.fallbackNotice);
      }
      if (!campaignName.trim() && res.plan?.name) {
        setCampaignName(res.plan.name);
      }
      addToast(
        "success",
        `Generated ${res.plan?.posts?.length || 0}-post campaign plan across ${res.plan?.channels?.length || 0} channel(s)`
      );
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to generate campaign plan");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSavePreviewPlan() {
    if (!previewPlan) return;
    if (!previewPlan.posts?.length) {
      return addToast("error", "Add at least one post before saving the campaign");
    }
    setSavingPlan(true);
    try {
      const created = await api.campaigns.create({
        name: (campaignName || previewPlan.name || "Untitled Campaign").trim(),
        goal: previewPlan.goal,
        startDate: previewPlan.startDate,
        endDate: previewPlan.endDate,
        status: "planning",
        planType: previewPlan.planType || "goal",
        channels: previewPlan.channels,
        tone: previewPlan.tone,
        postsPerWeek: previewPlan.postsPerWeek,
        strategySummary: previewPlan.strategySummary,
        contentPillars: previewPlan.contentPillars,
        aiMetadata: {
          planType: previewPlan.planType || "goal",
          ...(previewPlan.month ? { month: previewPlan.month } : {}),
          ...(previewPlan.categoryBreakdown ? { categoryBreakdown: previewPlan.categoryBreakdown } : {}),
          provider: previewPlan.provider,
          model: previewPlan.model,
          generatedAt: previewPlan.generatedAt,
        },
        posts: previewPlan.posts.map((p) => ({
          title: p.title,
          body: p.body,
          channel: normalizeChannelId(p.channel),
          scheduledAt: p.scheduledAt || null,
          hashtags: p.hashtags || [],
          pillar: p.pillar || "",
          ...(p.category ? { category: p.category } : {}),
          callToAction: p.callToAction || "",
        })),
      });

      addToast("success", `Saved "${created.name}" with ${created.posts?.length || 0} scheduled drafts`);
      setPreviewPlan(null);
      setGoal("");
      setCampaignName("");
      setNotes("");
      await loadCampaigns(created.id);
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to save campaign");
    } finally {
      setSavingPlan(false);
    }
  }

  async function handleUpdateCampaignStatus(newStatus) {
    if (!selectedCampaign) return;
    try {
      const updated = await api.campaigns.update(selectedCampaign.id, { status: newStatus });
      setSelectedCampaign((prev) => ({ ...prev, ...updated }));
      setCampaigns((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
      addToast("success", `Campaign marked as ${newStatus}`);
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to update campaign status");
    }
  }

  async function handleConfirmDeleteCampaign() {
    if (!deleteTarget) return;
    setDeletingCampaign(true);
    try {
      const res = await api.campaigns.delete(deleteTarget.id, { deleteDrafts: deleteDraftsToo });
      addToast(
        "success",
        deleteDraftsToo
          ? `Deleted campaign (${res.deletedDraftsCount} draft(s) deleted, ${res.unlinkedCount} post(s) unlinked)`
          : `Deleted campaign (${res.unlinkedCount} post(s) kept and unlinked)`
      );
      setDeleteTarget(null);
      setDeleteDraftsToo(false);
      if (selectedCampaignId === deleteTarget.id) {
        setSelectedCampaignId(null);
        setSelectedCampaign(null);
        setMode("builder");
      }
      await loadCampaigns();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to delete campaign");
    } finally {
      setDeletingCampaign(false);
    }
  }

  async function handleBulkSubmit() {
    if (!selectedCampaign) return;
    setBulkBusy("submit");
    try {
      const res = await api.campaigns.submitAll(selectedCampaign.id);
      if (res.submittedCount > 0) {
        addToast("success", `Submitted ${res.submittedCount} post(s) for approval`);
      } else {
        addToast("info", "No draft posts waiting to be submitted");
      }
      await loadCampaignDetail(selectedCampaign.id);
      loadCampaigns();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to submit campaign posts");
    } finally {
      setBulkBusy(null);
    }
  }

  async function handleBulkApprove() {
    if (!selectedCampaign) return;
    setBulkBusy("approve");
    try {
      const res = await api.campaigns.approveAll(selectedCampaign.id);
      if (res.approvedCount > 0) {
        addToast(
          "success",
          `Approved ${res.approvedCount} post(s) — scheduled posts are now queued for publishing`
        );
      } else {
        addToast("info", "No draft or pending posts waiting for approval");
      }
      await loadCampaignDetail(selectedCampaign.id);
      loadCampaigns();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to approve campaign posts");
    } finally {
      setBulkBusy(null);
    }
  }

  async function handleToggleAutoPublish() {
    if (!selectedCampaign) return;
    const next = !selectedCampaign.allowEditorAutoPublish;
    setBulkBusy("autopublish");
    try {
      const res = await api.campaigns.setAutoPublish(selectedCampaign.id, next);
      setSelectedCampaign((prev) => ({ ...prev, ...res.campaign }));
      setCampaigns((prev) => prev.map((c) => (c.id === res.campaign.id ? { ...c, ...res.campaign } : c)));
      addToast(
        "success",
        next
          ? "Editors can now publish approved posts from this campaign without a second sign-off"
          : "Editor auto-publish disabled for this campaign"
      );
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to update auto-publish setting");
    } finally {
      setBulkBusy(null);
    }
  }

  async function handlePublishApproved() {
    if (!selectedCampaign) return;
    setBulkBusy("publish");
    try {
      const res = await api.posts.publishApproved({ campaignId: selectedCampaign.id });
      if (res.queuedCount > 0) {
        addToast("success", `Queued ${res.queuedCount} approved post(s) for publishing`);
      } else {
        addToast("info", "No approved posts ready to queue");
      }
      await loadCampaignDetail(selectedCampaign.id);
      loadCampaigns();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to queue approved posts");
    } finally {
      setBulkBusy(null);
    }
  }

  function openEditModal(kind, post, index = null) {
    const channel = normalizeChannelId(post.channel);
    const title = kind === "preview" ? post.title || "" : post.content?.title || "";
    const body = kind === "preview" ? post.body || "" : post.content?.body || "";
    const hashtags = kind === "preview" ? post.hashtags || [] : post.content?.hashtags || [];
    const pillar = kind === "preview" ? post.pillar || "" : post.aiMetadata?.pillar || "";
    setEditingPost({
      kind,
      index,
      id: post.id || null,
      status: post.status || "draft",
      title,
      body,
      channel,
      pillar,
      scheduledAtInput: toDateTimeLocalValue(post.scheduledAt),
      hashtagsInput: hashtags.join(" "),
    });
  }

  function openAddPostModal(defaultDayKey = null, targetKind = "saved") {
    const dayKey = typeof defaultDayKey === "string" ? defaultDayKey : null;
    const isPreview = targetKind === "preview";
    const source = isPreview ? previewPlan : selectedCampaign;
    if (!source) return;
    // The campaign's first connected channel, else any connected one.
    const campaignChannels = (source.channels || []).map(normalizeChannelId);
    const defaultChannel =
      campaignChannels.find(channelUsable) || [...connectedPlatforms][0] || campaignChannels[0] || "facebook";
    const defaultSchedule = dayKey
      ? `${dayKey}T09:30`
      : source.startDate
      ? toDateTimeLocalValue(source.startDate)
      : toDateTimeLocalValue(new Date(Date.now() + 24 * 60 * 60 * 1000));
    setEditingPost({
      kind: isPreview ? "new-preview" : "new",
      index: null,
      id: null,
      status: "draft",
      title: "",
      body: "",
      channel: normalizeChannelId(defaultChannel),
      pillar: source.contentPillars?.[0] || "Campaign Update",
      category: source.planType === "monthly" ? source.categories?.[0] || "seasonal" : undefined,
      scheduledAtInput: defaultSchedule,
      hashtagsInput: "",
    });
  }

  async function handleSavePostEdit(e) {
    e?.preventDefault();
    if (!editingPost) return;
    if (!editingPost.body.trim()) {
      return addToast("error", "Post copy is required");
    }

    const scheduledIso = editingPost.scheduledAtInput
      ? new Date(editingPost.scheduledAtInput).toISOString()
      : null;
    const hashtags = parseHashtagsInput(editingPost.hashtagsInput);

    if (editingPost.kind === "preview" || editingPost.kind === "new-preview") {
      setPreviewPlan((prev) => {
        if (!prev) return prev;
        const nextPosts = [...prev.posts];
        if (editingPost.kind === "new-preview") {
          nextPosts.push({
            slotIndex: nextPosts.length,
            title: editingPost.title.trim() || `${editingPost.pillar || "Monthly"} Post`,
            body: editingPost.body.trim(),
            channel: editingPost.channel,
            pillar: editingPost.pillar.trim() || "Campaign Update",
            ...(editingPost.category ? { category: editingPost.category } : {}),
            scheduledAt: scheduledIso,
            hashtags,
            charCount: editingPost.body.trim().length,
            maxChars: CHANNEL_MAP[editingPost.channel]?.maxChars || 2200,
            guardrails: { passed: true, score: 100, issues: [] },
          });
        } else {
          const existing = nextPosts[editingPost.index] || {};
          nextPosts[editingPost.index] = {
            ...existing,
            title: editingPost.title.trim() || existing.title,
            body: editingPost.body.trim(),
            channel: editingPost.channel,
            pillar: editingPost.pillar.trim() || existing.pillar,
            scheduledAt: scheduledIso,
            hashtags,
            charCount: editingPost.body.trim().length,
            maxChars: CHANNEL_MAP[editingPost.channel]?.maxChars || 2200,
          };
        }
        nextPosts.sort((a, b) => {
          const at = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
          const bt = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
          return at - bt;
        });
        nextPosts.forEach((p, idx) => {
          p.slotIndex = idx;
        });
        const categoryBreakdown =
          prev.planType === "monthly"
            ? nextPosts.reduce(
                (acc, p) => {
                  if (p.category && acc[p.category] !== undefined) acc[p.category] += 1;
                  return acc;
                },
                { seasonal: 0, promotion: 0, offer: 0, testimonial: 0 }
              )
            : prev.categoryBreakdown;
        return { ...prev, posts: nextPosts, ...(categoryBreakdown ? { categoryBreakdown } : {}) };
      });
      setEditingPost(null);
      return;
    }

    setSavingPostEdit(true);
    try {
      if (editingPost.kind === "new") {
        await api.campaigns.addPosts(selectedCampaign.id, {
          posts: [
            {
              title: editingPost.title.trim() || `${editingPost.pillar || "Campaign"} Post`,
              body: editingPost.body.trim(),
              channel: editingPost.channel,
              scheduledAt: scheduledIso,
              hashtags,
              pillar: editingPost.pillar.trim() || undefined,
            },
          ],
        });
        addToast("success", "Added new post slot to campaign");
      } else {
        await api.posts.update(editingPost.id, {
          title: editingPost.title.trim() || "Untitled Post",
          body: editingPost.body.trim(),
          channel: editingPost.channel,
          scheduledAt: scheduledIso,
          hashtags,
        });
        addToast("success", "Updated campaign post");
      }
      setEditingPost(null);
      await loadCampaignDetail(selectedCampaign.id);
      loadCampaigns();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to save post changes");
    } finally {
      setSavingPostEdit(false);
    }
  }

  function handleRemovePreviewPost(idx) {
    setPreviewPlan((prev) => {
      if (!prev) return prev;
      return { ...prev, posts: prev.posts.filter((_, i) => i !== idx) };
    });
  }

  async function handleDeleteSavedPost(postId) {
    try {
      await api.posts.delete(postId);
      addToast("success", "Removed post from campaign");
      await loadCampaignDetail(selectedCampaign.id);
      loadCampaigns();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to delete post");
    }
  }

  const filteredCampaigns = useMemo(() => {
    if (statusFilter === "all") return campaigns;
    return campaigns.filter((c) => c.status === statusFilter);
  }, [campaigns, statusFilter]);

  if (!authReady) {
    return (
      <div className="flex items-center justify-center py-20 text-muted text-sm gap-2">
        <SpinnerIcon className="w-4 h-4 animate-spin" />
        <span>Loading campaigns…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <SignInPrompt
        title="Sign in to plan goal-based campaigns"
        description="Turn a single business goal into a multi-post, multi-channel campaign calendar tailored to your brand."
      />
    );
  }

  function renderCalendarAndTimeline({ posts, rangeStart, rangeEnd, kind }) {
    const calendarDays = buildCalendarDays(rangeStart, rangeEnd, posts);
    const { byDay, unscheduled } = groupPostsByDay(posts);
    const orderedDayKeys = Object.keys(byDay).sort();

    if (posts.length === 0) {
      return (
        <div className="p-8 rounded-lg border border-dashed border-line text-center text-xs text-muted space-y-2">
          <p>No posts scheduled in this campaign yet.</p>
          {kind === "saved" && canWrite && (
            <button
              type="button"
              onClick={openAddPostModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-indigo-600/20 border border-indigo-500/40 text-accent-fg font-semibold hover:bg-indigo-600/30 transition"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              <span>Add the first post</span>
            </button>
          )}
        </div>
      );
    }

    if (viewLayout === "calendar") {
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-7 gap-1.5 text-[11px] font-semibold text-subtle px-1">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="text-center">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
            {calendarDays.map((cell) => {
              const dayPosts = byDay[cell.key] || [];
              return (
                <div
                  key={cell.key}
                  className={`min-h-[118px] p-2 rounded-lg border flex flex-col gap-1.5 transition ${
                    cell.inCampaignRange
                      ? "bg-surface/90 border-line"
                      : "bg-canvas/50 border-line opacity-60"
                  } ${cell.isToday ? "ring-1 ring-indigo-500/50" : ""}`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={`font-semibold ${
                        cell.isToday
                          ? "text-accent-fg"
                          : cell.inCampaignRange
                          ? "text-fg"
                          : "text-subtle"
                      }`}
                    >
                      {cell.monthShort} {cell.dayNumber}
                    </span>
                    {dayPosts.length > 0 ? (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-accent-fg text-[10px] font-semibold">
                        {dayPosts.length}
                      </span>
                    ) : cell.inCampaignRange ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 text-[9px] font-medium">
                        Gap
                      </span>
                    ) : null}
                  </div>

                  <div className="space-y-1.5 flex-1 flex flex-col">
                    {dayPosts.length === 0 && cell.inCampaignRange && canWrite && (
                      <button
                        type="button"
                        onClick={() => openAddPostModal(cell.key, kind)}
                        className="mt-auto w-full py-1.5 rounded border border-dashed border-line text-[10px] text-subtle hover:text-accent-fg hover:border-indigo-500/50 transition"
                      >
                        + Add post
                      </button>
                    )}
                    {dayPosts.map((post, idx) => {
                      const chKey = normalizeChannelId(post.channel);
                      const chMeta = CHANNEL_MAP[chKey] || CHANNELS[0];
                      const Icon = chMeta.icon;
                      const postTitle = kind === "preview" ? post.title : post.content?.title;
                      const postStatus = kind === "preview" ? "draft" : post.status;
                      const guardrails = kind === "preview" ? post.guardrails : post.aiMetadata?.guardrails;
                      const previewIdx = kind === "preview" ? posts.indexOf(post) : idx;
                      const editable =
                        canWrite &&
                        (kind === "preview" || !["scheduled", "publishing", "published"].includes(postStatus));

                      return (
                        <button
                          key={post.id || `${cell.key}_${idx}`}
                          type="button"
                          onClick={() => editable && openEditModal(kind, post, previewIdx)}
                          className={`w-full text-left p-1.5 rounded border text-[11px] transition ${
                            editable
                              ? "bg-canvas border-line hover:border-indigo-500/50 cursor-pointer"
                              : "bg-canvas/70 border-line/70 cursor-default"
                          }`}
                          title={postTitle}
                        >
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <span className={`inline-flex items-center gap-1 font-semibold ${chMeta.badge.split(" ")[0]}`}>
                              <Icon className="w-3 h-3 shrink-0" />
                              <span>{chMeta.short}</span>
                            </span>
                            <span className="text-[10px] text-subtle">{formatTime(post.scheduledAt)}</span>
                          </div>
                          <div className="text-fg font-medium line-clamp-2 leading-snug">
                            {postTitle || "Untitled Post"}
                          </div>
                          <div className="flex items-center justify-between gap-1 mt-1">
                            <span
                              className={`px-1 py-px rounded border text-[9px] font-semibold ${
                                POST_STATUS_STYLES[postStatus] || POST_STATUS_STYLES.draft
                              }`}
                            >
                              {STATUS_LABELS[postStatus] || postStatus}
                            </span>
                            {guardrails && !guardrails.passed && (
                              <span className="text-[9px] text-rose-600 dark:text-rose-400 font-semibold" title="Guardrails flagged">
                                ⚠️
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {unscheduled.length > 0 && (
            <div className="p-3 rounded-lg bg-surface/60 border border-line space-y-2">
              <p className="text-xs font-semibold text-fg">
                Unscheduled Posts ({unscheduled.length})
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {unscheduled.map((post, idx) => {
                  const chMeta = CHANNEL_MAP[normalizeChannelId(post.channel)] || CHANNELS[0];
                  const Icon = chMeta.icon;
                  const title = kind === "preview" ? post.title : post.content?.title;
                  return (
                    <div
                      key={post.id || `unsched_${idx}`}
                      className="p-2.5 rounded bg-canvas border border-line flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${chMeta.badge.split(" ")[0]}`} />
                        <span className="text-fg truncate">{title || "Untitled Post"}</span>
                      </div>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => openEditModal(kind, post, posts.indexOf(post))}
                          className="text-[11px] text-accent-fg hover:text-accent-fg shrink-0"
                        >
                          Schedule
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      );
    }

    // Timeline / Day-by-Day List View
    return (
      <div className="space-y-4">
        {orderedDayKeys.map((dayKey) => {
          const dayPosts = byDay[dayKey];
          const dayLabel = format(new Date(`${dayKey}T12:00:00`), "EEEE, MMM d");
          return (
            <div key={dayKey} className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-accent-fg">{dayLabel}</span>
                <div className="flex-1 h-px bg-surface-2" />
                <span className="text-[11px] text-subtle">{dayPosts.length} post(s)</span>
              </div>
              <div className="space-y-2.5">
                {dayPosts.map((post, idx) => {
                  const chKey = normalizeChannelId(post.channel);
                  const chMeta = CHANNEL_MAP[chKey] || CHANNELS[0];
                  const Icon = chMeta.icon;
                  const title = kind === "preview" ? post.title : post.content?.title;
                  const body = kind === "preview" ? post.body : post.content?.body;
                  const hashtags = kind === "preview" ? post.hashtags || [] : post.content?.hashtags || [];
                  const pillar = kind === "preview" ? post.pillar : post.aiMetadata?.pillar;
                  const guardrails = kind === "preview" ? post.guardrails : post.aiMetadata?.guardrails;
                  const postStatus = kind === "preview" ? "draft" : post.status;
                  const previewIdx = kind === "preview" ? posts.indexOf(post) : idx;
                  const locked = kind === "saved" && ["scheduled", "publishing", "published"].includes(postStatus);
                  const canDeletePost =
                    kind === "preview"
                      ? canWrite
                      : canDelete || (canWrite && postStatus === "draft" && post.authorId === user.id);

                  return (
                    <div
                      key={post.id || `${dayKey}_${idx}`}
                      className="p-4 rounded-lg bg-canvas/90 border border-line hover:border-subtle transition space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold ${chMeta.badge}`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{chMeta.label}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                            <ClockIcon className="w-3 h-3 text-subtle" />
                            {formatTime(post.scheduledAt)}
                          </span>
                          {pillar && (
                            <span className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/30 text-[10px] font-semibold text-accent-fg">
                              {pillar}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                              POST_STATUS_STYLES[postStatus] || POST_STATUS_STYLES.draft
                            }`}
                          >
                            {STATUS_LABELS[postStatus] || postStatus}
                          </span>
                          {guardrails && (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                                guardrails.passed
                                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                  : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                              }`}
                            >
                              {guardrails.passed
                                ? `✓ Safe (${guardrails.score})`
                                : `⚠️ ${guardrails.violations?.length || 1} Flag(s)`}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {canWrite && !locked && (
                            <button
                              type="button"
                              onClick={() => openEditModal(kind, post, previewIdx)}
                              className="px-2.5 py-1 rounded bg-surface border border-line text-[11px] text-fg hover:border-indigo-500 transition"
                            >
                              Edit
                            </button>
                          )}
                          {kind === "saved" && (
                            <Link
                              href={`/dashboard/content?campaignId=${encodeURIComponent(
                                selectedCampaign.id
                              )}&draftId=${encodeURIComponent(post.id)}`}
                              className="px-2.5 py-1 rounded bg-indigo-600/15 border border-indigo-500/30 text-[11px] text-accent-fg hover:bg-indigo-600/25 transition"
                            >
                              Open in Studio →
                            </Link>
                          )}
                          {canDeletePost && (
                            <button
                              type="button"
                              onClick={() =>
                                kind === "preview"
                                  ? handleRemovePreviewPost(previewIdx)
                                  : handleDeleteSavedPost(post.id)
                              }
                              className="p-1 text-subtle hover:text-rose-600 dark:hover:text-rose-400 transition"
                              title="Remove post"
                            >
                              <TrashIcon className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <h4 className="text-xs font-bold text-fg">{title || "Untitled Post"}</h4>
                        <p className="text-xs text-fg whitespace-pre-wrap leading-relaxed mt-1">{body}</p>
                      </div>

                      {hashtags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {hashtags.map((tag, ti) => (
                            <span key={`${tag}_${ti}`} className="text-[11px] text-accent-fg">
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        {unscheduled.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-muted">Unscheduled</span>
              <div className="flex-1 h-px bg-surface-2" />
            </div>
            {unscheduled.map((post, idx) => (
              <div
                key={post.id || `unsched_tl_${idx}`}
                className="p-3 rounded-lg bg-canvas border border-line flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-fg truncate">
                    {kind === "preview" ? post.title : post.content?.title}
                  </div>
                  <div className="text-muted truncate">
                    {kind === "preview" ? post.body : post.content?.body}
                  </div>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => openEditModal(kind, post, posts.indexOf(post))}
                    className="px-2.5 py-1 rounded bg-surface border border-line text-[11px] text-fg hover:border-indigo-500 shrink-0"
                  >
                    Edit / Schedule
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    // Like Home and the Content Studio: on desktop the page fills the space
    // between the navbar and the footer, and each column scrolls on its own.
    <div className="flex flex-col gap-4 lg:h-[calc(100dvh-10.75rem-2px)] lg:min-h-[36rem]">
      <header className="shrink-0 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          {currentWorkspace?.name && <p className="text-xs font-medium text-subtle">{currentWorkspace.name}</p>}
          <h1 className="mt-0.5 text-2xl font-bold text-fg tracking-tight">Campaigns</h1>
          <p className="mt-1 text-sm text-muted">
            Turn one goal into a week or more of posts across your channels, then send them for approval together.
          </p>
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={() => {
              setMode("builder");
              setSelectedCampaignId(null);
            }}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg gradient-brand text-white text-sm font-semibold shadow-sm shadow-indigo-500/25 hover:opacity-95 transition shrink-0 self-start sm:self-auto"
          >
            <PlusIcon className="w-4 h-4" />
            <span>Plan a campaign</span>
          </button>
        )}
      </header>

      {/* Main Split Layout */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left column: the business's campaigns */}
        <div className="lg:col-span-4 flex flex-col gap-3 p-4 rounded-2xl bg-surface border border-line min-w-0 lg:min-h-0">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-fg">
              Your campaigns <span className="text-subtle font-medium">{campaigns.length}</span>
            </h2>
            <button
              type="button"
              onClick={() => loadCampaigns()}
              className="text-subtle hover:text-fg p-1"
              title="Refresh campaigns"
            >
              <RefreshIcon className={`w-3.5 h-3.5 ${loadingList ? "animate-spin" : ""}`} />
            </button>
          </div>

          <div className="flex flex-wrap gap-1">
            {["all", "planning", "active", "paused", "completed"].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2 py-1 rounded text-[11px] font-medium capitalize transition ${
                  statusFilter === st
                    ? "bg-indigo-600 text-white border border-indigo-600"
                    : "bg-canvas text-muted border border-line hover:text-fg"
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-0.5 lg:max-h-none lg:flex-1 lg:min-h-0">
            {loadingList && campaigns.length === 0 && (
              <p className="text-xs text-subtle py-6 text-center">Loading campaigns...</p>
            )}
            {!loadingList && filteredCampaigns.length === 0 && (
              <div className="p-4 rounded-md bg-canvas/70 border border-line text-xs text-muted space-y-1.5">
                <p className="font-semibold text-fg">No campaigns yet</p>
                <p className="text-[11px] text-subtle">
                  {canWrite
                    ? "Enter a goal on the right to generate your first week of multi-channel posts."
                    : "Campaigns created for this workspace will appear here."}
                </p>
              </div>
            )}
            {filteredCampaigns.map((camp) => {
              const isSelected = mode === "detail" && selectedCampaignId === camp.id;
              const progress = computeCampaignProgress(camp.postStats);
              return (
                <button
                  key={camp.id}
                  type="button"
                  onClick={() => {
                    setSelectedCampaignId(camp.id);
                    setMode("detail");
                    loadCampaignDetail(camp.id);
                    // On phones the campaign opens below the list: bring it into view.
                    if (window.innerWidth < 1024) {
                      setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                    }
                  }}
                  className={`w-full text-left p-3 rounded-lg border transition space-y-2 ${
                    isSelected
                      ? "bg-indigo-500/10 border-indigo-500/60"
                      : "bg-canvas/80 border-line hover:border-subtle"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-fg truncate">{camp.name}</div>
                      {camp.goal && (
                        <div className="text-[11px] text-muted line-clamp-1 mt-0.5">{camp.goal}</div>
                      )}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold capitalize shrink-0 ${
                        CAMPAIGN_STATUS_STYLES[camp.status] || CAMPAIGN_STATUS_STYLES.planning
                      }`}
                    >
                      {camp.status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-subtle">
                    <span>
                      {formatDateRange(camp.startDate, camp.endDate)}
                    </span>
                    <span className="font-semibold text-fg">{camp.postStats?.total || 0} posts</span>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-surface-2 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right column: the planner, or the campaign that's open */}
        <div ref={detailRef} className="scroll-mt-20 lg:col-span-8 space-y-4 min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
          {mode === "builder" && canWrite && (
            <>
              {/* Builder Mode Switcher: Monthly Content Plan (#16) vs Goal Campaign (F02) */}
              <div className="inline-flex rounded-xl bg-surface border border-line p-1">
                <button
                  type="button"
                  onClick={() => setBuilderType("monthly")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    builderType === "monthly"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  Monthly Content Plan
                </button>
                <button
                  type="button"
                  onClick={() => setBuilderType("goal")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    builderType === "goal"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  Goal Campaign
                </button>
              </div>

              {builderType === "monthly" ? (
                <MonthlyPlannerForm
                  channels={CHANNELS}
                  selectedChannels={selectedChannels}
                  toggleChannel={toggleChannel}
                  channelUsable={channelUsable}
                  connectedPlatforms={connectedPlatforms}
                  tone={tone}
                  setTone={setTone}
                  toneOptions={TONE_OPTIONS}
                  selectedModelProvider={selectedModelProvider}
                  setSelectedModelProvider={setSelectedModelProvider}
                  availableModels={availableModels}
                  nextProvider={nextProvider}
                  setNextProvider={setNextProvider}
                  businessProfile={businessProfile}
                  onOpenBusinessProfile={() => setBusinessProfileOpen(true)}
                  onPlanGenerated={(plan) => {
                    setPreviewPlan(plan);
                    if (plan?.name) setCampaignName(plan.name);
                  }}
                  addToast={addToast}
                />
              ) : (
              /* Goal-to-Campaign Form */
              <form
                onSubmit={handleGeneratePlan}
                className="p-4 rounded-2xl bg-surface border border-line space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-fg flex items-center gap-2">
                      <SparklesIcon className="w-4 h-4 text-accent-fg" />
                      <span>Plan a campaign from a goal</span>
                    </h2>
                    <p className="text-[11px] text-muted mt-0.5">
                      Describe what you want to achieve. SteadyPost builds a full multi-channel arc with dates, copy, and guardrails.
                    </p>
                  </div>

                  {businessProfile && (
                    <button
                      type="button"
                      onClick={() => setBusinessProfileOpen(true)}
                      className="text-[11px] px-2.5 py-1 rounded bg-canvas border border-line text-fg hover:border-indigo-500/50 transition self-start"
                    >
                      {businessProfile.offer
                        ? `Using your profile: ${businessProfile.businessType || "business"}`
                        : "Set up your business profile →"}
                    </button>
                  )}
                </div>

                {/* Goal Input & Presets */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-fg">
                    What is your campaign goal? <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <textarea
                    rows={3}
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder='e.g. "Promote our new weekend espresso tasting class and fill 15 spots by Sunday"'
                    className="w-full px-3.5 py-2.5 rounded-md bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                  />
                  {/* On phones, one row to swipe through rather than a tall stack. */}
                  <div className="no-scrollbar flex gap-1.5 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible">
                    {GOAL_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setGoal(preset)}
                        className="shrink-0 whitespace-nowrap sm:whitespace-normal px-2.5 py-1 rounded-full bg-canvas border border-line text-[11px] text-muted hover:text-accent-fg hover:border-indigo-500/40 transition"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Channels */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-fg">Channels</label>
                  <div className="flex flex-wrap gap-2">
                    {[...CHANNELS]
                      .sort((a, b) => Number(channelUsable(b.id)) - Number(channelUsable(a.id)))
                      .map((ch) => {
                      const Icon = ch.icon;
                      const active = selectedChannels.includes(ch.id);
                      const connected = connectedPlatforms.has(ch.id);
                      const usable = channelUsable(ch.id);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => toggleChannel(ch.id)}
                          disabled={!usable}
                          title={usable ? undefined : `${ch.label} isn't connected`}
                          className={`flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-medium transition disabled:opacity-40 disabled:cursor-not-allowed ${
                            active
                              ? ch.badge
                              : "bg-canvas border-line text-subtle hover:text-fg"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{ch.label}</span>
</button>
                      );
                    })}
                  </div>
                  {connectedPlatforms.size > 0 && connectedPlatforms.size < CHANNELS.length && (
                    <p className="text-[11px] text-subtle">Greyed-out channels aren&apos;t connected yet. Connect them under Social Accounts.</p>
                  )}
                  {connectedPlatforms.size === 0 && (
                    <p className="text-[11px] text-subtle">No channels connected yet: you can plan now and connect them before publishing.</p>
                  )}
                </div>

                {/* Schedule Window, Cadence & Tone */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">Starts</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">Ends</label>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">Posts a week</label>
                    <select
                      value={postsPerWeek}
                      onChange={(e) => setPostsPerWeek(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                    >
                      <option value={3}>3 posts / week (Light)</option>
                      <option value={5}>5 posts / week (Balanced)</option>
                      <option value={7}>7 posts / week (Daily)</option>
                      <option value={10}>10 posts / week (High)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">Tone</label>
                    <select
                      value={tone}
                      onChange={(e) => setTone(e.target.value)}
                      className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                    >
                      {TONE_OPTIONS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Quick duration pills + optional name/notes */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-subtle">Quick length:</span>
                    {[
                      { label: "1 week", days: 7 },
                      { label: "2 weeks", days: 14 },
                      { label: "1 month", days: 30 },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => applyDurationPreset(opt.days)}
                        className="px-2 py-1 rounded bg-canvas border border-line text-fg hover:border-indigo-500/50 transition"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Campaign name <span className="text-subtle">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={campaignName}
                      onChange={(e) => setCampaignName(e.target.value)}
                      placeholder="Auto-generated from goal if left blank"
                      className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Notes or offer details <span className="text-subtle">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Mention 15% off with code SPRING15"
                      className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <ModelSelector
                  compact
                  value={selectedModelProvider}
                  onChange={setSelectedModelProvider}
                  models={availableModels}
                  nextProvider={nextProvider}
                />

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-line/80">
                  <button
                    type="submit"
                    disabled={generating}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 disabled:opacity-60 transition"
                  >
                    {generating ? (
                      <>
                        <SpinnerIcon className="w-4 h-4 animate-spin" />
                        <span>Planning your campaign…</span>
                      </>
                    ) : (
                      <>
                        <SparklesIcon className="w-4 h-4" />
                        <span>{previewPlan ? "Plan again" : "Plan the campaign"}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
              )}

              {/* Preview Stage (Editable before committing drafts) */}
              {previewPlan && (
                <div className="p-5 rounded-2xl bg-surface border border-indigo-500/40 space-y-5">
                  <FailoverNoticeBanner
                    notice={previewPlan.fallbackUsed ? previewPlan.fallbackNotice : null}
                  />
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-line">
                    <div className="space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/40 text-[10px] font-semibold text-accent-fg">
                          Plan preview
                        </span>
                        <ProviderBadge
                          provider={previewPlan.provider}
                          label={previewPlan.label}
                          model={previewPlan.model}
                        />
                        <span className="text-[11px] text-subtle">
                          {previewPlan.posts.length} posts · {formatShortDate(previewPlan.startDate)} –{" "}
                          {formatShortDate(previewPlan.endDate)}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-fg">
                        {campaignName || previewPlan.name}
                      </h3>
                      <p className="text-xs text-fg leading-relaxed">{previewPlan.strategySummary}</p>
                      {previewPlan.contentPillars?.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {previewPlan.contentPillars.map((pillar) => (
                            <span
                              key={pillar}
                              className="px-2 py-0.5 rounded bg-canvas border border-line text-[11px] text-accent-fg"
                            >
                              {pillar}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewPlan(null)}
                        className="px-3 py-2 rounded-md bg-canvas border border-line text-xs text-muted hover:text-fg transition"
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        onClick={handleSavePreviewPlan}
                        disabled={savingPlan}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-60 transition"
                      >
                        {savingPlan ? (
                          <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckIcon className="w-3.5 h-3.5" />
                        )}
                        <span>{savingPlan ? "Saving…" : "Save campaign and drafts"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Layout Toggle */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted">
                      Click any post below to tweak copy, channel, or schedule before saving.
                    </span>
                    <div className="inline-flex rounded-md bg-canvas border border-line p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setViewLayout("calendar")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "calendar"
                            ? "bg-indigo-600/30 text-accent-fg"
                            : "text-muted hover:text-fg"
                        }`}
                      >
                        Calendar
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewLayout("timeline")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "timeline"
                            ? "bg-indigo-600/30 text-accent-fg"
                            : "text-muted hover:text-fg"
                        }`}
                      >
                        Timeline
                      </button>
                    </div>
                  </div>

                  {renderCalendarAndTimeline({
                    posts: previewPlan.posts,
                    rangeStart: previewPlan.startDate,
                    rangeEnd: previewPlan.endDate,
                    kind: "preview",
                  })}
                </div>
              )}
            </>
          )}

          {mode === "detail" && (
            <div className="p-5 rounded-2xl bg-surface border border-line space-y-5">
              {loadingDetail || !selectedCampaign ? (
                <div className="flex items-center justify-center py-16 text-muted text-xs gap-2">
                  <SpinnerIcon className="w-4 h-4 animate-spin" />
                  <span>Loading campaign...</span>
                </div>
              ) : (
                <>
                  {/* Campaign Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-line">
                    <div className="space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {canWrite ? (
                          <select
                            value={selectedCampaign.status}
                            onChange={(e) => handleUpdateCampaignStatus(e.target.value)}
                            className={`px-2 py-0.5 rounded border text-[11px] font-semibold focus:outline-none ${
                              CAMPAIGN_STATUS_STYLES[selectedCampaign.status] || CAMPAIGN_STATUS_STYLES.planning
                            }`}
                          >
                            <option value="planning" className="bg-surface text-fg">
                              Planning
                            </option>
                            <option value="active" className="bg-surface text-emerald-700 dark:text-emerald-300">
                              Active
                            </option>
                            <option value="paused" className="bg-surface text-amber-700 dark:text-amber-300">
                              Paused
                            </option>
                            <option value="completed" className="bg-surface text-accent-fg">
                              Completed
                            </option>
                          </select>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold capitalize ${
                              CAMPAIGN_STATUS_STYLES[selectedCampaign.status] || CAMPAIGN_STATUS_STYLES.planning
                            }`}
                          >
                            {selectedCampaign.status}
                          </span>
                        )}
                        <span className="text-[11px] text-muted">
                          {formatDateRange(selectedCampaign.startDate, selectedCampaign.endDate)}
                        </span>
                      </div>

                      <h2 className="text-lg font-bold text-fg">{selectedCampaign.name}</h2>
                      {selectedCampaign.goal && (
                        <p className="text-xs text-accent-fg">
                          <span className="text-subtle">Goal:</span> {selectedCampaign.goal}
                        </p>
                      )}
                      {selectedCampaign.strategySummary && (
                        <p className="text-xs text-fg leading-relaxed">
                          {selectedCampaign.strategySummary}
                        </p>
                      )}
                      {selectedCampaign.contentPillars?.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {selectedCampaign.contentPillars.map((pillar) => (
                            <span
                              key={pillar}
                              className="px-2 py-0.5 rounded bg-canvas border border-line text-[11px] text-accent-fg"
                            >
                              {pillar}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedCampaign)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium hover:bg-rose-500/20 transition self-start"
                      >
                        <TrashIcon className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>

                  {/* Campaign Progress & Bulk Workflow Bar */}
                  <div className="p-3.5 rounded-lg bg-canvas/80 border border-line flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-semibold text-fg">
                        {selectedCampaign.postStats?.total || 0} posts
                      </span>
                      <span className="text-subtle">·</span>
                      <span className="text-muted">
                        Drafts: <strong className="text-fg">{selectedCampaign.postStats?.draft || 0}</strong>
                      </span>
                      <span className="text-amber-700 dark:text-amber-400">
                        Awaiting approval: <strong>{selectedCampaign.postStats?.pending_approval || 0}</strong>
                      </span>
                      <span className="text-accent-fg">
                        Approved: <strong>{selectedCampaign.postStats?.approved || 0}</strong>
                      </span>
                      <span className="text-sky-700 dark:text-sky-300">
                        Scheduled: <strong>{selectedCampaign.postStats?.scheduled || 0}</strong>
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-400">
                        Published: <strong>{selectedCampaign.postStats?.published || 0}</strong>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={openAddPostModal}
                          className="flex items-center gap-1 px-3 py-1.5 rounded bg-surface border border-line text-xs text-fg hover:border-indigo-500 transition"
                        >
                          <PlusIcon className="w-3.5 h-3.5" />
                          <span>Add a post</span>
                        </button>
                      )}
                      {canSubmit &&
                        (selectedCampaign.postStats?.draft > 0 ||
                          selectedCampaign.postStats?.changes_requested > 0) && (
                          <button
                            type="button"
                            onClick={handleBulkSubmit}
                            disabled={Boolean(bulkBusy)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 text-xs font-semibold hover:bg-amber-500/25 disabled:opacity-50 transition"
                          >
                            {bulkBusy === "submit" ? (
                              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <SendIcon className="w-3.5 h-3.5" />
                            )}
                            <span>Submit drafts</span>
                          </button>
                        )}
                      {canReview &&
                        (selectedCampaign.postStats?.draft > 0 ||
                          selectedCampaign.postStats?.pending_approval > 0) && (
                          <button
                            type="button"
                            onClick={handleBulkApprove}
                            disabled={Boolean(bulkBusy)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50 transition"
                          >
                            {bulkBusy === "approve" ? (
                              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckIcon className="w-3.5 h-3.5" />
                            )}
                            <span>Approve and schedule all</span>
                          </button>
                        )}
                      {(canPublish ||
                        (canWrite &&
                          selectedCampaign.allowEditorAutoPublish &&
                          selectedCampaign.approvedAt)) &&
                        selectedCampaign.postStats?.approved > 0 && (
                        <button
                          type="button"
                          onClick={handlePublishApproved}
                          disabled={Boolean(bulkBusy)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 transition"
                        >
                          {bulkBusy === "publish" ? (
                            <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <SendIcon className="w-3.5 h-3.5" />
                          )}
                          <span>Queue Approved ({selectedCampaign.postStats.approved})</span>
                        </button>
                      )}
                      {canReview &&
                        (selectedCampaign.approvedAt || selectedCampaign.status === "active") && (
                          <button
                            type="button"
                            onClick={handleToggleAutoPublish}
                            disabled={Boolean(bulkBusy)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-semibold transition ${
                              selectedCampaign.allowEditorAutoPublish
                                ? "bg-indigo-500/15 border-indigo-500/50 text-accent-fg"
                                : "bg-surface border-line text-muted hover:text-fg"
                            }`}
                            title="Allow Editors to publish approved posts in this approved campaign without a second sign-off"
                          >
                            <span>
                              {selectedCampaign.allowEditorAutoPublish
                                ? "Editor auto-publish: On"
                                : "Allow editor auto-publish"}
                            </span>
                          </button>
                        )}
                    </div>
                  </div>

                  {/* View Toggle */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-fg">Schedule</span>
                    <div className="inline-flex rounded-md bg-canvas border border-line p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setViewLayout("calendar")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "calendar"
                            ? "bg-indigo-600/30 text-accent-fg"
                            : "text-muted hover:text-fg"
                        }`}
                      >
                        Calendar
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewLayout("timeline")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "timeline"
                            ? "bg-indigo-600/30 text-accent-fg"
                            : "text-muted hover:text-fg"
                        }`}
                      >
                        Timeline
                      </button>
                    </div>
                  </div>

                  {renderCalendarAndTimeline({
                    posts: selectedCampaign.posts || [],
                    rangeStart: selectedCampaign.startDate,
                    rangeEnd: selectedCampaign.endDate,
                    kind: "saved",
                  })}
                </>
              )}
            </div>
          )}

          {mode === "builder" && !canWrite && (
            <div className="p-8 rounded-2xl bg-surface border border-line text-center text-xs text-muted">
              Select a campaign on the left to view its schedule. Viewers have read-only access.
            </div>
          )}
        </div>
      </div>

      {/* Inline Post Quick-Editor Modal */}
      {editingPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSavePostEdit}
            className="w-full max-w-lg rounded-2xl bg-surface border border-line p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-fg">
                {editingPost.kind === "new" || editingPost.kind === "new-preview"
                  ? "Add a post to the campaign"
                  : "Edit post"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingPost(null)}
                className="text-muted hover:text-fg p-1"
              >
                <XIcon className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">Channel</label>
                <select
                  value={editingPost.channel}
                  onChange={(e) => setEditingPost({ ...editingPost, channel: e.target.value })}
                  className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                >
                  {CHANNELS.map((ch) => {
                    // A post already on an unconnected channel keeps showing it.
                    const usable = channelUsable(ch.id) || ch.id === editingPost.channel;
                    return (
                      <option key={ch.id} value={ch.id} disabled={!usable}>
                        {ch.label}
                        {usable ? "" : " (not connected)"}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">Publish on</label>
                <input
                  type="datetime-local"
                  value={editingPost.scheduledAtInput}
                  onChange={(e) => setEditingPost({ ...editingPost, scheduledAtInput: e.target.value })}
                  className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">Title</label>
              <input
                type="text"
                value={editingPost.title}
                onChange={(e) => setEditingPost({ ...editingPost, title: e.target.value })}
                placeholder="Short descriptive title"
                className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label className="font-semibold text-muted">Post copy</label>
                <span className="text-subtle">
                  {editingPost.body.length} / {CHANNEL_MAP[editingPost.channel]?.maxChars || 2200} chars
                </span>
              </div>
              <textarea
                rows={5}
                value={editingPost.body}
                onChange={(e) => setEditingPost({ ...editingPost, body: e.target.value })}
                className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Hashtags <span className="text-subtle">(space or comma separated)</span>
              </label>
              <input
                type="text"
                value={editingPost.hashtagsInput}
                onChange={(e) => setEditingPost({ ...editingPost, hashtagsInput: e.target.value })}
                placeholder="#LocalBusiness #NewService"
                className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
              <button
                type="button"
                onClick={() => setEditingPost(null)}
                className="px-3.5 py-2 rounded-md bg-canvas border border-line text-xs text-muted hover:text-fg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPostEdit}
                className="px-4 py-2 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 disabled:opacity-60"
              >
                {savingPostEdit ? "Saving…" : "Save post"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Campaign Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-5 space-y-4 shadow-2xl">
            <h3 className="text-sm font-bold text-fg">Delete campaign &ldquo;{deleteTarget.name}&rdquo;?</h3>
            <p className="text-xs text-muted leading-relaxed">
              By default, all posts in this campaign are kept and simply unlinked from the campaign.
              Scheduled and published posts are never deleted.
            </p>
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-canvas border border-line cursor-pointer text-xs text-fg">
              <input
                type="checkbox"
                checked={deleteDraftsToo}
                onChange={(e) => setDeleteDraftsToo(e.target.checked)}
                className="mt-0.5 rounded border-line bg-surface text-indigo-500"
              />
              <span>
                Also delete un-published <strong>draft</strong> posts belonging to this campaign
              </span>
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteDraftsToo(false);
                }}
                className="px-3.5 py-2 rounded-md bg-canvas border border-line text-xs text-muted hover:text-fg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteCampaign}
                disabled={deletingCampaign}
                className="px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-60"
              >
                {deletingCampaign ? "Deleting…" : "Delete campaign"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
