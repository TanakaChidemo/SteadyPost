"use client";

import React, { useEffect, useMemo, useState } from "react";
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
import {
  buildCalendarDays,
  groupPostsByDay,
  getDefaultDateRange,
  toDateTimeLocalValue,
  computeCampaignProgress,
} from "../lib/campaignCalendar";
import {
  CalendarIcon,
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
    badge: "text-pink-300 border-pink-500/40 bg-pink-500/10",
  },
  {
    id: "facebook",
    label: "Facebook",
    short: "FB",
    icon: FacebookIcon,
    maxChars: 5000,
    badge: "text-blue-300 border-blue-500/40 bg-blue-500/10",
  },
  {
    id: "twitter",
    label: "Twitter / X",
    short: "X",
    icon: TwitterIcon,
    maxChars: 280,
    badge: "text-sky-300 border-sky-500/40 bg-sky-500/10",
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    short: "LI",
    icon: LinkedInIcon,
    maxChars: 3000,
    badge: "text-blue-200 border-blue-400/40 bg-blue-400/10",
  },
  {
    id: "gbp",
    label: "Google Business",
    short: "GBP",
    icon: GoogleIcon,
    maxChars: 1500,
    badge: "text-amber-300 border-amber-500/40 bg-amber-500/10",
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
  planning: "bg-slate-800 text-slate-300 border-slate-700",
  active: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  paused: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  completed: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
};

