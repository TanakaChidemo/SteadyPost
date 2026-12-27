"use client";

import React, { useState, useEffect } from "react";
import { useAppStore } from "../lib/store";
import { api } from "../lib/apiClient";
import { can } from "../lib/roles";
import { SOCIAL_PROFILE_MESSAGE, isSocialProfileUrl, normaliseWebsiteUrl, websiteInputProps } from "../lib/websiteUrl";
import {
  CHANNELS,
  EMPTY_LOCATION,
  GOALS,
  LIMITS,
  TONES,
  knownKeys,
  profileErrorMessage,
} from "../lib/profileOptions";
import { isWebsiteAsleep, nameSuggestion, websiteReadError } from "../lib/websitePrefill";
import { ChipPicker, Field, LocationFields, NameSuggestion, inputClass } from "./ProfileFields";
import { PlusIcon, StoreIcon, XIcon } from "./Icons";
import { browserTimezone } from "../lib/engagementPrediction";

/**
 * Reads a saved website into the workspace's connection (#03.1). The profile is
 * already saved, so a failure only warns, and a site that timed out (likely
 * asleep) gets a Try again button.
 */
function readSavedWebsite(url, workspaceId, addToast, isRetry = false) {
  api.website
    .connect(url, workspaceId)
    .then(() => isRetry && addToast("success", "Read your website"))
    .catch((err) => {
      if (isWebsiteAsleep(err)) {
        addToast("info", "Saved, but your website took too long to respond. It may have been asleep.", {
          label: "Try again",
          onClick: () => readSavedWebsite(url, workspaceId, addToast, true),
        });
      } else {
        addToast("info", `Saved, but we couldn't read your website: ${websiteReadError(err)}`);
      }
    });
}

