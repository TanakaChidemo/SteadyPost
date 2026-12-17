"use client";

import React, { useState, useEffect } from "react";
import { useAppStore } from "../lib/store";
import { api } from "../lib/apiClient";
import {
  SparklesIcon,
  InstagramIcon,
  FacebookIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
  CheckIcon,
  RefreshIcon,
  SpinnerIcon,
} from "./Icons";
import { GuardrailsAuditCard } from "./GuardrailsAuditCard";
import { aiStartPlatforms, connectedPlatformKeys } from "../lib/platforms";
import {
  DEFAULT_MODEL_LIST,
  FailoverNoticeBanner,
  ModelSelector,
  ProviderBadge,
  getProviderTheme,
} from "./ModelSelector";

// Supported omnichannel targets matching backend publishing adapters (#10 & #13)
const AVAILABLE_CHANNELS = [
  {
    id: "instagram",
    label: "Instagram",
    icon: InstagramIcon,
    maxChars: 2200,
    color: "text-pink-600 dark:text-pink-400 border-pink-500/40 bg-pink-500/10",
  },
  {
    id: "facebook",
    label: "Facebook",
    icon: FacebookIcon,
    maxChars: 5000,
    color: "text-accent-fg border-indigo-500/40 bg-indigo-500/10",
  },
  {
    id: "twitter",
    label: "Twitter / X",
    icon: TwitterIcon,
    maxChars: 280,
    color: "text-sky-700 dark:text-sky-400 border-sky-500/40 bg-sky-500/10",
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    icon: LinkedInIcon,
    maxChars: 3000,
    color: "text-blue-600 dark:text-blue-400 border-blue-500/40 bg-blue-500/10",
  },
  {
    id: "gbp",
    label: "Google Business",
    icon: GoogleIcon,
    maxChars: 1500,
    color: "text-amber-700 dark:text-amber-400 border-amber-500/40 bg-amber-500/10",
  },
];

const MULTI_MODEL_PLATFORMS = [
  { id: "instagram", label: "Instagram", icon: InstagramIcon },
  { id: "facebook", label: "Facebook", icon: FacebookIcon },
  { id: "twitter", label: "Twitter / X", icon: TwitterIcon },
  { id: "linkedin", label: "LinkedIn", icon: LinkedInIcon },
  { id: "gbp", label: "GBP", icon: GoogleIcon },
];

// Single unified tone list matching the Business Profile
const UNIFIED_TONES = [
  { id: "professional", label: "Professional" },
  { id: "inspiring", label: "Inspiring" },
  { id: "tech-forward", label: "Tech-Forward" },
  { id: "casual", label: "Casual" },
  { id: "authoritative", label: "Authoritative" },
  { id: "bold", label: "Bold" },
  { id: "playful", label: "Playful" },
];

/**
 * `connectedPlatforms` are the business's social accounts (or platform names);
 * only those platforms can be picked. `selectedPlatforms` are the ones the post
 * in the editor is going to, which the helper starts with.
 */