// Reuses the exact post status palette from ContentStudio.jsx so statuses look identical everywhere (#01 / #18).
const POST_STATUS_STYLES = {
  draft: "bg-slate-800 text-slate-300 border-slate-700",
  pending_approval: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  approved: "bg-indigo-500/10 text-indigo-300 border-indigo-500/30",
  changes_requested: "bg-orange-500/10 text-orange-300 border-orange-500/30",
  rejected: "bg-rose-500/10 text-rose-300 border-rose-500/30",
  scheduled: "bg-sky-500/10 text-sky-300 border-sky-500/30",
  publishing: "bg-purple-500/10 text-purple-300 border-purple-500/30",
  published: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
  failed: "bg-rose-500/10 text-rose-300 border-rose-500/30",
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
  const [loadingList, setLoadingList] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedCampaignId, setSelectedCampaignId] = useState(null);
  const [selectedCampaign, setSelectedCampaign] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [businessProfile, setBusinessProfile] = useState(null);

  // Mode: "builder" (create/plan new campaign) vs "detail" (viewing saved campaign)
  const [mode, setMode] = useState("builder");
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
        channels: previewPlan.channels,
        tone: previewPlan.tone,
        postsPerWeek: previewPlan.postsPerWeek,
        strategySummary: previewPlan.strategySummary,
        contentPillars: previewPlan.contentPillars,
        aiMetadata: {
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

  function openAddPostModal() {
    if (!selectedCampaign) return;
    const defaultChannel = selectedCampaign.channels?.[0] || "instagram";
    const defaultSchedule = selectedCampaign.startDate
      ? toDateTimeLocalValue(selectedCampaign.startDate)
      : toDateTimeLocalValue(new Date(Date.now() + 24 * 60 * 60 * 1000));
    setEditingPost({
      kind: "new",
      index: null,
      id: null,
      status: "draft",
      title: "",
      body: "",
      channel: normalizeChannelId(defaultChannel),
      pillar: selectedCampaign.contentPillars?.[0] || "Campaign Update",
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

    if (editingPost.kind === "preview") {
      setPreviewPlan((prev) => {
        if (!prev) return prev;
        const nextPosts = [...prev.posts];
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
        nextPosts.sort((a, b) => {
          const at = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
          const bt = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
          return at - bt;
        });
        return { ...prev, posts: nextPosts };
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
      <div className="flex items-center justify-center py-20 text-slate-400 text-sm gap-2">
        <SpinnerIcon className="w-4 h-4 animate-spin" />
        <span>Loading Campaign Planner...</span>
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
        <div className="p-8 rounded-lg border border-dashed border-slate-800 text-center text-xs text-slate-400 space-y-2">
          <p>No posts scheduled in this campaign yet.</p>
          {kind === "saved" && canWrite && (
            <button
              type="button"
              onClick={openAddPostModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-indigo-600/20 border border-indigo-500/40 text-indigo-300 font-semibold hover:bg-indigo-600/30 transition"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              <span>Add First Post Slot</span>
            </button>
          )}
        </div>
      );
    }

    if (viewLayout === "calendar") {
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-7 gap-1.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wider px-1">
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
                      ? "bg-slate-900/90 border-slate-800"
                      : "bg-slate-950/50 border-slate-900 opacity-60"
                  } ${cell.isToday ? "ring-1 ring-indigo-500/50" : ""}`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={`font-semibold ${
                        cell.isToday
                          ? "text-indigo-400"
                          : cell.inCampaignRange
                          ? "text-slate-300"
                          : "text-slate-600"
                      }`}
                    >
                      {cell.monthShort} {cell.dayNumber}
                    </span>
                    {dayPosts.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[10px] font-semibold">
                        {dayPosts.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5 flex-1">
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
                              ? "bg-slate-950 border-slate-800 hover:border-indigo-500/50 cursor-pointer"
                              : "bg-slate-950/70 border-slate-800/70 cursor-default"
                          }`}
                          title={postTitle}
                        >
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <span className={`inline-flex items-center gap-1 font-semibold ${chMeta.badge.split(" ")[0]}`}>
                              <Icon className="w-3 h-3 shrink-0" />
                              <span>{chMeta.short}</span>
                            </span>
                            <span className="text-[10px] text-slate-500">{formatTime(post.scheduledAt)}</span>
                          </div>
                          <div className="text-slate-200 font-medium line-clamp-2 leading-snug">
                            {postTitle || "Untitled Post"}
                          </div>
                          <div className="flex items-center justify-between gap-1 mt-1">
                            <span
                              className={`px-1 py-0.2 rounded border text-[9px] font-semibold uppercase ${
                                POST_STATUS_STYLES[postStatus] || POST_STATUS_STYLES.draft
                              }`}
                            >
                              {postStatus.replace(/_/g, " ")}
                            </span>
                            {guardrails && !guardrails.passed && (
                              <span className="text-[9px] text-rose-400 font-semibold" title="Guardrails flagged">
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
            <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800 space-y-2">
              <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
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
                      className="p-2.5 rounded bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${chMeta.badge.split(" ")[0]}`} />
                        <span className="text-slate-200 truncate">{title || "Untitled Post"}</span>
                      </div>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => openEditModal(kind, post, posts.indexOf(post))}
                          className="text-[11px] text-indigo-400 hover:text-indigo-300 shrink-0"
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
                <span className="text-xs font-bold text-indigo-300">{dayLabel}</span>
                <div className="flex-1 h-px bg-slate-800" />
                <span className="text-[11px] text-slate-500">{dayPosts.length} post(s)</span>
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
                      className="p-4 rounded-lg bg-slate-950/90 border border-slate-800 hover:border-slate-700 transition space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold ${chMeta.badge}`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{chMeta.label}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <ClockIcon className="w-3 h-3 text-slate-500" />
                            {formatTime(post.scheduledAt)}
                          </span>
                          {pillar && (
                            <span className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/30 text-[10px] font-semibold text-indigo-300">
                              {pillar}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${
                              POST_STATUS_STYLES[postStatus] || POST_STATUS_STYLES.draft
                            }`}
                          >
                            {postStatus.replace(/_/g, " ")}
                          </span>
                          {guardrails && (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                                guardrails.passed
                                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                                  : "bg-rose-500/10 text-rose-300 border-rose-500/30"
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
                              className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-indigo-500 transition"
                            >
                              Edit
                            </button>
                          )}
                          {kind === "saved" && (
                            <Link
                              href={`/dashboard/content?campaignId=${encodeURIComponent(
                                selectedCampaign.id
                              )}&draftId=${encodeURIComponent(post.id)}`}
                              className="px-2.5 py-1 rounded bg-indigo-600/15 border border-indigo-500/30 text-[11px] text-indigo-300 hover:bg-indigo-600/25 transition"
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
                              className="p-1 text-slate-500 hover:text-rose-400 transition"
                              title="Remove post"
                            >
                              <TrashIcon className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <h4 className="text-xs font-bold text-white">{title || "Untitled Post"}</h4>
                        <p className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed mt-1">{body}</p>
                      </div>

                      {hashtags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {hashtags.map((tag, ti) => (
                            <span key={`${tag}_${ti}`} className="text-[11px] text-indigo-400">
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
              <span className="text-xs font-bold text-slate-400">Unscheduled</span>
              <div className="flex-1 h-px bg-slate-800" />
            </div>
            {unscheduled.map((post, idx) => (
              <div
                key={post.id || `unsched_tl_${idx}`}
                className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">
                    {kind === "preview" ? post.title : post.content?.title}
                  </div>
                  <div className="text-slate-400 truncate">
                    {kind === "preview" ? post.body : post.content?.body}
                  </div>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => openEditModal(kind, post, posts.indexOf(post))}
                    className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-indigo-500 shrink-0"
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
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <CalendarIcon className="w-6 h-6 text-indigo-400" />
            <span>Goal-Based Campaign Planner</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Turn one stated goal into a coordinated multi-post, multi-channel campaign calendar in minutes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setMode("builder");
                setSelectedCampaignId(null);
              }}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition ${
                mode === "builder"
                  ? "gradient-brand text-white"
                  : "bg-slate-900 border border-slate-700 text-slate-200 hover:border-indigo-500"
              }`}
            >
              <PlusIcon className="w-4 h-4" />
              <span>Plan New Campaign</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Split Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Sidebar: Saved Campaigns */}
        <div className="xl:col-span-4 space-y-3 p-4 rounded-lg bg-slate-900/80 border border-slate-800">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Campaigns ({campaigns.length})
            </h2>
            <button
              type="button"
              onClick={() => loadCampaigns()}
              className="text-slate-500 hover:text-slate-200 p-1"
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
                    ? "bg-indigo-600/25 text-indigo-300 border border-indigo-500/40"
                    : "bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200"
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-0.5">
            {loadingList && campaigns.length === 0 && (
              <p className="text-xs text-slate-500 py-6 text-center">Loading campaigns...</p>
            )}
            {!loadingList && filteredCampaigns.length === 0 && (
              <div className="p-4 rounded-md bg-slate-950/70 border border-slate-800 text-xs text-slate-400 space-y-1.5">
                <p className="font-semibold text-slate-300">No campaigns yet</p>
                <p className="text-[11px] text-slate-500">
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
                  }}
                  className={`w-full text-left p-3 rounded-lg border transition space-y-2 ${
                    isSelected
                      ? "bg-indigo-950/40 border-indigo-500/60"
                      : "bg-slate-950/80 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{camp.name}</div>
                      {camp.goal && (
                        <div className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">{camp.goal}</div>
                      )}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase shrink-0 ${
                        CAMPAIGN_STATUS_STYLES[camp.status] || CAMPAIGN_STATUS_STYLES.planning
                      }`}
                    >
                      {camp.status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>
                      {formatShortDate(camp.startDate)} – {formatShortDate(camp.endDate)}
                    </span>
                    <span className="font-semibold text-slate-300">{camp.postStats?.total || 0} posts</span>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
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

        {/* Right Panel: Builder OR Selected Campaign Detail */}
        <div className="xl:col-span-8 space-y-6">
          {mode === "builder" && canWrite && (
            <>
              {/* Goal-to-Campaign Form */}
              <form
                onSubmit={handleGeneratePlan}
                className="p-5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                      <SparklesIcon className="w-4 h-4 text-indigo-400" />
                      <span>Plan a Campaign from Your Goal</span>
                    </h2>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Describe what you want to achieve. SteadyPost builds a full multi-channel arc with dates, copy, and guardrails.
                    </p>
                  </div>

                  {businessProfile && (
                    <button
                      type="button"
                      onClick={() => setBusinessProfileOpen(true)}
                      className="text-[11px] px-2.5 py-1 rounded bg-slate-950 border border-slate-800 text-slate-300 hover:border-indigo-500/50 transition self-start"
                    >
                      {businessProfile.offer
                        ? `Using Profile: ${businessProfile.businessType || "Business"}`
                        : "Set Business Profile →"}
                    </button>
                  )}
                </div>

                {/* Goal Input & Presets */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-300">
                    What is your campaign goal? <span className="text-rose-400">*</span>
                  </label>
                  <textarea
                    rows={3}
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder='e.g. "Promote our new weekend espresso tasting class and fill 15 spots by Sunday"'
                    className="w-full px-3.5 py-2.5 rounded-md bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {GOAL_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setGoal(preset)}
                        className="px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-[11px] text-slate-400 hover:text-indigo-300 hover:border-indigo-500/40 transition"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Channels */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-300">Target Channels</label>
                  <div className="flex flex-wrap gap-2">
                    {CHANNELS.map((ch) => {
                      const Icon = ch.icon;
                      const active = selectedChannels.includes(ch.id);
                      const connected = connectedPlatforms.has(ch.id);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => toggleChannel(ch.id)}
                          className={`flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-medium transition ${
                            active
                              ? ch.badge
                              : "bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{ch.label}</span>
                          {connected && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                              title="Connected account"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Schedule Window, Cadence & Tone */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-400">Start Date</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-400">End Date</label>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-400">Posts / Week</label>
                    <select
                      value={postsPerWeek}
                      onChange={(e) => setPostsPerWeek(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                    >
                      <option value={3}>3 posts / week (Light)</option>
                      <option value={5}>5 posts / week (Balanced)</option>
                      <option value={7}>7 posts / week (Daily)</option>
                      <option value={10}>10 posts / week (High)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-400">Tone</label>
                    <select
                      value={tone}
                      onChange={(e) => setTone(e.target.value)}
                      className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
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
                    <span className="text-slate-500">Quick length:</span>
                    {[
                      { label: "1 Week", days: 7 },
                      { label: "2 Weeks", days: 14 },
                      { label: "1 Month", days: 30 },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => applyDurationPreset(opt.days)}
                        className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-300 hover:border-indigo-500/50 transition"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-400">
                      Campaign Name <span className="text-slate-600">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={campaignName}
                      onChange={(e) => setCampaignName(e.target.value)}
                      placeholder="Auto-generated from goal if left blank"
                      className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-400">
                      Extra Notes / Offer Details <span className="text-slate-600">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Mention 15% off with code SPRING15"
                      className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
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

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
                  <button
                    type="submit"
                    disabled={generating}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 disabled:opacity-60 transition"
                  >
                    {generating ? (
                      <>
                        <SpinnerIcon className="w-4 h-4 animate-spin" />
                        <span>Building Campaign Plan...</span>
                      </>
                    ) : (
                      <>
                        <SparklesIcon className="w-4 h-4" />
                        <span>{previewPlan ? "Regenerate Plan" : "Generate Campaign Plan"}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* Preview Stage (Editable before committing drafts) */}
              {previewPlan && (
                <div className="p-5 rounded-lg bg-slate-900/90 border border-indigo-500/40 space-y-5">
                  <FailoverNoticeBanner
                    notice={previewPlan.fallbackUsed ? previewPlan.fallbackNotice : null}
                  />
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-800">
                    <div className="space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/40 text-[10px] font-bold uppercase text-indigo-300">
                          Draft Plan Preview
                        </span>
                        <ProviderBadge
                          provider={previewPlan.provider}
                          label={previewPlan.label}
                          model={previewPlan.model}
                        />
                        <span className="text-[11px] text-slate-500">
                          {previewPlan.posts.length} posts · {formatShortDate(previewPlan.startDate)} –{" "}
                          {formatShortDate(previewPlan.endDate)}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-white">
                        {campaignName || previewPlan.name}
                      </h3>
                      <p className="text-xs text-slate-300 leading-relaxed">{previewPlan.strategySummary}</p>
                      {previewPlan.contentPillars?.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {previewPlan.contentPillars.map((pillar) => (
                            <span
                              key={pillar}
                              className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-indigo-300"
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
                        className="px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-slate-400 hover:text-white transition"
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
                        <span>{savingPlan ? "Saving..." : "Save Campaign & Drafts"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Layout Toggle */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400">
                      Click any post below to tweak copy, channel, or schedule before saving.
                    </span>
                    <div className="inline-flex rounded-md bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setViewLayout("calendar")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "calendar"
                            ? "bg-indigo-600/30 text-indigo-200"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Calendar
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewLayout("timeline")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "timeline"
                            ? "bg-indigo-600/30 text-indigo-200"
                            : "text-slate-400 hover:text-white"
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
            <div className="p-5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-5">
              {loadingDetail || !selectedCampaign ? (
                <div className="flex items-center justify-center py-16 text-slate-400 text-xs gap-2">
                  <SpinnerIcon className="w-4 h-4 animate-spin" />
                  <span>Loading campaign...</span>
                </div>
              ) : (
                <>
                  {/* Campaign Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-800">
                    <div className="space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {canWrite ? (
                          <select
                            value={selectedCampaign.status}
                            onChange={(e) => handleUpdateCampaignStatus(e.target.value)}
                            className={`px-2 py-0.5 rounded border text-[11px] font-bold uppercase focus:outline-none ${
                              CAMPAIGN_STATUS_STYLES[selectedCampaign.status] || CAMPAIGN_STATUS_STYLES.planning
                            }`}
                          >
                            <option value="planning" className="bg-slate-900 text-slate-200">
                              Planning
                            </option>
                            <option value="active" className="bg-slate-900 text-emerald-300">
                              Active
                            </option>
                            <option value="paused" className="bg-slate-900 text-amber-300">
                              Paused
                            </option>
                            <option value="completed" className="bg-slate-900 text-indigo-300">
                              Completed
                            </option>
                          </select>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                              CAMPAIGN_STATUS_STYLES[selectedCampaign.status] || CAMPAIGN_STATUS_STYLES.planning
                            }`}
                          >
                            {selectedCampaign.status}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400">
                          {formatShortDate(selectedCampaign.startDate)} – {formatShortDate(selectedCampaign.endDate)}
                        </span>
                      </div>

                      <h2 className="text-lg font-bold text-white">{selectedCampaign.name}</h2>
                      {selectedCampaign.goal && (
                        <p className="text-xs text-indigo-300">
                          <span className="text-slate-500">Goal:</span> {selectedCampaign.goal}
                        </p>
                      )}
                      {selectedCampaign.strategySummary && (
                        <p className="text-xs text-slate-300 leading-relaxed">
                          {selectedCampaign.strategySummary}
                        </p>
                      )}
                      {selectedCampaign.contentPillars?.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {selectedCampaign.contentPillars.map((pillar) => (
                            <span
                              key={pillar}
                              className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-indigo-300"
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
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs font-medium hover:bg-rose-950/70 transition self-start"
                      >
                        <TrashIcon className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>

                  {/* Campaign Progress & Bulk Workflow Bar */}
                  <div className="p-3.5 rounded-lg bg-slate-950/80 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-semibold text-white">
                        {selectedCampaign.postStats?.total || 0} Total
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400">
                        Draft: <strong className="text-slate-200">{selectedCampaign.postStats?.draft || 0}</strong>
                      </span>
                      <span className="text-amber-400">
                        Pending: <strong>{selectedCampaign.postStats?.pending_approval || 0}</strong>
                      </span>
                      <span className="text-indigo-300">
                        Approved: <strong>{selectedCampaign.postStats?.approved || 0}</strong>
                      </span>
                      <span className="text-sky-300">
                        Scheduled: <strong>{selectedCampaign.postStats?.scheduled || 0}</strong>
                      </span>
                      <span className="text-emerald-400">
                        Published: <strong>{selectedCampaign.postStats?.published || 0}</strong>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={openAddPostModal}
                          className="flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:border-indigo-500 transition"
                        >
                          <PlusIcon className="w-3.5 h-3.5" />
                          <span>Add Post</span>
                        </button>
                      )}
                      {canSubmit &&
                        (selectedCampaign.postStats?.draft > 0 ||
                          selectedCampaign.postStats?.changes_requested > 0) && (
                          <button
                            type="button"
                            onClick={handleBulkSubmit}
                            disabled={Boolean(bulkBusy)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-semibold hover:bg-amber-500/25 disabled:opacity-50 transition"
                          >
                            {bulkBusy === "submit" ? (
                              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <SendIcon className="w-3.5 h-3.5" />
                            )}
                            <span>Submit Drafts</span>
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
                            <span>Approve & Schedule All</span>
                          </button>
                        )}
                      {canPublish && selectedCampaign.postStats?.approved > 0 && (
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
                    </div>
                  </div>

                  {/* View Toggle */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300">Campaign Schedule</span>
                    <div className="inline-flex rounded-md bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setViewLayout("calendar")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "calendar"
                            ? "bg-indigo-600/30 text-indigo-200"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Calendar
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewLayout("timeline")}
                        className={`px-3 py-1 rounded font-semibold transition ${
                          viewLayout === "timeline"
                            ? "bg-indigo-600/30 text-indigo-200"
                            : "text-slate-400 hover:text-white"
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
            <div className="p-8 rounded-lg bg-slate-900/80 border border-slate-800 text-center text-xs text-slate-400">
              Select a campaign on the left to view its schedule. Viewers have read-only access.
            </div>
          )}
        </div>
      </div>

      {/* Inline Post Quick-Editor Modal */}
      {editingPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSavePostEdit}
            className="w-full max-w-lg rounded-xl bg-slate-900 border border-slate-700 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {editingPost.kind === "new" ? "Add Campaign Post Slot" : "Edit Campaign Post"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingPost(null)}
                className="text-slate-400 hover:text-white p-1"
              >
                <XIcon className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-400">Channel</label>
                <select
                  value={editingPost.channel}
                  onChange={(e) => setEditingPost({ ...editingPost, channel: e.target.value })}
                  className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                >
                  {CHANNELS.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-400">Scheduled Date & Time</label>
                <input
                  type="datetime-local"
                  value={editingPost.scheduledAtInput}
                  onChange={(e) => setEditingPost({ ...editingPost, scheduledAtInput: e.target.value })}
                  className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">Post Title</label>
              <input
                type="text"
                value={editingPost.title}
                onChange={(e) => setEditingPost({ ...editingPost, title: e.target.value })}
                placeholder="Short descriptive title"
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label className="font-semibold text-slate-400">Post Copy</label>
                <span className="text-slate-500">
                  {editingPost.body.length} / {CHANNEL_MAP[editingPost.channel]?.maxChars || 2200} chars
                </span>
              </div>
              <textarea
                rows={5}
                value={editingPost.body}
                onChange={(e) => setEditingPost({ ...editingPost, body: e.target.value })}
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">
                Hashtags <span className="text-slate-600">(space or comma separated)</span>
              </label>
              <input
                type="text"
                value={editingPost.hashtagsInput}
                onChange={(e) => setEditingPost({ ...editingPost, hashtagsInput: e.target.value })}
                placeholder="#LocalBusiness #NewService"
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setEditingPost(null)}
                className="px-3.5 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPostEdit}
                className="px-4 py-2 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 disabled:opacity-60"
              >
                {savingPostEdit ? "Saving..." : "Save Post"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Campaign Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl bg-slate-900 border border-slate-700 p-5 space-y-4 shadow-2xl">
            <h3 className="text-sm font-bold text-white">Delete campaign &ldquo;{deleteTarget.name}&rdquo;?</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              By default, all posts in this campaign are kept and simply unlinked from the campaign.
              Scheduled and published posts are never deleted.
            </p>
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer text-xs text-slate-300">
              <input
                type="checkbox"
                checked={deleteDraftsToo}
                onChange={(e) => setDeleteDraftsToo(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 bg-slate-900 text-indigo-500"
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
                className="px-3.5 py-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteCampaign}
                disabled={deletingCampaign}
                className="px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-60"
              >
                {deletingCampaign ? "Deleting..." : "Delete Campaign"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
