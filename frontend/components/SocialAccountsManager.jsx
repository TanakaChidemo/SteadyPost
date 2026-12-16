"use client";

import React, { useState, useEffect } from "react";
import { useAppStore } from "../lib/store";
import { api } from "../lib/apiClient";
import { loadFacebookSdk } from "../lib/facebookSdk";
import { SetupWalkthroughModal } from "./SetupWalkthroughModal";
import { SignInPrompt } from "./SignInPrompt";
import { can } from "../lib/roles";
import {
  InstagramIcon,
  FacebookIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
  PlusIcon,
  CheckIcon,
} from "./Icons";

const META_ERROR_MESSAGES = {
  no_facebook_page_found:
    "No Facebook Page was found for that account. You need to manage at least one Page, and it must belong to a Business Portfolio.",
  oauth_failed: "Something went wrong completing the Meta login.",
};

const BLOCKER_SHORT_LABELS = {
  no_facebook_page: "No Facebook Page",
  missing_page_permissions: "Page role needed",
  non_professional_ig: "Personal Instagram account",
  unlinked_ig: "Link Instagram to your Page",
  no_gbp_listing: "No Google listing",
  unverified_gbp: "Google listing not verified",
};

const AVAILABLE_CHANNELS = [
  {
    platform: "instagram",
    name: "Instagram",
    icon: InstagramIcon,
    color: "text-pink-600 dark:text-pink-400 border-pink-500/30 bg-pink-500/10",
    description: "Photo carousels, reels and stories, with hashtags written for you.",
  },
  {
    platform: "facebook",
    name: "Facebook Page",
    icon: FacebookIcon,
    color: "text-blue-600 dark:text-blue-400 border-blue-500/30 bg-blue-500/10",
    description: "Updates, photos and videos for the people who follow your Page.",
  },
  {
    platform: "twitter",
    name: "X (Twitter)",
    icon: TwitterIcon,
    color: "text-sky-700 dark:text-sky-400 border-sky-500/30 bg-sky-500/10",
    description: "Quick announcements and short updates.",
  },
  {
    platform: "linkedin",
    name: "LinkedIn",
    icon: LinkedInIcon,
    color: "text-blue-600 dark:text-blue-400 border-blue-500/30 bg-blue-500/10",
    description: "Company news and posts for a professional audience.",
  },
  {
    platform: "gbp",
    name: "Google Business Profile",
    icon: GoogleIcon,
    color: "text-amber-700 dark:text-amber-400 border-amber-500/30 bg-amber-500/10",
    description: "Posts and offers on your Google listing, so local searchers see them.",
  },
];