export function AIModal({ onInsert, initialContent, onDraftCreated, connectedPlatforms = [], selectedPlatforms = [] }) {
  const { isAiModalOpen, setAiModalOpen, addToast } = useAppStore();
  const connected = connectedPlatformKeys(connectedPlatforms);
  // With nothing connected yet, any network can still be written for.
  const isConnected = (id) => connected.length === 0 || connected.includes(id);
  // Connected networks first, in their usual order.
  const byConnected = (list) => [...list].sort((a, b) => Number(isConnected(b.id)) - Number(isConnected(a.id)));
  const [activeTab, setActiveTab] = useState("write"); // write | multi_model | repurpose | hashtags

  // --- Shared LLM Model Selection State (round-robin default + manual override) ---
  const [selectedModelProvider, setSelectedModelProvider] = useState("auto");
  const [availableModels, setAvailableModels] = useState(DEFAULT_MODEL_LIST);
  const [nextProvider, setNextProvider] = useState("groq");

  // --- Tab 1: Write Posts State ---
  const [writeIdea, setWriteIdea] = useState("");
  const [writeChannels, setWriteChannels] = useState(["instagram", "facebook"]);
  const [writeTone, setWriteTone] = useState("professional");
  const [writeVariants, setWriteVariants] = useState([]);
  const [activeWriteChannel, setActiveWriteChannel] = useState("instagram");
  const [writeLoading, setWriteLoading] = useState(false);
  const [writeFallbackNotice, setWriteFallbackNotice] = useState(null);
  const [savingVariantChannel, setSavingVariantChannel] = useState(null);
  const [savedVariants, setSavedVariants] = useState({});
  const [suggestingTagsChannel, setSuggestingTagsChannel] = useState(null);
  const [writeGuardrails, setWriteGuardrails] = useState({});
  const [repurposeGuardrails, setRepurposeGuardrails] = useState({});
  const [auditingChannel, setAuditingChannel] = useState(null);

  // --- Tab 2: Multi-Model AI State ---
  const [modelTopic, setModelTopic] = useState("");
  const [modelPlatform, setModelPlatform] = useState("instagram");
  const [modelTone, setModelTone] = useState("professional");
  const [candidates, setCandidates] = useState([]);
  const [sessionContextKey, setSessionContextKey] = useState("");
  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelLoadingLabel, setModelLoadingLabel] = useState("");
  const [modelFallbackNotice, setModelFallbackNotice] = useState(null);
  const [modelGuardrails, setModelGuardrails] = useState(null);
  const [savingCandidate, setSavingCandidate] = useState(false);
  const [savedCandidate, setSavedCandidate] = useState(false);

  async function auditVariant(variant, isRepurpose = false) {
    if (!variant?.content?.body) return;
    setAuditingChannel(variant.channel);
    try {
      const audit = await api.guardrails.checkDraft({
        content: variant.content.body,
        channel: variant.channel,
      });
      if (isRepurpose) {
        setRepurposeGuardrails((prev) => ({ ...prev, [variant.channel]: audit }));
      } else {
        setWriteGuardrails((prev) => ({ ...prev, [variant.channel]: audit }));
      }
    } catch (err) {
      addToast("error", err.message || "Guardrails audit failed");
    } finally {
      setAuditingChannel(null);
    }
  }

  // --- Tab 3: Reuse a Past Post State ---
  const [topPosts, setTopPosts] = useState([]);
  const [loadingTopPosts, setLoadingTopPosts] = useState(false);
  const [selectedTopPost, setSelectedTopPost] = useState(null);
  const [repurposeChannels, setRepurposeChannels] = useState(["instagram", "facebook"]);
  const [repurposeTone, setRepurposeTone] = useState("inspiring");
  const [repurposeVariants, setRepurposeVariants] = useState([]);
  const [activeRepurposeChannel, setActiveRepurposeChannel] = useState("instagram");
  const [repurposingLoading, setRepurposingLoading] = useState(false);
  const [repurposeFallbackNotice, setRepurposeFallbackNotice] = useState(null);
  const [savingRepurposeVariantChannel, setSavingRepurposeVariantChannel] = useState(null);
  const [savedRepurposeVariants, setSavedRepurposeVariants] = useState({});

  // --- Tab 4: Hashtags State ---
  const [tagContent, setTagContent] = useState("");
  const [generatedTags, setGeneratedTags] = useState([]);
  const [tagMeta, setTagMeta] = useState(null);
  const [tagFallbackNotice, setTagFallbackNotice] = useState(null);
  const [tagLoading, setTagLoading] = useState(false);

  // Shared copy state
  const [copiedKey, setCopiedKey] = useState(null);

  // Each time it opens, start with the networks the post is going to.
  useEffect(() => {
    if (!isAiModalOpen) return;
    const start = aiStartPlatforms(connectedPlatforms, selectedPlatforms);
    setWriteChannels(start);
    setActiveWriteChannel(start[0]);
    setRepurposeChannels(start);
    setActiveRepurposeChannel(start[0]);
    setModelPlatform(start[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAiModalOpen]);

  // Initialize from initial editor content
  useEffect(() => {
    if (isAiModalOpen && initialContent) {
      setWriteIdea(initialContent);
      setModelTopic(initialContent);
      setTagContent(initialContent);
    }
  }, [isAiModalOpen, initialContent]);

  // Load Business Profile tone default and available AI models
  useEffect(() => {
    if (isAiModalOpen) {
      api.businessProfile
        .get()
        .then((profile) => {
          if (profile?.tone?.length) {
            const firstTone = String(profile.tone[0]).toLowerCase();
            const match = UNIFIED_TONES.find((t) => t.id === firstTone);
            if (match) {
              setWriteTone(match.id);
              setModelTone(match.id);
              setRepurposeTone(match.id);
            }
          }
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
    }
  }, [isAiModalOpen]);

  function syncModelStatusFromResponse(res) {
    if (res?.nextProvider) {
      setNextProvider(res.nextProvider);
    }
    if (res?.fallbackUsed && res?.fallbackNotice) {
      addToast("info", res.fallbackNotice);
    }
  }

  // Fetch top published posts when opening the repurpose tab
  useEffect(() => {
    if (isAiModalOpen && activeTab === "repurpose") {
      loadTopPosts();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAiModalOpen, activeTab]);

  async function loadTopPosts() {
    setLoadingTopPosts(true);
    try {
      const res = await api.posts.getTopPerforming({ limit: 6 });
      setTopPosts(res.items || []);
      if (res.items?.length > 0 && !selectedTopPost) {
        setSelectedTopPost(res.items[0]);
      }
    } catch (err) {
      addToast("error", err.message || "Failed to load past posts");
    } finally {
      setLoadingTopPosts(false);
    }
  }

  // --- Channel Toggles ---
  function toggleWriteChannel(id) {
    if (writeChannels.includes(id)) {
      if (writeChannels.length === 1) return addToast("info", "Select at least one network");
      const next = writeChannels.filter((c) => c !== id);
      setWriteChannels(next);
      if (activeWriteChannel === id) setActiveWriteChannel(next[0]);
    } else {
      const next = [...writeChannels, id];
      setWriteChannels(next);
      setActiveWriteChannel(id);
    }
  }

  function toggleRepurposeChannel(id) {
    if (repurposeChannels.includes(id)) {
      if (repurposeChannels.length === 1) return addToast("info", "Select at least one network");
      const next = repurposeChannels.filter((c) => c !== id);
      setRepurposeChannels(next);
      if (activeRepurposeChannel === id) setActiveRepurposeChannel(next[0]);
    } else {
      const next = [...repurposeChannels, id];
      setRepurposeChannels(next);
      setActiveRepurposeChannel(id);
    }
  }

  async function auditVariantsInParallel(variants) {
    const entries = await Promise.all(
      variants.map(async (v) => {
        try {
          const audit = await api.guardrails.checkDraft({
            content: v.content?.body || "",
            channel: v.channel,
            hashtags: v.content?.hashtags || [],
            mediaUrls: v.content?.mediaUrls || [],
          });
          return [v.channel, audit];
        } catch {
          return null;
        }
      })
    );
    return Object.fromEntries(entries.filter(Boolean));
  }

  // --- Generation Handlers ---
  async function handleGeneratePosts() {
    if (!writeIdea.trim()) {
      return addToast("error", "Please enter an idea or message to write about");
    }
    setWriteLoading(true);
    setSavedVariants({});
    setWriteFallbackNotice(null);
    try {
      const res = await api.posts.generateVariants({
        idea: writeIdea,
        channels: writeChannels,
        tone: writeTone,
        modelProvider: selectedModelProvider,
      });
      syncModelStatusFromResponse(res);
      setWriteFallbackNotice(res.fallbackUsed ? res.fallbackNotice : null);
      const variants = res.variants || [];
      setWriteVariants(variants);
      if (variants.length > 0) {
        setActiveWriteChannel(variants[0].channel);
        const audits = await auditVariantsInParallel(variants);
        setWriteGuardrails(audits);
      }
      const engineLabel = res.label || getProviderTheme(res.provider).name;
      addToast(
        "success",
        `Created posts for ${variants.length} ${
          variants.length === 1 ? "network" : "networks"
        } with ${engineLabel}!`
      );
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to generate posts");
    } finally {
      setWriteLoading(false);
    }
  }

  async function handleRepurposePost() {
    if (!selectedTopPost) {
      return addToast("error", "Please select a past post to reuse");
    }
    setRepurposingLoading(true);
    setSavedRepurposeVariants({});
    setRepurposeFallbackNotice(null);
    try {
      const res = await api.posts.repurposePost(selectedTopPost.id, {
        targetChannels: repurposeChannels,
        tone: repurposeTone,
        modelProvider: selectedModelProvider,
      });
      syncModelStatusFromResponse(res);
      setRepurposeFallbackNotice(res.fallbackUsed ? res.fallbackNotice : null);
      const variants = res.variants || [];
      setRepurposeVariants(variants);
      if (variants.length > 0) {
        setActiveRepurposeChannel(variants[0].channel);
        const audits = await auditVariantsInParallel(variants);
        setRepurposeGuardrails(audits);
      }
      const engineLabel = res.label || getProviderTheme(res.provider).name;
      addToast(
        "success",
        `Reused post for ${variants.length} ${
          variants.length === 1 ? "network" : "networks"
        } with ${engineLabel}!`
      );
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to reuse post");
    } finally {
      setRepurposingLoading(false);
    }
  }

  async function handleGenerateHashtags() {
    if (!tagContent.trim()) {
      return addToast("error", "Please enter draft text or keywords to analyze");
    }
    setTagLoading(true);
    setTagFallbackNotice(null);
    try {
      const res = await api.ai.suggestHashtags({
        content: tagContent,
        platform: "instagram",
        maxTags: 10,
        modelProvider: selectedModelProvider,
      });
      syncModelStatusFromResponse(res);
      setTagFallbackNotice(res.fallbackUsed ? res.fallbackNotice : null);
      setTagMeta({ provider: res.provider, label: res.label, model: res.model });
      setGeneratedTags(res.hashtags || []);
      addToast("success", "Hashtags suggested!");
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Hashtags generation failed");
    } finally {
      setTagLoading(false);
    }
  }

  // --- Inline Hashtag Suggestion for Generated Variants ---
  async function handleSuggestHashtagsForVariant(variant, isRepurpose = false) {
    try {
      setSuggestingTagsChannel(variant.channel);
      const res = await api.ai.suggestHashtags({
        content: variant.content?.body || "",
        platform: variant.channel,
        maxTags: 5,
        modelProvider: selectedModelProvider,
      });
      syncModelStatusFromResponse(res);
      if (res.hashtags && res.hashtags.length > 0) {
        const tagsStr = res.hashtags.join(" ");
        const currentBody = variant.content?.body || "";
        const updatedBody = currentBody.includes(res.hashtags[0])
          ? currentBody
          : currentBody
          ? `${currentBody}\n\n${tagsStr}`
          : tagsStr;

        if (isRepurpose) {
          setRepurposeVariants((prev) =>
            prev.map((v) =>
              v.channel === variant.channel
                ? {
                    ...v,
                    content: { ...v.content, body: updatedBody },
                    charCount: updatedBody.length,
                  }
                : v
            )
          );
        } else {
          setWriteVariants((prev) =>
            prev.map((v) =>
              v.channel === variant.channel
                ? {
                    ...v,
                    content: { ...v.content, body: updatedBody },
                    charCount: updatedBody.length,
                  }
                : v
            )
          );
        }
        addToast("success", `Added ${res.hashtags.length} hashtags!`);
      } else {
        addToast("info", "No hashtags found");
      }
    } catch (err) {
      addToast("error", err.message || "Could not generate hashtags");
    } finally {
      setSuggestingTagsChannel(null);
    }
  }

  // --- Save Individual Draft ---
  async function handleSaveVariantDraft(variant) {
    setSavingVariantChannel(variant.channel);
    try {
      await api.posts.batchCreate([
        {
          channel: variant.channel,
          title: variant.content?.title || `Post for ${variant.channel}`,
          body: variant.content?.body || "",
          hashtags: variant.content?.hashtags || [],
          aiMetadata: {
            provider: variant.provider,
            model: variant.model,
            tone: writeTone,
            idea: writeIdea,
            source: "ai_write",
          },
        },
      ]);
      setSavedVariants((prev) => ({ ...prev, [variant.channel]: true }));
      onDraftCreated?.();
      addToast("success", `Saved ${variant.channel} post as draft!`);
    } catch (err) {
      addToast("error", err.message || "Failed to save draft");
    } finally {
      setSavingVariantChannel(null);
    }
  }

  async function handleSaveRepurposeVariantDraft(variant) {
    setSavingRepurposeVariantChannel(variant.channel);
    try {
      await api.posts.batchCreate([
        {
          channel: variant.channel,
          title: variant.content?.title || `Repurposed for ${variant.channel}`,
          body: variant.content?.body || "",
          hashtags: variant.content?.hashtags || [],
          aiMetadata: {
            provider: variant.provider,
            model: variant.model,
            tone: repurposeTone,
            sourcePostId: selectedTopPost?.id,
            repurposed: true,
          },
        },
      ]);
      setSavedRepurposeVariants((prev) => ({ ...prev, [variant.channel]: true }));
      onDraftCreated?.();
      addToast("success", `Saved ${variant.channel} post as draft!`);
    } catch (err) {
      addToast("error", err.message || "Failed to save draft");
    } finally {
      setSavingRepurposeVariantChannel(null);
    }
  }

  // --- Multi-Model AI Handlers (Single-Model Round-Robin + Session Comparison Strip) ---
  function getNextComparisonProvider() {
    const tried = new Set(candidates.map((c) => c.provider));
    const configured = availableModels.filter((m) => m.configured !== false);
    const pool = configured.length > 0 ? configured : availableModels;
    const untried = pool.find((m) => !tried.has(m.id));
    return untried ? untried.id : "auto";
  }

  async function handleGenerateMultiModel(overrideProvider = null) {
    if (!modelTopic.trim()) {
      return addToast("error", "Please enter a topic or copy to generate");
    }
    const targetModelProvider =
      typeof overrideProvider === "string" && overrideProvider
        ? overrideProvider
        : selectedModelProvider;
    const expectedProviderId =
      targetModelProvider === "auto" ? nextProvider : targetModelProvider;
    const expectedTheme = getProviderTheme(expectedProviderId);

    setModelLoading(true);
    setModelLoadingLabel(expectedTheme.name);
    setSavedCandidate(false);
    setModelFallbackNotice(null);

    try {
      const res = await api.ai.generateCaption({
        topic: modelTopic,
        platform: modelPlatform,
        tone: modelTone,
        modelProvider: targetModelProvider,
      });

      syncModelStatusFromResponse(res);
      setModelFallbackNotice(res.fallbackUsed ? res.fallbackNotice : null);

      const primary =
        Array.isArray(res.candidates) && res.candidates.length > 0
          ? res.candidates[0]
          : {
              provider: res.provider || expectedProviderId || "default",
              label: res.label || getProviderTheme(res.provider).name,
              model: res.model || "standard",
              caption: res.caption,
              status: "success",
              error: null,
              guardrails: res.guardrails || null,
            };

      let auditedEntry = {
        ...primary,
        label: primary.label || res.label || getProviderTheme(primary.provider).name,
        guardrails: primary.guardrails || res.guardrails || null,
        fallbackUsed: Boolean(res.fallbackUsed),
        fallbackNotice: res.fallbackNotice || null,
        selectionMode:
          res.selectionMode || (targetModelProvider === "auto" ? "round_robin" : "manual"),
        generatedAt: Date.now(),
      };

      if (auditedEntry.status === "success" && auditedEntry.caption && !auditedEntry.guardrails) {
        try {
          const audit = await api.guardrails.checkDraft({
            content: auditedEntry.caption,
            channel: modelPlatform,
          });
          auditedEntry = { ...auditedEntry, guardrails: audit };
        } catch {
          // leave guardrails null if check fails
        }
      }

      const contextKey = `${modelPlatform}::${modelTopic.trim()}`;
      const isSameContext = sessionContextKey === contextKey;
      const baseList = isSameContext ? candidates : [];
      const existingIdx = baseList.findIndex((c) => c.provider === auditedEntry.provider);
      let nextList;
      let chosenIdx;
      if (existingIdx >= 0) {
        nextList = baseList.map((c, idx) => (idx === existingIdx ? auditedEntry : c));
        chosenIdx = existingIdx;
      } else {
        nextList = [...baseList, auditedEntry];
        chosenIdx = nextList.length - 1;
      }

      setSessionContextKey(contextKey);
      setCandidates(nextList);
      setSelectedCandidateIndex(chosenIdx);
      setModelGuardrails(auditedEntry.guardrails || null);

      addToast("success", `Generated caption with ${auditedEntry.label}!`);
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to generate caption");
    } finally {
      setModelLoading(false);
      setModelLoadingLabel("");
    }
  }

  async function handleSaveCandidateDraft(candidate) {
    if (!candidate?.caption) return;
    setSavingCandidate(true);
    try {
      await api.posts.create({
        channel: modelPlatform,
        title: `${modelPlatform.charAt(0).toUpperCase() + modelPlatform.slice(1)} Post: ${modelTopic.slice(0, 30)}`,
        body: candidate.caption,
        status: "draft",
        aiMetadata: {
          provider: candidate.provider,
          model: candidate.model,
          tone: modelTone,
          topic: modelTopic,
          guardrails: candidate.guardrails || modelGuardrails,
        },
      });
      setSavedCandidate(true);
      onDraftCreated?.();
      addToast("success", `Saved ${modelPlatform} post as draft!`);
    } catch (err) {
      addToast("error", err.message || "Failed to save draft");
    } finally {
      setSavingCandidate(false);
    }
  }

  async function handleAuditCandidate(candidate) {
    if (!candidate?.caption) return;
    try {
      const audit = await api.guardrails.checkDraft({
        content: candidate.caption,
        channel: modelPlatform,
      });
      setCandidates((prev) =>
        prev.map((c) =>
          c.provider === candidate.provider && c.caption === candidate.caption
            ? { ...c, guardrails: audit }
            : c
        )
      );
      setModelGuardrails(audit);
      addToast(
        "info",
        `Guardrails audit: ${audit.score}/100 (${audit.passed ? "Passed" : "issues flagged"})`
      );
    } catch (err) {
      addToast("error", err.message || "Guardrails audit failed");
    }
  }

  // --- Shared Actions ---
  function copyText(text, key) {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
    addToast("info", "Copied to clipboard!");
  }

  function applyToEditor(text) {
    if (onInsert) onInsert(text);
    setAiModalOpen(false);
    addToast("success", "Inserted into Content Studio!");
  }

  if (!isAiModalOpen) return null;

  const currentWriteVariant = writeVariants.find((v) => v.channel === activeWriteChannel);
  const currentRepurposeVariant = repurposeVariants.find(
    (v) => v.channel === activeRepurposeChannel
  );
  const selectedCandidate =
    candidates.length > 0 && candidates[selectedCandidateIndex]?.status === "success"
      ? candidates[selectedCandidateIndex]
      : candidates.find((c) => c.status === "success") || null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="relative w-full max-w-4xl p-4 sm:p-6 rounded-2xl bg-surface border border-line max-h-[92vh] overflow-y-auto shadow-2xl">
        <button
          onClick={() => setAiModalOpen(false)}
          className="absolute top-4 right-4 text-muted hover:text-fg text-lg p-1"
          aria-label="Close"
        >
          ✕
        </button>

        {/* Modal Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl gradient-brand flex items-center justify-center shadow-md">
            <SparklesIcon className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-fg tracking-tight">Enhance with AI</h2>
            <p className="text-xs text-muted">
              Turn an idea into platform-ready posts or reuse your past content.
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-lg bg-canvas border border-line mb-4">
          <button
            onClick={() => setActiveTab("write")}
            className={`py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              activeTab === "write"
                ? "bg-indigo-600 text-white shadow"
                : "text-muted hover:text-fg hover:bg-surface-2"
            }`}
          >
            <SparklesIcon className="w-3.5 h-3.5" />
            <span>Write posts</span>
          </button>

          <button
            onClick={() => setActiveTab("multi_model")}
            className={`py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              activeTab === "multi_model"
                ? "bg-indigo-600 text-white shadow"
                : "text-muted hover:text-fg hover:bg-surface-2"
            }`}
          >
            <span>⚡ Compare models</span>
          </button>

          <button
            onClick={() => setActiveTab("repurpose")}
            className={`py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              activeTab === "repurpose"
                ? "bg-indigo-600 text-white shadow"
                : "text-muted hover:text-fg hover:bg-surface-2"
            }`}
          >
            <RefreshIcon className="w-3.5 h-3.5" />
            <span>Reuse past post</span>
          </button>

          <button
            onClick={() => setActiveTab("hashtags")}
            className={`py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              activeTab === "hashtags"
                ? "bg-indigo-600 text-white shadow"
                : "text-muted hover:text-fg hover:bg-surface-2"
            }`}
          >
            <span># Hashtags</span>
          </button>
        </div>

        {/* Shared LLM Model Selection (Round-Robin default + Manual Override across all tabs) */}
        <ModelSelector
          compact
          value={selectedModelProvider}
          onChange={setSelectedModelProvider}
          models={availableModels}
          nextProvider={nextProvider}
          className="mb-5"
        />

        {/* ========================================================= */}
        {/* TAB 1: WRITE POSTS                                        */}
        {/* ========================================================= */}
        {activeTab === "write" && (
          <div className="space-y-5">
            {/* Input Box */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-fg">
                  What would you like to post about?
                </label>
                <span className="text-[11px] text-subtle">
                  1 idea becomes {writeChannels.length} platform-native{" "}
                  {writeChannels.length === 1 ? "post" : "posts"}
                </span>
              </div>
              <textarea
                rows={3}
                value={writeIdea}
                onChange={(e) => setWriteIdea(e.target.value)}
                placeholder="e.g. Fresh sourdough baked every morning with locally sourced organic grains, warm out of the oven every Friday at 7 AM at our downtown bakery..."
                className="w-full px-3.5 py-2.5 rounded-md bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500 leading-relaxed font-sans"
              />
            </div>

            {/* Target Networks & Tone */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-7 space-y-1.5">
                <label className="block text-xs font-medium text-muted">
                  Networks
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {byConnected(AVAILABLE_CHANNELS).map((ch) => {
                    const isSelected = writeChannels.includes(ch.id);
                    const available = isConnected(ch.id);
                    const Icon = ch.icon;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => toggleWriteChannel(ch.id)}
                        disabled={!available}
                        title={available ? undefined : `${ch.label} isn't connected`}
                        className={`flex items-center gap-2 p-2.5 rounded-md border text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed ${
                          isSelected
                            ? ch.color
                            : "border-line bg-canvas text-muted hover:border-subtle hover:text-fg"
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{ch.label}</span>
                        {isSelected && <CheckIcon className="w-3.5 h-3.5 ml-auto" />}
                                              </button>
                    );
                  })}
                </div>
                {connected.length > 0 && connected.length < AVAILABLE_CHANNELS.length && (
                  <p className="text-[11px] text-subtle">Greyed-out networks aren&apos;t connected yet. Connect them under Social Accounts.</p>
                )}
              </div>

              <div className="sm:col-span-5 space-y-1.5">
                <label className="block text-xs font-medium text-muted">
                  Tone
                </label>
                <select
                  value={writeTone}
                  onChange={(e) => setWriteTone(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-md bg-canvas border border-line text-xs font-medium text-fg focus:outline-none focus:border-indigo-500"
                >
                  {UNIFIED_TONES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-subtle leading-tight">
                  Defaults to your business profile tone.
                </p>
              </div>
            </div>

            {/* Generate Action Button */}
            <button
              onClick={handleGeneratePosts}
              disabled={writeLoading}
              className="w-full py-3 rounded-md gradient-brand text-white text-xs font-bold hover:opacity-95 transition flex items-center justify-center gap-2 shadow-lg disabled:opacity-60"
            >
              {writeLoading ? (
                <>
                  <SpinnerIcon className="w-4 h-4 animate-spin" />
                  <span>Writing posts…</span>
                </>
              ) : (
                <>
                  <SparklesIcon className="w-4 h-4" />
                  <span>
                    Write {writeChannels.length === 1 ? "1 post" : `${writeChannels.length} posts`}
                  </span>
                </>
              )}
            </button>

            {/* Generated Channel Variants View */}
            {writeVariants.length > 0 && (
              <div className="mt-6 space-y-4 pt-4 border-t border-line">
                <FailoverNoticeBanner notice={writeFallbackNotice} />

                {/* Channel Switcher */}
                <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-md bg-canvas border border-line">
                  {writeVariants.map((v) => {
                    const spec = AVAILABLE_CHANNELS.find((c) => c.id === v.channel);
                    const Icon = spec?.icon || SparklesIcon;
                    const isActive = activeWriteChannel === v.channel;
                    return (
                      <button
                        key={v.channel}
                        onClick={() => setActiveWriteChannel(v.channel)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition ${
                          isActive
                            ? "bg-indigo-600 text-white shadow-sm"
                            : "text-muted hover:text-fg hover:bg-surface-2"
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span className="capitalize">{v.channel}</span>
                        {savedVariants[v.channel] && (
                          <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-normal">✓</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Active Channel Variant Card */}
                {currentWriteVariant && (
                  <div className="p-4 rounded-lg bg-canvas border border-line space-y-3.5 shadow-inner">
                    <div className="flex items-center justify-between border-b border-line/80 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-fg capitalize flex items-center gap-1.5">
                          {currentWriteVariant.channel} Post
                        </span>
                        <ProviderBadge
                          provider={currentWriteVariant.provider}
                          model={currentWriteVariant.model}
                        />
                      </div>

                      {/* Character Count shown only when close to limit */}
                      {currentWriteVariant.charCount > currentWriteVariant.maxChars * 0.85 && (
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-mono font-medium ${
                              currentWriteVariant.charCount > currentWriteVariant.maxChars
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-amber-700 dark:text-amber-400"
                            }`}
                          >
                            {currentWriteVariant.charCount} / {currentWriteVariant.maxChars} chars
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Formatted Copy Preview */}
                    <div className="p-3.5 rounded bg-surface/60 border border-line text-xs text-fg whitespace-pre-wrap leading-relaxed font-sans">
                      {currentWriteVariant.content.body}
                    </div>

                    {/* Brand Guardrails & Voice Audit (F09) */}
                    <GuardrailsAuditCard
                      report={writeGuardrails[currentWriteVariant.channel]}
                      onReaudit={() => auditVariant(currentWriteVariant, false)}
                      loading={auditingChannel === currentWriteVariant.channel}
                    />

                    {/* Actions: Hashtags, Copy, Use in editor, Save as Draft */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-line/60">
                      <button
                        onClick={() => handleSuggestHashtagsForVariant(currentWriteVariant, false)}
                        disabled={suggestingTagsChannel === currentWriteVariant.channel}
                        className="text-xs text-accent-fg hover:text-accent-fg font-semibold flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-50"
                      >
                        {suggestingTagsChannel === currentWriteVariant.channel ? (
                          <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <span>#</span>
                        )}
                        <span>Suggest hashtags</span>
                      </button>

                      <div className="flex items-center gap-2 self-end sm:self-auto">
                        <button
                          onClick={() =>
                            copyText(
                              currentWriteVariant.content.body,
                              `write_${currentWriteVariant.channel}`
                            )
                          }
                          className="px-3 py-1.5 rounded bg-surface-2 hover:bg-line text-xs font-semibold text-fg transition"
                        >
                          {copiedKey === `write_${currentWriteVariant.channel}`
                            ? "Copied!"
                            : "Copy"}
                        </button>

                        <button
                          onClick={() => applyToEditor(currentWriteVariant.content.body)}
                          className="px-3.5 py-1.5 rounded bg-surface-2 hover:bg-line border border-line text-fg text-xs font-semibold transition"
                        >
                          Use in editor
                        </button>

                        <button
                          onClick={() => handleSaveVariantDraft(currentWriteVariant)}
                          disabled={
                            savingVariantChannel === currentWriteVariant.channel ||
                            savedVariants[currentWriteVariant.channel]
                          }
                          className="px-3.5 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition shadow disabled:opacity-60 flex items-center gap-1.5"
                        >
                          {savingVariantChannel === currentWriteVariant.channel ? (
                            <>
                              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                              <span>Saving…</span>
                            </>
                          ) : savedVariants[currentWriteVariant.channel] ? (
                            <>
                              <CheckIcon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                              <span>Saved</span>
                            </>
                          ) : (
                            <span>Save as draft</span>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ========================================================= */}
        {/* TAB 2: MULTI-MODEL AI (SINGLE-MODEL ROUND-ROBIN + STRIP)  */}
        {/* ========================================================= */}
        {activeTab === "multi_model" && (
          <div className="space-y-5">
            {/* Input Box */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-fg">
                  What would you like to post about?
                </label>
                <span className="text-[11px] text-subtle">
                  Writes with one model at a time — rotate or compare on demand
                </span>
              </div>
              <textarea
                rows={3}
                value={modelTopic}
                onChange={(e) => setModelTopic(e.target.value)}
                placeholder="e.g. Announcing our spring seasonal menu with artisan pastries and locally roasted coffee..."
                className="w-full px-3.5 py-2.5 rounded-md bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500 leading-relaxed font-sans"
              />
            </div>

            {/* Target Platform & Tone */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7 space-y-1.5">
                <label className="block text-xs font-medium text-muted">
                  Platform
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {byConnected(MULTI_MODEL_PLATFORMS).map((p) => {
                    const Icon = p.icon;
                    const isSelected = modelPlatform === p.id;
                    const available = isConnected(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setModelPlatform(p.id)}
                        disabled={!available}
                        title={available ? undefined : `${p.label} isn't connected`}
                        className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md border text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed ${
                          isSelected
                            ? "border-indigo-500 bg-indigo-500/10 text-accent-fg"
                            : "border-line bg-canvas text-muted hover:text-fg"
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{p.label}</span>
                      </button>
                    );
                  })}
                </div>
                {connected.length > 0 && connected.length < AVAILABLE_CHANNELS.length && (
                  <p className="text-[11px] text-subtle">Greyed-out networks aren&apos;t connected yet. Connect them under Social Accounts.</p>
                )}
              </div>

              <div className="sm:col-span-5 space-y-1.5">
                <label className="block text-xs font-medium text-muted">
                  Tone
                </label>
                <select
                  value={modelTone}
                  onChange={(e) => setModelTone(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-md bg-canvas border border-line text-xs font-medium text-fg focus:outline-none focus:border-indigo-500"
                >
                  {UNIFIED_TONES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-subtle leading-tight">
                  Defaults to your business profile tone.
                </p>
              </div>
            </div>

            {/* Generate Action Button */}
            <button
              onClick={() => handleGenerateMultiModel()}
              disabled={modelLoading}
              className="w-full py-3 rounded-md gradient-brand text-white text-xs font-bold hover:opacity-95 transition flex items-center justify-center gap-2 shadow-lg disabled:opacity-60"
            >
              {modelLoading ? (
                <>
                  <SpinnerIcon className="w-4 h-4 animate-spin" />
                  <span>Generating with {modelLoadingLabel || "AI"}…</span>
                </>
              ) : (
                <>
                  <SparklesIcon className="w-4 h-4" />
                  <span>
                    {selectedModelProvider === "auto"
                      ? `Write Caption (Next: ${getProviderTheme(nextProvider).name})`
                      : `Write Caption with ${getProviderTheme(selectedModelProvider).name}`}
                  </span>
                </>
              )}
            </button>

            <FailoverNoticeBanner notice={modelFallbackNotice} />

            {/* Session Comparison Strip & Selected Output */}
            {candidates.length > 0 && (
              <div className="space-y-4 pt-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-fg">
                      Generated versions ({candidates.length})
                    </h3>
                    <p className="text-[11px] text-muted">
                      Click any version below to compare, or try another model on demand.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleGenerateMultiModel(getNextComparisonProvider())}
                      disabled={modelLoading}
                      className="px-2.5 py-1.5 rounded-md bg-surface-2 hover:bg-line border border-line text-xs font-semibold text-accent-fg transition flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshIcon className={`w-3.5 h-3.5 ${modelLoading ? "animate-spin" : ""}`} />
                      <span>
                        Try Next Model (
                        {getProviderTheme(
                          getNextComparisonProvider() === "auto"
                            ? nextProvider
                            : getNextComparisonProvider()
                        ).name}
                        )
                      </span>
                    </button>
                    {candidates.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCandidates([]);
                          setSelectedCandidateIndex(0);
                          setModelFallbackNotice(null);
                          setSessionContextKey("");
                        }}
                        className="px-2 py-1.5 rounded text-[11px] text-muted hover:text-fg transition"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {/* Compact Session Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {candidates.map((cand, idx) => {
                    const isSelected = selectedCandidateIndex === idx;
                    const isSuccess = cand.status === "success" && cand.caption;
                    const providerTheme = getProviderTheme(cand.provider, cand.label);
                    const charCount = cand.caption ? cand.caption.length : 0;
                    const wordCount = cand.caption
                      ? cand.caption.split(/\s+/).filter(Boolean).length
                      : 0;

                    return (
                      <div
                        key={`${cand.provider}-${idx}`}
                        onClick={() => isSuccess && setSelectedCandidateIndex(idx)}
                        className={`p-3 rounded-lg border transition cursor-pointer flex flex-col justify-between ${
                          isSelected
                            ? "bg-canvas border-indigo-500 ring-1 ring-indigo-500/40"
                            : "bg-canvas/60 border-line hover:border-subtle"
                        } ${!isSuccess ? "opacity-60 cursor-not-allowed" : ""}`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold border flex items-center gap-1 ${providerTheme.badge}`}
                            >
                              <span>{providerTheme.icon}</span>
                              <span>{cand.label || providerTheme.name}</span>
                            </span>
                            {isSelected && (
                              <span className="text-[10px] text-accent-fg font-semibold bg-indigo-500/10 px-2 py-0.5 rounded border border-indigo-500/30">
                                Active
                              </span>
                            )}
                          </div>

                          {isSuccess ? (
                            <p className="text-xs text-fg line-clamp-3 leading-relaxed font-sans">
                              {cand.caption}
                            </p>
                          ) : (
                            <p className="text-xs text-subtle italic">
                              {cand.error || "Generation error"}
                            </p>
                          )}
                        </div>

                        {isSuccess && (
                          <div className="flex items-center justify-between text-[10px] text-subtle pt-2 border-t border-line mt-2">
                            <span>{wordCount} words</span>
                            <span>{charCount} chars</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Selected Candidate Detailed Inspection & Actions */}
                {selectedCandidate && (
                  <div className="p-4 rounded-lg bg-canvas border border-line space-y-3.5 shadow-inner">
                    <div className="flex items-center justify-between border-b border-line/80 pb-2.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-fg capitalize flex items-center gap-1.5">
                          {selectedCandidate.label || selectedCandidate.provider} version
                        </span>
                        <ProviderBadge
                          provider={selectedCandidate.provider}
                          label={selectedCandidate.label}
                          model={selectedCandidate.model}
                        />
                      </div>
                      <span className="text-xs font-mono text-muted">
                        {selectedCandidate.caption?.length || 0} characters
                      </span>
                    </div>

                    <div className="p-3.5 rounded bg-surface/60 border border-line text-xs text-fg whitespace-pre-wrap leading-relaxed font-sans">
                      {selectedCandidate.caption}
                    </div>

                    {/* F09 Brand Guardrails & Voice Audit */}
                    <GuardrailsAuditCard
                      report={selectedCandidate.guardrails || null}
                      onReaudit={() => handleAuditCandidate(selectedCandidate)}
                    />

                    {/* Actions */}
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-line/60">
                      <button
                        onClick={() => copyText(selectedCandidate.caption, "multi_model_copy")}
                        className="px-3 py-1.5 rounded bg-surface-2 hover:bg-line text-xs font-semibold text-fg transition"
                      >
                        {copiedKey === "multi_model_copy" ? "Copied!" : "Copy"}
                      </button>

                      <button
                        onClick={() => applyToEditor(selectedCandidate.caption)}
                        className="px-3.5 py-1.5 rounded bg-surface-2 hover:bg-line border border-line text-fg text-xs font-semibold transition"
                      >
                        Use in editor
                      </button>

                      <button
                        onClick={() => handleSaveCandidateDraft(selectedCandidate)}
                        disabled={savingCandidate || savedCandidate}
                        className="px-3.5 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition shadow disabled:opacity-60 flex items-center gap-1.5"
                      >
                        {savingCandidate ? (
                          <>
                            <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                            <span>Saving…</span>
                          </>
                        ) : savedCandidate ? (
                          <>
                            <CheckIcon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                            <span>Saved</span>
                          </>
                        ) : (
                          <span>Save as draft</span>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ========================================================= */}
        {/* TAB 3: REUSE A PAST POST                                  */}
        {/* ========================================================= */}
        {activeTab === "repurpose" && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-fg">
                  Pick a past post
                </h3>
                <p className="text-[11px] text-muted">
                  Select a past post to adapt into fresh updates for your networks.
                </p>
              </div>

              {topPosts.length > 0 && (
                <button
                  onClick={loadTopPosts}
                  disabled={loadingTopPosts}
                  className="text-xs text-accent-fg hover:text-accent-fg font-semibold flex items-center gap-1 self-start sm:self-auto"
                >
                  <RefreshIcon
                    className={`w-3.5 h-3.5 ${loadingTopPosts ? "animate-spin" : ""}`}
                  />
                  <span>Refresh</span>
                </button>
              )}
            </div>

            {loadingTopPosts ? (
              <div className="py-12 flex flex-col items-center justify-center text-subtle text-xs gap-2">
                <SpinnerIcon className="w-5 h-5 animate-spin text-indigo-500" />
                <span>Checking published posts…</span>
              </div>
            ) : topPosts.length === 0 ? (
              <div className="p-8 rounded-lg bg-canvas border border-line text-center space-y-3">
                <p className="text-xs text-fg font-medium">No published posts yet.</p>
                <p className="text-xs text-muted max-w-md mx-auto leading-relaxed">
                  Once you publish posts across your connected channels, your top-performing
                  content will appear here so you can easily turn winning posts into fresh updates.
                </p>
                <button
                  onClick={() => setActiveTab("write")}
                  className="mt-2 px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
                >
                  Write a new post instead
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-64 overflow-y-auto pr-1">
                {topPosts.map((post) => {
                  const isSelected = selectedTopPost?.id === post.id;
                  const channelSpec = AVAILABLE_CHANNELS.find((c) => c.id === post.channel);
                  const Icon = channelSpec?.icon || SparklesIcon;
                  return (
                    <div
                      key={post.id}
                      onClick={() => setSelectedTopPost(post)}
                      className={`p-3.5 rounded-lg border text-xs cursor-pointer transition flex flex-col justify-between gap-2.5 ${
                        isSelected
                          ? "bg-indigo-500/10 border-indigo-500/70 shadow-md text-fg"
                          : "bg-canvas border-line text-fg hover:border-subtle"
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 font-bold capitalize text-fg">
                            <Icon className="w-3.5 h-3.5" />
                            {post.channel}
                          </span>
                          <span className="text-[10px] text-subtle capitalize">{post.status}</span>
                        </div>
                        <p className="text-xs font-semibold text-fg line-clamp-1">
                          {post.content?.title || "Untitled Post"}
                        </p>
                        <p className="text-[11px] text-muted line-clamp-2 leading-relaxed">
                          {post.content?.body}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-line/80 text-[10px] text-muted">
                        {post.metrics?.hasMetrics ? (
                          <div className="flex items-center gap-2.5 font-mono">
                            <span>❤️ {post.metrics.likes}</span>
                            <span>💬 {post.metrics.comments}</span>
                            <span>🔁 {post.metrics.shares}</span>
                          </div>
                        ) : (
                          <span className="text-subtle">Published Post</span>
                        )}
                        {isSelected && <span className="text-accent-fg font-bold">Selected ✓</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Repurposing Target Configuration */}
            {selectedTopPost && topPosts.length > 0 && (
              <div className="p-4 rounded-lg bg-canvas/70 border border-line space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-fg">
                    Reuse this post for other networks
                  </span>
                  <span className="text-[11px] text-accent-fg">
                    Source: {selectedTopPost.channel.toUpperCase()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                  <div className="sm:col-span-8 space-y-1.5">
                    <label className="block text-xs font-medium text-muted">
                      Networks
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {byConnected(AVAILABLE_CHANNELS).map((ch) => {
                        const isSelected = repurposeChannels.includes(ch.id);
                        const available = isConnected(ch.id);
                        const Icon = ch.icon;
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => toggleRepurposeChannel(ch.id)}
                            disabled={!available}
                            title={available ? undefined : `${ch.label} isn't connected`}
                            className={`flex items-center gap-2 p-2 rounded-md border text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed ${
                              isSelected
                                ? ch.color
                                : "border-line bg-canvas text-muted hover:text-fg"
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{ch.label}</span>
                            {isSelected && <CheckIcon className="w-3 h-3 ml-auto" />}
                                                      </button>
                        );
                      })}
                    </div>
                {connected.length > 0 && connected.length < AVAILABLE_CHANNELS.length && (
                  <p className="text-[11px] text-subtle">Greyed-out networks aren&apos;t connected yet. Connect them under Social Accounts.</p>
                )}
                  </div>

                  <div className="sm:col-span-4 space-y-1.5">
                    <label className="block text-xs font-medium text-muted">Tone</label>
                    <select
                      value={repurposeTone}
                      onChange={(e) => setRepurposeTone(e.target.value)}
                      className="w-full px-3 py-2 rounded bg-surface border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                    >
                      {UNIFIED_TONES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  onClick={handleRepurposePost}
                  disabled={repurposingLoading}
                  className="w-full py-2.5 rounded-md gradient-brand text-white text-xs font-bold hover:opacity-95 transition flex items-center justify-center gap-2 shadow"
                >
                  {repurposingLoading ? (
                    <>
                      <SpinnerIcon className="w-4 h-4 animate-spin" />
                      <span>Adapting past post…</span>
                    </>
                  ) : (
                    <>
                      <SparklesIcon className="w-4 h-4" />
                      <span>
                        Reuse for {repurposeChannels.length}{" "}
                        {repurposeChannels.length === 1 ? "network" : "networks"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Repurposed Variants Preview */}
            {repurposeVariants.length > 0 && (
              <div className="mt-4 space-y-4 pt-4 border-t border-line">
                <FailoverNoticeBanner notice={repurposeFallbackNotice} />

                <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-md bg-canvas border border-line">
                  {repurposeVariants.map((v) => {
                    const spec = AVAILABLE_CHANNELS.find((c) => c.id === v.channel);
                    const Icon = spec?.icon || SparklesIcon;
                    const isActive = activeRepurposeChannel === v.channel;
                    return (
                      <button
                        key={v.channel}
                        onClick={() => setActiveRepurposeChannel(v.channel)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition ${
                          isActive
                            ? "bg-indigo-600 text-white shadow-sm"
                            : "text-muted hover:text-fg"
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span className="capitalize">{v.channel}</span>
                        {savedRepurposeVariants[v.channel] && (
                          <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-normal">✓</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {currentRepurposeVariant && (
                  <div className="p-4 rounded-lg bg-canvas border border-line space-y-3.5 shadow-inner">
                    <div className="flex items-center justify-between border-b border-line/80 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-fg capitalize flex items-center gap-1.5">
                          {currentRepurposeVariant.channel} post
                        </span>
                        <ProviderBadge
                          provider={currentRepurposeVariant.provider}
                          model={currentRepurposeVariant.model}
                        />
                      </div>

                      {currentRepurposeVariant.charCount >
                        currentRepurposeVariant.maxChars * 0.85 && (
                        <span
                          className={`text-xs font-mono font-medium ${
                            currentRepurposeVariant.charCount > currentRepurposeVariant.maxChars
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-amber-700 dark:text-amber-400"
                          }`}
                        >
                          {currentRepurposeVariant.charCount} / {currentRepurposeVariant.maxChars}{" "}
                          chars
                        </span>
                      )}
                    </div>

                    <div className="p-3.5 rounded bg-surface/60 border border-line text-xs text-fg whitespace-pre-wrap leading-relaxed font-sans">
                      {currentRepurposeVariant.content.body}
                    </div>

                    {/* Brand Guardrails & Voice Audit (F09) */}
                    <GuardrailsAuditCard
                      report={repurposeGuardrails[currentRepurposeVariant.channel]}
                      onReaudit={() => auditVariant(currentRepurposeVariant, true)}
                      loading={auditingChannel === currentRepurposeVariant.channel}
                    />

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-line/60">
                      <button
                        onClick={() =>
                          handleSuggestHashtagsForVariant(currentRepurposeVariant, true)
                        }
                        disabled={suggestingTagsChannel === currentRepurposeVariant.channel}
                        className="text-xs text-accent-fg hover:text-accent-fg font-semibold flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-50"
                      >
                        {suggestingTagsChannel === currentRepurposeVariant.channel ? (
                          <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <span>#</span>
                        )}
                        <span>Suggest hashtags</span>
                      </button>

                      <div className="flex items-center gap-2 self-end sm:self-auto">
                        <button
                          onClick={() =>
                            copyText(
                              currentRepurposeVariant.content.body,
                              `repurpose_${currentRepurposeVariant.channel}`
                            )
                          }
                          className="px-3 py-1.5 rounded bg-surface-2 hover:bg-line text-xs font-semibold text-fg transition"
                        >
                          {copiedKey === `repurpose_${currentRepurposeVariant.channel}`
                            ? "Copied!"
                            : "Copy"}
                        </button>

                        <button
                          onClick={() => applyToEditor(currentRepurposeVariant.content.body)}
                          className="px-3.5 py-1.5 rounded bg-surface-2 hover:bg-line border border-line text-fg text-xs font-semibold transition"
                        >
                          Use in editor
                        </button>

                        <button
                          onClick={() =>
                            handleSaveRepurposeVariantDraft(currentRepurposeVariant)
                          }
                          disabled={
                            savingRepurposeVariantChannel === currentRepurposeVariant.channel ||
                            savedRepurposeVariants[currentRepurposeVariant.channel]
                          }
                          className="px-3.5 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition shadow disabled:opacity-60 flex items-center gap-1.5"
                        >
                          {savingRepurposeVariantChannel === currentRepurposeVariant.channel ? (
                            <>
                              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                              <span>Saving…</span>
                            </>
                          ) : savedRepurposeVariants[currentRepurposeVariant.channel] ? (
                            <>
                              <CheckIcon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                              <span>Saved</span>
                            </>
                          ) : (
                            <span>Save as draft</span>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ========================================================= */}
        {/* TAB 3: HASHTAGS                                           */}
        {/* ========================================================= */}
        {activeTab === "hashtags" && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-fg mb-1">
                Text or topic to find hashtags for
              </label>
              <textarea
                rows={4}
                value={tagContent}
                onChange={(e) => setTagContent(e.target.value)}
                placeholder="e.g. Sourdough bread, artisanal bakery, fresh morning croissants, organic wheat..."
                className="w-full px-3.5 py-2.5 rounded-md bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
              />
            </div>

            <button
              onClick={handleGenerateHashtags}
              disabled={tagLoading}
              className="w-full py-2.5 rounded-md gradient-brand text-white text-xs font-semibold hover:opacity-95 transition flex items-center justify-center gap-2"
            >
              <SparklesIcon className="w-4 h-4" />
              <span>{tagLoading ? "Finding hashtags…" : "Find hashtags"}</span>
            </button>

            <FailoverNoticeBanner notice={tagFallbackNotice} />

            {generatedTags.length > 0 && (
              <div className="p-4 rounded-md bg-canvas border border-indigo-500/40 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs text-accent-fg font-semibold flex-wrap">
                  <div className="flex items-center gap-2">
                    <span>Suggested Hashtags ({generatedTags.length})</span>
                    {tagMeta?.provider && (
                      <ProviderBadge
                        provider={tagMeta.provider}
                        label={tagMeta.label}
                        model={tagMeta.model}
                      />
                    )}
                  </div>
                  <button
                    onClick={() => applyToEditor(`\n\n${generatedTags.join(" ")}`)}
                    className="px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition"
                  >
                    Add all to the post
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {generatedTags.map((tag, i) => (
                    <span
                      key={i}
                      onClick={() => applyToEditor(` ${tag}`)}
                      className="px-2.5 py-1 rounded bg-indigo-500/10 border border-indigo-500/30 text-accent-fg text-xs font-medium cursor-pointer hover:bg-indigo-500/20 transition"
                      title="Click to insert"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