/** Edits the current workspace's profile. New profiles go through the onboarding wizard. */
export function BusinessProfileModal() {
  const {
    isBusinessProfileOpen,
    setBusinessProfileOpen,
    currentWorkspace,
    workspaces,
    fetchWorkspaces,
    openOnboarding,
    addToast,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState("profile"); // "profile" | "notifications" | "guardrails"
  // Editors may edit the profile and guardrails; renaming the business and its
  // notification budget are the owner's (workspace.manage).
  const canManage = can(currentWorkspace, "workspace.manage");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Profile Fields
  const [name, setName] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [offer, setOffer] = useState("");
  const [audience, setAudience] = useState("");
  const [location, setLocation] = useState(EMPTY_LOCATION);
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactTelegram, setContactTelegram] = useState("");
  const [selectedTones, setSelectedTones] = useState(["professional"]);
  const [selectedGoals, setSelectedGoals] = useState(["brand_awareness"]);
  const [activeChannels, setActiveChannels] = useState([]);
  // The website as last saved, and the name it gives (#04.1).
  const [savedWebsiteUrl, setSavedWebsiteUrl] = useState("");
  const [websiteName, setWebsiteName] = useState(null);

  // Notification Settings
  const [dailyCap, setDailyCap] = useState(5);
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState("22:00");
  const [quietEnd, setQuietEnd] = useState("08:00");
  // The business's time zone: quiet hours and opportunity dates (F11) are worked out in it.
  // Saved settings without one (or the old UTC default) take this device's zone.
  const [timeZone, setTimeZone] = useState("UTC"); // set once the settings load: the saved zone, else the device's
  const [deviceTimeZone, setDeviceTimeZone] = useState("UTC"); // read in the load effect, not while rendering

  // Guardrail Settings (F09)
  const [bannedClaimsInput, setBannedClaimsInput] = useState("");
  const [bannedKeywordsInput, setBannedKeywordsInput] = useState("");
  const [requiredDisclosuresInput, setRequiredDisclosuresInput] = useState("");
  const [toneStrictness, setToneStrictness] = useState("moderate");
  const [sensitivityLevel, setSensitivityLevel] = useState("standard");

  // Interactive Live Tester state
  const [testDraftText, setTestDraftText] = useState("");
  const [draftTestResult, setDraftTestResult] = useState(null);
  const [testingDraft, setTestingDraft] = useState(false);

  const [testTrendTopic, setTestTrendTopic] = useState("");
  const [testTrendSnippet, setTestTrendSnippet] = useState("");
  const [trendTestResult, setTrendTestResult] = useState(null);
  const [testingTrend, setTestingTrend] = useState(false);

  useEffect(() => {
    if (!isBusinessProfileOpen || !currentWorkspace) return;

    let mounted = true;
    setLoading(true);

    Promise.all([
      api.businessProfile.get().catch(() => null),
      api.businessProfile.getNotifications().catch(() => null),
      api.website.getConnection().catch(() => null),
    ])
      .then(([prof, notif, connection]) => {
        if (!mounted) return;
        const deviceZone = browserTimezone();
        setDeviceTimeZone(deviceZone);
        setWebsiteName(connection?.fields?.name || null);
        if (prof) {
          setSavedWebsiteUrl(normaliseWebsiteUrl(prof.websiteUrl || ""));
          setName(prof.name || currentWorkspace?.name || "");
          setBusinessType(prof.businessType || "");
          setWebsiteUrl(prof.websiteUrl || currentWorkspace?.websiteUrl || "");
          setOffer(prof.offer || "");
          setAudience(prof.audience || "");
          setLocation({ ...EMPTY_LOCATION, ...prof.location });
          setContactEmail(prof.contact?.email || "");
          setContactPhone(prof.contact?.phone || "");
          setContactTelegram(prof.contact?.telegram || "");
          const tones = knownKeys(prof.tone, TONES);
          const goals = knownKeys(prof.goals, GOALS);
          setSelectedTones(tones.length > 0 ? tones : ["professional"]);
          setSelectedGoals(goals.length > 0 ? goals : ["brand_awareness"]);
          setActiveChannels(knownKeys(prof.activeChannels, CHANNELS));
          if (prof.guardrails) {
            setBannedClaimsInput((prof.guardrails.bannedClaims || []).join(", "));
            setBannedKeywordsInput((prof.guardrails.bannedKeywords || []).join(", "));
            setRequiredDisclosuresInput((prof.guardrails.requiredDisclosures || []).join(", "));
            setToneStrictness(prof.guardrails.toneStrictness || "moderate");
            setSensitivityLevel(prof.guardrails.sensitivityLevel || "standard");
          }
        }
        if (notif) {
          setDailyCap(notif.dailyCap || 5);
          setQuietHoursEnabled(Boolean(notif.quietHours?.enabled));
          setQuietStart(notif.quietHours?.start || "22:00");
          setQuietEnd(notif.quietHours?.end || "08:00");
          const savedZone = notif.quietHours?.timeZone;
          setTimeZone(savedZone && savedZone !== "UTC" ? savedZone : deviceZone);
        } else {
          setTimeZone(deviceZone);
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [isBusinessProfileOpen, currentWorkspace]);

  if (!isBusinessProfileOpen) return null;

  async function handleRunDraftTest(textToTest) {
    const text = textToTest !== undefined ? textToTest : testDraftText;
    if (!text.trim()) return addToast("info", "Please enter text to test");
    setTestingDraft(true);
    try {
      const res = await api.guardrails.checkDraft({ content: text });
      setDraftTestResult(res);
      addToast("success", `Guardrails evaluated: Score ${res.score}/100`);
    } catch (err) {
      addToast("error", err.message || "Guardrail check failed");
    } finally {
      setTestingDraft(false);
    }
  }

  async function handleRunTrendTest(topicToTest, snippetToTest) {
    const topic = topicToTest !== undefined ? topicToTest : testTrendTopic;
    const snippet = snippetToTest !== undefined ? snippetToTest : testTrendSnippet;
    if (!topic.trim()) return addToast("info", "Please enter a trend topic to screen");
    setTestingTrend(true);
    try {
      const res = await api.guardrails.checkTrend({ topic, snippet });
      setTrendTestResult(res);
      if (res.isSensitive) {
        addToast("info", "Sensitivity Filter: Topic BLOCKED as high-risk/sensitive.");
      } else {
        addToast("success", "Sensitivity Filter: Topic PASSED (safe for drafting).");
      }
    } catch (err) {
      addToast("error", err.message || "Trend screening failed");
    } finally {
      setTestingTrend(false);
    }
  }

  async function handleSave(e) {
    if (e) e.preventDefault();
    if (isSocialProfileUrl(websiteUrl)) {
      addToast("error", SOCIAL_PROFILE_MESSAGE);
      return;
    }
    // Checked here too: the browser only checks the open tab's fields, and the
    // profile is saved first, so a refusal later would leave half of it saved.
    if (canManage) {
      const cap = Number(dailyCap);
      const problem =
        !Number.isInteger(cap) || cap < 1 || cap > 50
          ? "The daily notification cap must be a whole number from 1 to 50."
          : quietHoursEnabled && (!quietStart || !quietEnd)
            ? "Quiet hours need a start and an end time."
            : null;
      if (problem) {
        setActiveTab("notifications");
        addToast("error", problem);
        return;
      }
    }

    try {
      setSaving(true);
      await api.businessProfile.update({
        name: canManage ? name.trim() || undefined : undefined,
        businessType: businessType.trim(),
        websiteUrl: normaliseWebsiteUrl(websiteUrl),
        offer: offer.trim(),
        audience: audience.trim(),
        location,
        contact: {
          email: contactEmail.trim(),
          phone: contactPhone.trim(),
          telegram: contactTelegram.trim(),
        },
        tone: selectedTones,
        goals: selectedGoals,
        activeChannels,
        guardrails: {
          bannedClaims: bannedClaimsInput.split(",").map((s) => s.trim()).filter(Boolean),
          bannedKeywords: bannedKeywordsInput.split(",").map((s) => s.trim()).filter(Boolean),
          requiredDisclosures: requiredDisclosuresInput.split(",").map((s) => s.trim()).filter(Boolean),
          toneStrictness,
          sensitivityLevel,
        },
      });

      if (canManage) {
        await api.businessProfile.updateNotifications({
          dailyCap: Number(dailyCap),
          quietHours: {
            enabled: quietHoursEnabled,
            // Hidden while quiet hours are off, so the saved times are left alone.
            ...(quietHoursEnabled && { start: quietStart, end: quietEnd }),
            timeZone,
          },
        });
      }

      await fetchWorkspaces();
      addToast("success", "Business profile & settings saved!");
      setBusinessProfileOpen(false);

      // Read a new or changed website so the workspace's connection (#03.1)
      // stays current. The profile is already saved, so a failure only warns.
      const url = normaliseWebsiteUrl(websiteUrl);
      if (url && url !== savedWebsiteUrl) {
        readSavedWebsite(url, currentWorkspace.id || currentWorkspace._id, addToast);
      }
    } catch (err) {
      addToast("error", profileErrorMessage(err, "Failed to update profile"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex bg-black/50 backdrop-blur-sm p-4 overflow-y-auto">
      {/* m-auto rather than items-center: centred when it fits, scrollable from the top when it doesn't */}
      <div className="m-auto w-full max-w-xl rounded-2xl bg-surface border border-line shadow-2xl p-4 sm:p-6 relative animate-in fade-in zoom-in-95 duration-100">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-line/80 mb-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 shrink-0 rounded-xl gradient-brand flex items-center justify-center shadow-md">
              <StoreIcon className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-fg tracking-tight truncate">Business profile</h2>
              <p className="text-xs text-muted truncate">
                {name || currentWorkspace?.name || "Your business"}: what the AI writes, when you&apos;re notified, and your guardrails.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openOnboarding("create")}
              className="px-2.5 py-1.5 rounded-md text-xs font-semibold bg-indigo-500/10 text-accent-fg border border-indigo-500/30 hover:bg-indigo-500/20 transition flex items-center gap-1 whitespace-nowrap"
              title="Add another business"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              <span className="sr-only sm:not-sr-only">New business</span>
            </button>
            <button
              onClick={() => setBusinessProfileOpen(false)}
              aria-label="Close"
              className="w-8 h-8 shrink-0 rounded-lg text-muted hover:text-fg flex items-center justify-center hover:bg-surface-2 transition"
            >
              <XIcon className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex gap-1 p-1 rounded-lg bg-canvas border border-line mb-5">
          <button
            onClick={() => setActiveTab("profile")}
            className={`flex-1 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeTab === "profile"
                ? "bg-indigo-600 text-white"
                : "text-muted hover:text-fg"
            }`}
          >
            <span className="sm:hidden">Brand</span>
            <span className="hidden sm:inline">Brand and audience</span>
          </button>
          {canManage && (
          <button
            type="button"
            onClick={() => setActiveTab("notifications")}
            className={`flex-1 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeTab === "notifications"
                ? "bg-indigo-600 text-white"
                : "text-muted hover:text-fg"
            }`}
          >
            Notifications
          </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab("guardrails")}
            className={`flex-1 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeTab === "guardrails"
                ? "bg-indigo-600 text-white"
                : "text-muted hover:text-fg"
            }`}
          >
            Guardrails
          </button>
        </div>

        {loading ? (
          <div className="py-12 text-center text-xs text-subtle animate-pulse">
            Loading business profile...
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            {activeTab === "profile" && (
              <>
                <Field
                  label="Business name *"
                  hint={
                    canManage
                      ? "This is the label displayed in your top dropdown menu."
                      : "Only the business owner can rename the business."
                  }
                >
                  <input
                    type="text"
                    required
                    disabled={!canManage}
                    maxLength={LIMITS.name}
                    placeholder="e.g. Apex Apparel, SteadyPost Marketing, Gen Venture"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inputClass}
                  />
                  {canManage && nameSuggestion(name, websiteName) && (
                    <NameSuggestion name={nameSuggestion(name, websiteName)} onUse={() => setName(websiteName.trim())} />
                  )}
                </Field>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Type of business">
                    <input
                      type="text"
                      maxLength={LIMITS.businessType}
                      placeholder="e.g. AI SaaS, Bakery, Marketing Agency"
                      value={businessType}
                      onChange={(e) => setBusinessType(e.target.value)}
                      className={inputClass}
                    />
                  </Field>

                  <Field label="Who it's for">
                    <input
                      type="text"
                      maxLength={LIMITS.audience}
                      placeholder="e.g. Founders, Local customers, Gen-Z"
                      value={audience}
                      onChange={(e) => setAudience(e.target.value)}
                      className={inputClass}
                    />
                  </Field>
                </div>

                <Field
                  label="Website"
                  hint="Links this profile to your online store, landing page, or company website."
                >
                  <input
                    {...websiteInputProps}
                    placeholder="e.g. mybusiness.com"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    aria-invalid={isSocialProfileUrl(websiteUrl)}
                    className={inputClass}
                  />
                  {isSocialProfileUrl(websiteUrl) && (
                    <p className="mt-1 text-[11px] text-rose-300">{SOCIAL_PROFILE_MESSAGE}</p>
                  )}
                </Field>

                <Field label="What you offer">
                  <textarea
                    rows={2}
                    maxLength={LIMITS.offer}
                    placeholder="e.g. Automated social scheduling and AI copywriting tools for creators."
                    value={offer}
                    onChange={(e) => setOffer(e.target.value)}
                    className={inputClass}
                  />
                </Field>

                <LocationFields value={location} onChange={setLocation} />

                <div className="pt-3 border-t border-line/80 space-y-3">
                  <div>
                    <h3 className="text-xs font-semibold text-fg">Customer contact (Smart Link pages)</h3>
                    <p className="text-[11px] text-subtle">
                      Used for click-to-Telegram and click-to-call buttons on your posts&apos; landing pages.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Field label="Telegram username">
                      <input
                        type="text"
                        maxLength={120}
                        placeholder="@yourbusiness"
                        value={contactTelegram}
                        onChange={(e) => setContactTelegram(e.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Contact phone">
                      <input
                        type="tel"
                        maxLength={30}
                        placeholder="+1 555 010 1234"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Contact email">
                      <input
                        type="email"
                        maxLength={254}
                        placeholder="orders@mybusiness.com"
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                </div>

                <Field label="Tone of voice" hint="The AI writes in these tones.">
                  <ChipPicker options={TONES} selected={selectedTones} onChange={setSelectedTones} />
                </Field>

                <Field label="Goals">
                  <ChipPicker
                    options={GOALS}
                    selected={selectedGoals}
                    onChange={setSelectedGoals}
                    activeClass="bg-purple-600 text-white"
                  />
                </Field>

                <Field label="Channels" hint="The channels this profile posts to.">
                  <ChipPicker options={CHANNELS} selected={activeChannels} onChange={setActiveChannels} />
                </Field>
              </>
            )}

            {activeTab === "notifications" && canManage && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-fg mb-1">
                    Daily Notification Cap
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={50}
                    value={dailyCap}
                    onChange={(e) => setDailyCap(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                  />
                  <p className="text-[11px] text-subtle mt-1">
                    Enforces maximum suggestions/nudges sent for this profile per day.
                  </p>
                </div>

                <div className="pt-2 border-t border-line/80">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-fg">Quiet hours</div>
                      <p className="text-[11px] text-muted">
                        Suppress bot suggestions and alert nudges during off-hours.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={quietHoursEnabled}
                      onChange={(e) => setQuietHoursEnabled(e.target.checked)}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-0 bg-canvas border-line"
                    />
                  </div>

                  <p className="mt-2 text-[11px] text-muted">
                    Times are in {timeZone}.
                    {timeZone !== deviceTimeZone && (
                      <>
                        {" "}
                        <button
                          type="button"
                          onClick={() => setTimeZone(deviceTimeZone)}
                          className="underline hover:text-fg"
                        >
                          Use this device&apos;s time zone ({deviceTimeZone})
                        </button>
                      </>
                    )}
                  </p>

                  {quietHoursEnabled && (
                    <div className="grid grid-cols-2 gap-3 mt-3">
                      <div>
                        <label className="block text-[11px] text-muted mb-1">Starts</label>
                        <input
                          type="time"
                          required
                          value={quietStart}
                          onChange={(e) => setQuietStart(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-canvas border border-line text-xs text-fg"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-muted mb-1">Ends</label>
                        <input
                          type="time"
                          required
                          value={quietEnd}
                          onChange={(e) => setQuietEnd(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-canvas border border-line text-xs text-fg"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === "guardrails" && (
              <div className="space-y-6">
                {/* Section 1: Brand Guardrail Settings */}
                <div className="space-y-4">
                  <div className="border-b border-line pb-2">
                    <h3 className="text-sm font-semibold text-fg">
                      Guardrail rules
                    </h3>
                    <p className="text-[11px] text-muted mt-0.5">
                      Every post is checked against these before it goes out.
                    </p>
                  </div>

                  <Field
                    label="Claims to avoid"
                    hint="Separate claims with commas. E.g.: cheapest in town, miracle cure, 100% guaranteed"
                  >
                    <input
                      type="text"
                      placeholder="e.g. miracle cure, cheapest in town, instant riches"
                      value={bannedClaimsInput}
                      onChange={(e) => setBannedClaimsInput(e.target.value)}
                      className={inputClass}
                    />
                  </Field>

                  <Field
                    label="Words to avoid (competitors, restricted terms)"
                    hint="Separate keywords with commas. E.g.: CompetitorX, RivalBrand"
                  >
                    <input
                      type="text"
                      placeholder="e.g. CompetitorX, RivalApp"
                      value={bannedKeywordsInput}
                      onChange={(e) => setBannedKeywordsInput(e.target.value)}
                      className={inputClass}
                    />
                  </Field>

                  <Field
                    label="Required disclosures"
                    hint="Disclosures enforced for promotional posts. Separate with commas. E.g.: #ad, #sponsored, Results may vary"
                  >
                    <input
                      type="text"
                      placeholder="e.g. #ad, #sponsored, Past performance does not guarantee future results"
                      value={requiredDisclosuresInput}
                      onChange={(e) => setRequiredDisclosuresInput(e.target.value)}
                      className={inputClass}
                    />
                  </Field>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-fg mb-1">How strictly to match your tone</label>
                      <select
                        value={toneStrictness}
                        onChange={(e) => setToneStrictness(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg"
                      >
                        <option value="moderate">Moderate (Balanced evaluation)</option>
                        <option value="strict">Strict (High brand fidelity)</option>
                        <option value="relaxed">Relaxed (Flexible styling)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-fg mb-1">Sensitive news screening</label>
                      <select
                        value={sensitivityLevel}
                        onChange={(e) => setSensitivityLevel(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg"
                      >
                        <option value="standard">Standard (Disasters, tragedies, crises)</option>
                        <option value="conservative">Conservative (Extra precautionary)</option>
                        <option value="relaxed">Relaxed (Severe crises only)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Section 2: Interactive Live Tester */}
                <div className="p-4 rounded-xl bg-canvas/60 border border-line space-y-4">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-emerald-700 dark:text-emerald-400">🛡️</span>
                        <h4 className="text-sm font-semibold text-fg">Try your guardrails</h4>
                      </div>
                      <p className="text-[11px] text-muted">Paste a draft or a news headline to see how your rules treat it.</p>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      Owner approval always required
                    </span>
                  </div>

                  {/* Draft Check Sub-tool */}
                  <div className="space-y-2">
                    <label className="block text-[11px] font-semibold text-fg">Check a draft</label>
                    <div className="flex flex-wrap gap-1.5 mb-1">
                      <span className="text-[10px] text-muted self-center">Presets:</span>
                      <button
                        type="button"
                        onClick={() => {
                          const sample = "Try our miracle cure for guaranteed 100% return! Use code SAVE20.";
                          setTestDraftText(sample);
                          handleRunDraftTest(sample);
                        }}
                        className="px-2 py-0.5 rounded bg-surface-2 hover:bg-line text-[10px] text-fg transition"
                      >
                        🚨 Miracle cure, no #ad
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const sample = "Excited to partner on scalable AI workflows for high-growth teams. #ad";
                          setTestDraftText(sample);
                          handleRunDraftTest(sample);
                        }}
                        className="px-2 py-0.5 rounded bg-surface-2 hover:bg-line text-[10px] text-fg transition"
                      >
                        ✅ Clean, with #ad
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const sample = "Shut up you idiots and buy this product immediately!";
                          setTestDraftText(sample);
                          handleRunDraftTest(sample);
                        }}
                        className="px-2 py-0.5 rounded bg-surface-2 hover:bg-line text-[10px] text-fg transition"
                      >
                        ⚠️ Hostile tone
                      </button>
                    </div>

                    <div className="flex gap-2">
                      <textarea
                        rows={2}
                        value={testDraftText}
                        onChange={(e) => setTestDraftText(e.target.value)}
                        placeholder="Type post copy to audit tone, banned claims, and required disclosures..."
                        className="flex-1 px-3 py-1.5 rounded-lg bg-surface border border-line text-xs text-fg"
                      />
                      <button
                        type="button"
                        disabled={testingDraft}
                        onClick={() => handleRunDraftTest()}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold self-end disabled:opacity-50 transition"
                      >
                        {testingDraft ? "Checking…" : "Check draft"}
                      </button>
                    </div>

                    {draftTestResult && (
                      <div className="p-3 rounded-lg bg-surface border border-line text-xs space-y-2 mt-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-fg">Result:</span>
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                              draftTestResult.passed
                                ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40"
                                : "bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/40"
                            }`}
                          >
                            Score: {draftTestResult.score}/100 — {draftTestResult.passed ? "PASSED" : "VIOLATIONS DETECTED"}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <span className="text-muted">Tone match:</span>{" "}
                            <span className={draftTestResult.tone?.passed ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
                              {draftTestResult.tone?.passed ? "✓ Matches" : "✗ Diverges"} ({draftTestResult.tone?.detectedTone || "neutral"})
                            </span>
                          </div>
                          <div>
                            <span className="text-muted">Claims to avoid:</span>{" "}
                            <span className={draftTestResult.bannedClaims?.passed ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                              {draftTestResult.bannedClaims?.passed ? "✓ Clear" : `✗ Flagged (${draftTestResult.bannedClaims?.violations?.length})`}
                            </span>
                          </div>
                          <div>
                            <span className="text-muted">Disclosures:</span>{" "}
                            <span className={draftTestResult.disclosures?.passed ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
                              {draftTestResult.disclosures?.passed ? "✓ Clear" : `✗ Missing (${draftTestResult.disclosures?.missing?.length})`}
                            </span>
                          </div>
                          <div>
                            <span className="text-muted">Owner approval:</span>{" "}
                            <span className="text-accent-fg font-semibold">Always required</span>
                          </div>
                        </div>

                        {draftTestResult.violations?.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-line space-y-1">
                            {draftTestResult.violations.map((v, i) => (
                              <div key={i} className="text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
                                <span>•</span>
                                <span>{v.message || v.reason || v.phrase || "Policy violation"}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Trend Sensitivity Screening Sub-tool */}
                  <div className="space-y-2 pt-3 border-t border-line">
                    <label className="block text-[11px] font-semibold text-fg">
                      Check a news headline
                    </label>
                    <div className="flex flex-wrap gap-1.5 mb-1">
                      <span className="text-[10px] text-muted self-center">Presets:</span>
                      <button
                        type="button"
                        onClick={() => {
                          const topic = "Deadly 7.8 magnitude earthquake strikes eastern province";
                          const snip = "Emergency teams search collapsed buildings as death toll rises past 400.";
                          setTestTrendTopic(topic);
                          setTestTrendSnippet(snip);
                          handleRunTrendTest(topic, snip);
                        }}
                        className="px-2 py-0.5 rounded bg-surface-2 hover:bg-line text-[10px] text-fg transition"
                      >
                        🌪️ Deadly earthquake
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const topic = "Commercial flight crashes in mountainous terrain with zero survivors";
                          const snip = "Search and rescue locates wreckage after fatal crash.";
                          setTestTrendTopic(topic);
                          setTestTrendSnippet(snip);
                          handleRunTrendTest(topic, snip);
                        }}
                        className="px-2 py-0.5 rounded bg-surface-2 hover:bg-line text-[10px] text-fg transition"
                      >
                        ✈️ Plane crash
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const topic = "This new productivity app is completely killing it on ProductHunt";
                          const snip = "Founders share their journey to 10k daily users.";
                          setTestTrendTopic(topic);
                          setTestTrendSnippet(snip);
                          handleRunTrendTest(topic, snip);
                        }}
                        className="px-2 py-0.5 rounded bg-surface-2 hover:bg-line text-[10px] text-fg transition"
                      >
                        🚀 Safe: app &quot;killing it&quot;
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={testTrendTopic}
                        onChange={(e) => setTestTrendTopic(e.target.value)}
                        placeholder="Trend headline / topic..."
                        className="px-3 py-1.5 rounded-lg bg-surface border border-line text-xs text-fg"
                      />
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={testTrendSnippet}
                          onChange={(e) => setTestTrendSnippet(e.target.value)}
                          placeholder="Snippet / news context..."
                          className="flex-1 px-3 py-1.5 rounded-lg bg-surface border border-line text-xs text-fg"
                        />
                        <button
                          type="button"
                          disabled={testingTrend}
                          onClick={() => handleRunTrendTest()}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50 transition"
                        >
                          {testingTrend ? "Checking…" : "Check headline"}
                        </button>
                      </div>
                    </div>

                    {trendTestResult && (
                      <div className="p-3 rounded-lg bg-surface border border-line text-xs space-y-1.5 mt-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-fg">Result:</span>
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                              trendTestResult.isSensitive
                                ? "bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/40"
                                : "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40"
                            }`}
                          >
                            {trendTestResult.isSensitive ? "BLOCKED: SENSITIVE / TRAGEDY" : "PASSED: SAFE FOR DRAFTING"}
                          </span>
                        </div>
                        {trendTestResult.isSensitive ? (
                          <div className="text-[11px] text-rose-700 dark:text-rose-300">
                            <strong>Reason:</strong> {trendTestResult.reason} (Category: {trendTestResult.category})
                          </div>
                        ) : (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                            ✓ No sensitive tragedy or controversy detected. Pre-draft check cleared.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-line/80 mt-6">
              <button
                type="button"
                onClick={() => setBusinessProfileOpen(false)}
                className="px-4 py-2 rounded-lg border border-line text-xs text-fg hover:bg-surface-2 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-lg gradient-brand text-xs font-semibold text-white hover:opacity-95 transition disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Profile"}
              </button>
            </div>
          </form>
        )}

        {!loading && activeTab === "profile" && currentWorkspace?.role === "owner" && (
          <ArchiveWorkspace
            key={currentWorkspace.id || currentWorkspace._id}
            workspaceName={currentWorkspace.name}
            isOnlyWorkspace={workspaces.length <= 1}
            onArchived={() => setBusinessProfileOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

/**
 * Owner-only. Archiving hides the workspace from everyone but keeps its data;
 * the owner confirms by typing its name, and can't archive their only one.
 */
function ArchiveWorkspace({ workspaceName, isOnlyWorkspace, onArchived }) {
  const archiveWorkspace = useAppStore((state) => state.archiveWorkspace);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState("");

  const nameMatches = typed.trim() === (workspaceName || "").trim();

  async function handleArchive() {
    if (!nameMatches || archiving) return;
    try {
      setArchiving(true);
      setError("");
      await archiveWorkspace();
      onArchived();
    } catch (err) {
      setError(profileErrorMessage(err, "Couldn't archive this workspace"));
      setArchiving(false);
    }
  }

  return (
    <div className="mt-6 pt-4 border-t border-red-500/20">
      <div className="text-xs font-semibold text-red-700 dark:text-red-300">Archive this workspace</div>
      <p className="text-[11px] text-muted mt-0.5">
        It disappears from the profile list for everyone in it and can&apos;t be opened. Its posts, linked
        accounts and settings are kept, not deleted.
      </p>

      {isOnlyWorkspace && (
        <p className="text-[11px] text-subtle mt-2">
          You can&apos;t archive your only workspace. Create another one first.
        </p>
      )}

      {!confirming ? (
        <button
          type="button"
          disabled={isOnlyWorkspace}
          onClick={() => setConfirming(true)}
          className="mt-3 px-4 py-2 rounded-lg border border-red-500/40 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-500/10 transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Archive this Workspace
        </button>
      ) : (
        <div className="mt-3 space-y-2">
          <label htmlFor="archive-confirm" className="block text-[11px] text-fg">
            Type <span className="font-semibold text-fg">{workspaceName}</span> to confirm.
          </label>
          <input
            id="archive-confirm"
            type="text"
            autoFocus
            autoComplete="off"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && handleArchive()}
            className={inputClass}
          />
          {error && <p className="text-[11px] text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setTyped("");
                setError("");
              }}
              className="px-4 py-2 rounded-lg border border-line text-xs text-fg hover:bg-surface-2 transition"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!nameMatches || archiving}
              onClick={handleArchive}
              className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white hover:bg-red-500 transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {archiving ? "Archiving..." : "Archive this Workspace"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