export function SocialAccountsManager() {
  const { authReady, token, user, currentWorkspace, setAuthModalOpen, socialAccounts, setSocialAccounts, addToast } =
    useAppStore();
  // Connecting accounts decides where posts go, so only the owner can (F10).
  const manages = can(currentWorkspace, "accounts.manage");
  // Channels that can publish now (a Google listing must also be verified).
  const readyCount = AVAILABLE_CHANNELS.filter((ch) =>
    socialAccounts.some((acc) =>
      ch.platform === "gbp"
        ? (acc.platform === "gbp" || acc.platform === "google_business") && Boolean(acc.isVerified)
        : acc.platform === ch.platform
    )
  ).length;
  const viewerRole = currentWorkspace?.role || "viewer";
  const canViewWalkthrough = manages || viewerRole === "editor";

  const [isConnectModalOpen, setIsConnectModalOpen] = useState(false);
  const [isWalkthroughOpen, setIsWalkthroughOpen] = useState(false);
  const [walkthroughPlatform, setWalkthroughPlatform] = useState("facebook");
  const [activeBlocker, setActiveBlocker] = useState(null);
  const [progressByPlatform, setProgressByPlatform] = useState({});
  const [selectedChannel, setSelectedChannel] = useState("instagram");
  const [accountHandle, setAccountHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [gbpVerificationState, setGbpVerificationState] = useState("VERIFIED");
  const [loading, setLoading] = useState(false);
  const [metaConnecting, setMetaConnecting] = useState(false);
  // Pages the logged-in Facebook account can grant access to, shown as a
  // picker when there's more than one — connecting silently picks the first
  // otherwise, which is wrong for anyone managing multiple Pages.
  const [metaAccessToken, setMetaAccessToken] = useState(null);
  const [metaPages, setMetaPages] = useState([]);
  const [connectingPageId, setConnectingPageId] = useState(null);

  const activeWorkspaceId = currentWorkspace?.id || currentWorkspace?._id;

  useEffect(() => {
    // Wait for auth to be resolved so this doesn't fire before a restored
    // token is in place and 401 silently, leaving the page stuck on "Inactive".
    if (authReady && user) {
      loadAccounts();
      loadSetupProgress();
    }
  }, [authReady, token, user, activeWorkspaceId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const platParam = params.get("platform");
    if (params.get("walkthrough") === "1" && canViewWalkthrough) {
      if (platParam) setWalkthroughPlatform(platParam);
      setIsWalkthroughOpen(true);
    } else if (params.get("connect") === "1" && manages) {
      if (platParam) setSelectedChannel(platParam);
      setIsConnectModalOpen(true);
    }
  }, [manages, canViewWalkthrough]);

  function openWalkthroughFor(platform = "facebook", blockerReason = null) {
    setWalkthroughPlatform(platform);
    setActiveBlocker(blockerReason ? { platform, blockerReason } : null);
    setIsWalkthroughOpen(true);
  }

  function handleProgressUpdated(platform, updatedProgress) {
    setProgressByPlatform((prev) => ({
      ...prev,
      [platform]: updatedProgress,
    }));
  }

  async function loadSetupProgress() {
    try {
      const data = await api.channelSetup.getProgress();
      if (Array.isArray(data?.items)) {
        const map = {};
        for (const item of data.items) {
          map[item.platform] = item;
        }
        setProgressByPlatform(map);
      }
    } catch (_err) {
      // ignore
    }
  }

  async function handleConnectWithMeta(targetPlat = selectedChannel) {
    // Channels belong to a business profile, so never start Meta's login signed out.
    if (!user) return setAuthModalOpen(true);

    const configId = process.env.NEXT_PUBLIC_META_LOGIN_CONFIG_ID;
    if (!process.env.NEXT_PUBLIC_META_APP_ID || !configId) {
      return addToast("error", "Meta OAuth isn't configured on this server — use the sandbox form below instead.");
    }

    setMetaConnecting(true);
    try {
      const FB = await loadFacebookSdk();
      FB.login(
        (response) => {
          if (response.authResponse?.accessToken) {
            handleMetaLoginResponse(response.authResponse.accessToken, targetPlat);
          } else {
            addToast("info", "Facebook login was cancelled.");
            setMetaConnecting(false);
          }
        },
        { config_id: configId }
      );
    } catch (err) {
      addToast("error", err.message || "Could not load Facebook Login");
      setMetaConnecting(false);
    }
  }

  async function handleMetaLoginResponse(accessToken, targetPlat = selectedChannel) {
    try {
      const res = await api.auth.listMetaPages(accessToken);
      const pages = res.pages || [];

      // When no Page or professional account is found, hand off to the setup walkthrough (#08, F27)
      if (pages.length === 0 || res.handoff === "setup_walkthrough") {
        if (res.progress) {
          handleProgressUpdated("facebook", res.progress);
        }
        setIsConnectModalOpen(false);
        openWalkthroughFor("facebook", res.blockerReason || "no_facebook_page");
        addToast("info", "No Facebook Page found. Opening Setup Walkthrough (#08, F27)...");
        return;
      }

      if (pages.length === 1) {
        await connectMetaPage(accessToken, pages[0].id, targetPlat);
        return;
      }
      // Multiple Pages — let the person pick instead of guessing.
      setMetaAccessToken(accessToken);
      setMetaPages(pages);
    } catch (err) {
      const reason = err.response?.data?.error;
      const blocker = err.response?.data?.blockerReason || "no_facebook_page";
      if (reason === "no_facebook_page_found" || err.response?.data?.handoff === "setup_walkthrough") {
        setIsConnectModalOpen(false);
        openWalkthroughFor("facebook", blocker);
      }
      addToast("error", META_ERROR_MESSAGES[reason] || "Could not list your Facebook Pages");
    } finally {
      setMetaConnecting(false);
    }
  }

  async function connectMetaPage(accessToken, pageId, targetPlat = selectedChannel) {
    setConnectingPageId(pageId);
    try {
      const res = await api.auth.connectMetaPage(accessToken, pageId, targetPlat);
      const connected = res.connected || [];
      addToast("success", `Connected via Meta: ${connected.join(", ")}`);
      setIsConnectModalOpen(false);
      setMetaAccessToken(null);
      setMetaPages([]);
      await Promise.all([loadAccounts(), loadSetupProgress()]);

      // If Facebook connected while targeting Instagram, but no Instagram Business account was
      // returned on the Page, open the Instagram walkthrough neutrally at Step 1.
      if (!connected.includes("instagram") && (targetPlat === "instagram" || res.handoff === "setup_walkthrough")) {
        openWalkthroughFor("instagram", res.instagramBlocker || null);
        addToast(
          "info",
          "Facebook Page connected! Instagram isn't connected yet — follow the walkthrough from Step 1."
        );
      }
    } catch (err) {
      const reason = err.response?.data?.error;
      const blocker = err.response?.data?.blockerReason || "missing_page_permissions";
      if (reason === "no_facebook_page_found" || err.response?.data?.handoff === "setup_walkthrough") {
        setIsConnectModalOpen(false);
        openWalkthroughFor("facebook", blocker);
      }
      addToast("error", META_ERROR_MESSAGES[reason] || "Could not complete Meta connection");
    } finally {
      setConnectingPageId(null);
    }
  }

  async function loadAccounts() {
    try {
      const items = await api.socialAccounts.list();
      setSocialAccounts(items);
    } catch (_err) {
      // ignore
    }
  }

  async function handleConnect(e) {
    e.preventDefault();
    if (!accountHandle.trim()) return addToast("error", "Please provide account handle or page name");

    setLoading(true);
    try {
      const created = await api.socialAccounts.link({
        platform: selectedChannel,
        handle: accountHandle,
        displayName: displayName || `${accountHandle} (${selectedChannel.toUpperCase()})`,
        ...(selectedChannel === "gbp"
          ? {
              verificationState: gbpVerificationState,
              verified: gbpVerificationState === "VERIFIED",
            }
          : {}),
      });

      setSocialAccounts([...socialAccounts, created]);
      await loadSetupProgress();
      addToast("success", `Connected ${selectedChannel} account successfully!`);
      setIsConnectModalOpen(false);
      setAccountHandle("");
      setDisplayName("");
    } catch (err) {
      addToast("error", err.message || "Failed to link channel");
    } finally {
      setLoading(false);
    }
  }

  async function handleDisconnect(id, name) {
    try {
      await api.socialAccounts.unlink(id);
      setSocialAccounts(socialAccounts.filter((a) => a.id !== id));
      await loadSetupProgress();
      addToast("info", `Disconnected ${name}`);
    } catch (_err) {
      addToast("error", "Failed to disconnect channel");
    }
  }

  if (!authReady) {
    return <div className="py-12 text-center text-xs text-subtle animate-pulse">Loading channels...</div>;
  }

  if (!user) {
    return (
      <SignInPrompt title="Sign in to connect your channels">
        Your Facebook and Instagram accounts are linked to a business profile, so you need to be signed in first.
      </SignInPrompt>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          {currentWorkspace?.name && <p className="text-xs font-medium text-subtle">{currentWorkspace.name}</p>}
          <h1 className="mt-0.5 text-2xl font-bold text-fg tracking-tight">Social accounts</h1>
          <p className="mt-1 text-sm text-muted">
            {manages
              ? `Where ${currentWorkspace?.name || "this business"} posts. ${readyCount} of ${AVAILABLE_CHANNELS.length} channels ready to publish.`
              : "The accounts this business posts to. Only the business owner can connect or disconnect them."}
          </p>
        </div>

        {/* Phones: the two buttons share a row at equal width. */}
        <div className="grid grid-cols-2 sm:flex items-center gap-2 sm:gap-3">
          {canViewWalkthrough && (
            <button
              type="button"
              onClick={() => openWalkthroughFor("facebook")}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface border border-line hover:border-subtle text-xs font-semibold text-fg transition"
            >
              <span>Setup guide</span>
            </button>
          )}

          {manages && (
            <button
              type="button"
              onClick={() => setIsConnectModalOpen(true)}
              className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg gradient-brand text-white text-xs font-semibold hover:opacity-95 transition whitespace-nowrap"
            >
              <PlusIcon className="w-4 h-4" />
              <span>Connect a channel</span>
            </button>
          )}
        </div>
      </header>

      {/* Channel Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {AVAILABLE_CHANNELS.map((ch) => {
          const Icon = ch.icon;
          const connectedAccounts = socialAccounts.filter(
            (a) => a.platform === ch.platform || (ch.platform === "gbp" && a.platform === "google_business")
          );
          const isPublishReady =
            ch.platform === "gbp"
              ? connectedAccounts.some((a) => Boolean(a.isVerified))
              : connectedAccounts.length > 0;
          const platProgress = progressByPlatform[ch.platform];
          const isWaitingOnPlatform = platProgress?.status === "waiting_on_platform" && !isPublishReady;
          const hasBlocker = Boolean(platProgress?.blockerReason) && !isPublishReady;
          const isInProgress =
            platProgress?.status === "in_progress" && !isPublishReady && !isWaitingOnPlatform;

          return (
            <div
              key={ch.platform}
              className="p-4 rounded-2xl bg-surface border border-line space-y-4 flex flex-col justify-between min-w-0"
            >
              <div className="space-y-3">
                {/* The status badge drops under the name when there isn't room beside it. */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0 flex-1 basis-48">
                    <span className={`w-10 h-10 flex items-center justify-center rounded-xl border shrink-0 ${ch.color}`}>
                      <Icon className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-fg">{ch.name}</h3>
                      <p className="text-xs text-muted">{ch.description}</p>
                    </div>
                  </div>

                  {isPublishReady ? (
                    <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold shrink-0">
                      <CheckIcon className="w-3.5 h-3.5" />
                      <span>{connectedAccounts.length} connected</span>
                    </span>
                  ) : isWaitingOnPlatform ? (
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-semibold shrink-0">
                      Waiting on Google
                    </span>
                  ) : hasBlocker ? (
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[11px] font-semibold shrink-0">
                      {BLOCKER_SHORT_LABELS[platProgress.blockerReason] || "Setup needed"}
                    </span>
                  ) : isInProgress ? (
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-accent-fg border border-indigo-500/30 text-[11px] font-semibold shrink-0">
                      Set-up step {platProgress.currentStep}
                    </span>
                  ) : connectedAccounts.length > 0 ? (
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-semibold shrink-0">
                      Not verified
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md bg-surface-2 border border-line text-muted text-[11px] font-semibold shrink-0">
                      Not connected
                    </span>
                  )}
                </div>

                {/* Saved Walkthrough Progress Callout when not publish-ready */}
                {!isPublishReady && (isWaitingOnPlatform || hasBlocker || isInProgress) && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                      isWaitingOnPlatform
                        ? "bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-200"
                        : hasBlocker
                        ? "bg-rose-500/10 border-rose-500/25 text-rose-800 dark:text-rose-200"
                        : "bg-canvas border-line text-fg"
                    }`}
                  >
                    <span className="text-[11px] leading-snug">
                      {isWaitingOnPlatform
                        ? `Google is checking your listing. This usually takes 3 to 5 business days.`
                        : hasBlocker
                        ? `Stuck at step ${platProgress.currentStep}: ${(
                            BLOCKER_SHORT_LABELS[platProgress.blockerReason] || platProgress.blockerReason
                          ).toLowerCase()}.`
                        : `You got to step ${platProgress.currentStep} of the set-up guide.`}
                    </span>
                    {canViewWalkthrough && (
                      <button
                        type="button"
                        onClick={() => openWalkthroughFor(ch.platform, platProgress?.blockerReason)}
                        className="text-[11px] font-bold underline underline-offset-2 shrink-0 hover:text-fg"
                      >
                        Carry on →
                      </button>
                    )}
                  </div>
                )}

                {connectedAccounts.length > 0 && (
                  <div className="space-y-2">
                    {connectedAccounts.map((account) => {
                      const isAccountVerified =
                        ch.platform !== "gbp" || Boolean(account.isVerified);
                      return (
                        <div
                          key={account.id}
                          className="p-3 rounded-lg bg-canvas border border-line space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between text-fg">
                            <span className="font-semibold text-fg truncate max-w-[70%]">
                              {account.displayName}
                            </span>
                            {manages && (
                              <button
                                onClick={() => handleDisconnect(account.id, account.displayName)}
                                className="text-[11px] text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 font-semibold transition shrink-0"
                              >
                                Disconnect
                              </button>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 text-fg">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                              <span
                                className={
                                  isAccountVerified
                                    ? "text-emerald-700 dark:text-emerald-400 font-medium"
                                    : "text-amber-700 dark:text-amber-400 font-medium"
                                }
                              >
                                {!isAccountVerified
                                  ? account.verificationState === "PENDING_VERIFICATION"
                                    ? "Google is verifying it (3 to 5 business days)"
                                  : "Linked, not verified"
                                  : account.isLive
                                  ? "Connected and live"
                                  : "Demo account (sandbox)"}
                              </span>
                              {!isAccountVerified && canViewWalkthrough && (
                                <button
                                  type="button"
                                  onClick={() => openWalkthroughFor(ch.platform, "unverified_gbp")}
                                  className="text-[11px] text-amber-700 dark:text-amber-300 hover:text-fg underline font-semibold"
                                >
                                  Verify →
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-line flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-subtle">
                    {isPublishReady
                      ? "Ready to publish"
                      : isWaitingOnPlatform || connectedAccounts.length > 0
                      ? "Waiting on Google"
                      : "Not linked yet"}
                  </span>
                  {canViewWalkthrough && !isPublishReady && (
                    <button
                      type="button"
                      onClick={() => openWalkthroughFor(ch.platform, platProgress?.blockerReason)}
                      className="text-[11px] text-accent-fg hover:text-accent-fg font-semibold"
                    >
                      Setup guide
                    </button>
                  )}
                </div>
                {manages && (
                  <button
                    onClick={() => {
                      setSelectedChannel(ch.platform);
                      setIsConnectModalOpen(true);
                    }}
                    className="shrink-0 px-3 py-1.5 rounded-lg bg-accent-soft hover:bg-indigo-600 text-accent-fg hover:text-white border border-indigo-500/30 text-xs font-semibold transition"
                  >
                    {connectedAccounts.length > 0 ? "Connect another" : "Connect"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Connect Channel Modal */}
      {manages && isConnectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="relative w-full max-w-md max-h-[90dvh] overflow-y-auto p-4 sm:p-6 rounded-2xl bg-surface border border-line shadow-2xl">
            <button
              onClick={() => {
                setIsConnectModalOpen(false);
                setMetaAccessToken(null);
                setMetaPages([]);
              }}
              aria-label="Close connect channel modal"
              className="absolute top-4 right-4 text-muted hover:text-fg"
            >
              ✕
            </button>

            {metaPages.length > 0 ? (
              <>
                <h3 className="text-base font-bold text-fg mb-1">Choose a Facebook Page</h3>
                <p className="text-xs text-muted mb-4">
                  Your Facebook account manages {metaPages.length} Pages — pick the one to connect
                  (and its linked Instagram account, if any).
                </p>

                <div className="space-y-2">
                  {metaPages.map((page) => {
                    const alreadyConnected = socialAccounts.some(
                      (a) => a.platform === "facebook" && a.externalAccountId === page.id
                    );
                    return (
                      <button
                        key={page.id}
                        type="button"
                        onClick={() => connectMetaPage(metaAccessToken, page.id, selectedChannel)}
                        disabled={connectingPageId !== null}
                        className="w-full flex items-center justify-between px-4 py-3 rounded-lg bg-canvas border border-line hover:border-indigo-500/50 text-left transition disabled:opacity-60"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-fg">{page.name}</span>
                            {alreadyConnected && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                                <CheckIcon className="w-3 h-3" />
                                Connected
                              </span>
                            )}
                          </div>
                          {page.category && (
                            <div className="text-[11px] text-subtle">{page.category}</div>
                          )}
                        </div>
                        <span className="text-xs text-accent-fg font-semibold shrink-0">
                          {connectingPageId === page.id
                            ? "Connecting..."
                            : alreadyConnected
                            ? "Re-connect"
                            : "Connect →"}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setMetaAccessToken(null);
                    setMetaPages([]);
                  }}
                  className="mt-4 text-xs text-subtle hover:text-fg"
                >
                  ← Back
                </button>
              </>
            ) : (
              <>
                <h3 className="text-base font-bold text-fg mb-1">Connect a channel</h3>
                <p className="text-xs text-muted mb-4">
                  Give SteadyPost permission to post for you.
                </p>

                {selectedChannel === "gbp" ? (
                  <div className="mb-4 p-3 rounded-md bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 space-y-2">
                    <div className="font-semibold">
                      Google Business Profile requires a verified listing
                    </div>
                    <p className="text-[11px] text-fg">
                      Live Google Business Profile connection is pending Google API approval. Follow our
                      step-by-step walkthrough to verify your listing (takes 3–5 business days), or use
                      Sandbox mode below to test Local Posts immediately.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setIsConnectModalOpen(false);
                        openWalkthroughFor("gbp", "unverified_gbp");
                      }}
                      className="w-full py-2 px-3 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-800 dark:text-amber-200 font-semibold transition"
                    >
                      Open the Google verification guide
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleConnectWithMeta(selectedChannel)}
                    disabled={metaConnecting}
                    className="w-full mb-4 py-2.5 px-4 rounded-lg bg-[#1877F2] hover:bg-[#1567d6] text-white text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-60"
                  >
                    <FacebookIcon className="w-4 h-4" />
                    <span>
                      {metaConnecting ? "Waiting for Facebook..." : "Continue with Facebook"}
                    </span>
                  </button>
                )}

                <div className="flex items-center my-3 text-subtle text-xs">
                  <div className="flex-1 border-t border-line" />
                  <span className="px-3">or use sandbox mode</span>
                  <div className="flex-1 border-t border-line" />
                </div>

                <p className="text-[11px] text-subtle mb-3">
                  No live connection yet? Add a demo account by name. Posts to it are simulated, nothing goes out.
                </p>

                <form onSubmit={handleConnect} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-fg mb-1">Platform</label>
                    <select
                      value={selectedChannel}
                      onChange={(e) => setSelectedChannel(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                    >
                      <option value="instagram">Instagram</option>
                      <option value="facebook">Facebook Page</option>
                      <option value="twitter">X (Twitter)</option>
                      <option value="linkedin">LinkedIn</option>
                      <option value="gbp">Google Business Profile</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-fg mb-1">
                      Account handle or Page ID
                    </label>
                    <input
                      type="text"
                      required
                      value={accountHandle}
                      onChange={(e) => setAccountHandle(e.target.value)}
                      placeholder="@company_official or page_109238"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-fg mb-1">
                      Display name <span className="text-subtle font-normal">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Brand Main Page"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  {selectedChannel === "gbp" && (
                    <div className="p-3 rounded-md bg-amber-500/10 border border-amber-500/25 space-y-2">
                      <label className="block text-xs font-medium text-amber-800 dark:text-amber-200">
                        Listing status for the demo
                      </label>
                      <select
                        value={gbpVerificationState}
                        onChange={(e) => setGbpVerificationState(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
                      >
                        <option value="VERIFIED">Verified (ready to publish)</option>
                        <option value="PENDING_VERIFICATION">Being verified (3 to 5 business days)</option>
                        <option value="UNVERIFIED">Not verified</option>
                      </select>
                      <p className="text-[10px] text-muted leading-tight">
                        Note: Linking in sandbox mode creates a mock listing. In production with live Google OAuth,
                        reconnection will refresh and update the existing listing&apos;s verification status.
                      </p>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 rounded-lg gradient-brand text-white text-xs font-semibold hover:opacity-95 transition"
                  >
                    {loading ? "Adding…" : "Add demo account"}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* Setup Walkthrough Modal (#08, F27) */}
      <SetupWalkthroughModal
        isOpen={isWalkthroughOpen}
        onClose={() => setIsWalkthroughOpen(false)}
        initialPlatform={walkthroughPlatform}
        activeBlocker={activeBlocker}
        progressByPlatform={progressByPlatform}
        onProgressUpdated={handleProgressUpdated}
        canManage={manages}
        viewerRole={viewerRole}
        onRetryConnect={(plat) => {
          setIsWalkthroughOpen(false);
          if (plat) setSelectedChannel(plat);
          handleConnectWithMeta(plat || selectedChannel);
        }}
        onUseSandbox={(plat) => {
          setIsWalkthroughOpen(false);
          if (plat) setSelectedChannel(plat);
          setIsConnectModalOpen(true);
        }}
      />
    </div>
  );
}
