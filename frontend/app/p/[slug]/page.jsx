"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { api } from "../../../lib/apiClient";
import { CheckIcon, SendIcon, PhoneIcon, TelegramIcon, StoreIcon } from "../../../components/Icons";

function LandingPageInner() {
  const params = useParams();
  const searchParams = useSearchParams();
  const slug = Array.isArray(params?.slug) ? params.slug[0] : params?.slug;
  const isPreview = searchParams?.get("preview") === "1";

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // Form state
  const [type, setType] = useState("inquiry");
  const [contactName, setContactName] = useState("");
  const [contactMethod, setContactMethod] = useState("email");
  const [contactValue, setContactValue] = useState("");
  const [message, setMessage] = useState("");
  const [estimatedValue, setEstimatedValue] = useState("");
  // Honeypot field — left untouched by real visitors.
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitted, setSubmitted] = useState(null);
  const [showFallbackForm, setShowFallbackForm] = useState(false);
  const [actionBusy, setActionBusy] = useState(null);

  const clickTrackedRef = useRef(false);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    setLoading(true);
    setNotFound(false);

    api.publicSmartLinks
      .get(slug)
      .then((res) => {
        if (!active) return;
        setData(res);

        // If arrived directly (not via /l/:slug redirect or internal preview), record the click once.
        if (!clickTrackedRef.current && !isPreview && searchParams?.get("tracked") !== "1") {
          clickTrackedRef.current = true;
          api.publicSmartLinks.trackClick(slug).catch(() => {});
        }

        if (!isPreview && res.mode === "redirect" && res.redirectUrl && typeof window !== "undefined") {
          window.location.replace(res.redirectUrl);
        }
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug, searchParams, isPreview]);

  async function handleQuickAction(action) {
    if (!slug || actionBusy) return;
    if (isPreview) {
      const targetUrl = action === "telegram" ? data?.actions?.telegramUrl : data?.actions?.callUrl;
      if (targetUrl && typeof window !== "undefined") {
        if (action === "telegram") window.open(targetUrl, "_blank", "noopener,noreferrer");
        else window.location.href = targetUrl;
      }
      return;
    }
    setActionBusy(action);
    setSubmitError("");
    try {
      const res = await api.publicSmartLinks.trackAction(slug, { action, type });
      const targetUrl =
        res.redirectUrl || (action === "telegram" ? data?.actions?.telegramUrl : data?.actions?.callUrl);
      if (targetUrl && typeof window !== "undefined") {
        if (action === "telegram") {
          window.open(targetUrl, "_blank", "noopener,noreferrer");
        } else {
          window.location.href = targetUrl;
        }
      }
    } catch (err) {
      setSubmitError(err.response?.data?.error || "Could not open contact action. Please try the form below.");
      setShowFallbackForm(true);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!slug || submitting) return;
    if (isPreview) {
      setSubmitError("Preview mode — form submissions are disabled so test entries are not added to your leads inbox.");
      return;
    }
    setSubmitError("");
    setSubmitting(true);
    try {
      const payload = {
        contactName,
        contactMethod,
        contactValue,
        message,
        type,
        value: type === "order" && estimatedValue.trim() ? Number(estimatedValue) : null,
        formToken: data?.formToken || "",
        website: honeypot,
      };
      const res = await api.publicSmartLinks.submit(slug, payload);
      setSubmitted(res);
    } catch (err) {
      setSubmitError(err.response?.data?.error || err.message || "Could not send your request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl bg-surface border border-line p-8 space-y-4 animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-surface-2" />
            <div className="space-y-2 flex-1">
              <div className="h-4 w-40 rounded bg-surface-2" />
              <div className="h-3 w-28 rounded bg-surface-2" />
            </div>
          </div>
          <div className="h-32 rounded-xl bg-surface-2" />
          <div className="h-10 rounded-xl bg-surface-2" />
        </div>
      </div>
    );
  }

  if (notFound || !data) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-8 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-full bg-surface-2 border border-line flex items-center justify-center text-muted">
            <StoreIcon className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-fg">This link is no longer active</h1>
          <p className="text-sm text-muted">
            The post link you followed may have expired or been disabled by the business.
          </p>
        </div>
      </div>
    );
  }

  if (data.mode === "redirect" && data.redirectUrl) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-8 text-center space-y-4">
          <h1 className="text-lg font-bold text-fg">Taking you to {data.business?.name}…</h1>
          <p className="text-sm text-muted">If you aren&apos;t redirected automatically, use the button below.</p>
          <a
            href={data.redirectUrl}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl gradient-brand text-white text-sm font-semibold"
          >
            Continue ↗
          </a>
        </div>
      </div>
    );
  }

  const locationLine = [data.business?.location?.city, data.business?.location?.region, data.business?.location?.country]
    .filter(Boolean)
    .join(", ");
  const hasTelegram = Boolean(data.actions?.telegramUrl);
  const hasCall = Boolean(data.actions?.callUrl);
  const isQuickActionPrimary =
    (data.mode === "telegram" && hasTelegram) || (data.mode === "call" && hasCall);
  const showForm = !isQuickActionPrimary || showFallbackForm;
  const headingText =
    data.ctaLabel ||
    (data.mode === "telegram"
      ? "Message us on Telegram"
      : data.mode === "call"
        ? "Call us directly"
        : "Send an inquiry or order request");

  const contactPlaceholder =
    contactMethod === "email"
      ? "you@example.com"
      : contactMethod === "telegram"
        ? "@your_telegram"
        : "+1 555 010 1234";

  return (
    <div className="min-h-screen bg-canvas text-fg py-8 px-4 sm:py-12">
      <main className="mx-auto w-full max-w-lg space-y-5">
        {isPreview && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200 text-center font-medium">
            Preview mode — clicks, Telegram/call taps, and form submissions are not recorded.
          </div>
        )}
        {/* Business header */}
        <header className="rounded-2xl bg-surface border border-line p-5 flex items-center gap-3.5 shadow-sm">
          {data.business?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.business.logoUrl}
              alt={data.business.name}
              className="w-12 h-12 rounded-xl object-cover border border-line shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-xl gradient-brand text-white font-bold text-lg flex items-center justify-center shrink-0">
              {(data.business?.name || "S").slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-base sm:text-lg font-bold text-fg truncate">{data.business?.name}</h1>
            {(data.business?.businessType || locationLine) && (
              <p className="text-xs text-muted truncate">
                {[data.business?.businessType, locationLine].filter(Boolean).join(" · ")}
              </p>
            )}
            {data.business?.websiteUrl && (
              <a
                href={data.business.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-accent-fg hover:underline"
              >
                Visit website ↗
              </a>
            )}
          </div>
        </header>

        {/* Post summary card */}
        {(data.post?.body || data.post?.mediaUrls?.length > 0) && (
          <section className="rounded-2xl bg-surface border border-line overflow-hidden shadow-sm">
            {data.post.mediaUrls?.[0] && (
              <div className="bg-canvas border-b border-line max-h-80 overflow-hidden flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={data.post.mediaUrls[0]}
                  alt={data.post.title || "Post visual"}
                  className="w-full max-h-80 object-cover"
                />
              </div>
            )}
            <div className="p-5 space-y-1.5">
              {data.post.title && data.post.title !== "Untitled Post" && (
                <h2 className="text-sm font-semibold text-fg">{data.post.title}</h2>
              )}
              {data.post.body && (
                <p className="text-sm text-muted whitespace-pre-line leading-relaxed">{data.post.body}</p>
              )}
            </div>
          </section>
        )}

        {/* Conversion module */}
        <section className="rounded-2xl bg-surface border border-line p-5 sm:p-6 shadow-sm space-y-4">
          <div>
            <h2 className="text-base font-bold text-fg">{headingText}</h2>
            {data.business?.offer && (
              <p className="mt-1 text-xs text-muted">{data.business.offer}</p>
            )}
          </div>

          {/* Primary click-to-Telegram / click-to-call buttons */}
          {(hasTelegram || hasCall) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {hasTelegram && (
                <button
                  type="button"
                  disabled={Boolean(actionBusy)}
                  onClick={() => handleQuickAction("telegram")}
                  className={`flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition ${
                    data.mode === "telegram"
                      ? "bg-sky-500 hover:bg-sky-600 text-white shadow-sm"
                      : "bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 border border-sky-500/30"
                  } ${!hasCall ? "sm:col-span-2" : ""} disabled:opacity-60`}
                >
                  <TelegramIcon className="w-4 h-4 shrink-0" />
                  <span>{actionBusy === "telegram" ? "Opening Telegram…" : "Message on Telegram"}</span>
                </button>
              )}
              {hasCall && (
                <button
                  type="button"
                  disabled={Boolean(actionBusy)}
                  onClick={() => handleQuickAction("call")}
                  className={`flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition ${
                    data.mode === "call"
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                      : "bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                  } ${!hasTelegram ? "sm:col-span-2" : ""} disabled:opacity-60`}
                >
                  <PhoneIcon className="w-4 h-4 shrink-0" />
                  <span>{actionBusy === "call" ? "Starting call…" : `Call ${data.actions.phone}`}</span>
                </button>
              )}
            </div>
          )}

          {isQuickActionPrimary && !showFallbackForm && (
            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => setShowFallbackForm(true)}
                className="text-xs font-medium text-accent-fg hover:underline"
              >
                Or send a quick message using the form instead
              </button>
            </div>
          )}

          {submitted ? (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-5 text-center space-y-2">
              <div className="w-10 h-10 mx-auto rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                <CheckIcon className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-bold text-fg">
                {submitted.type === "order" ? "Order request sent!" : "Inquiry sent!"}
              </h3>
              <p className="text-xs text-muted">{submitted.message}</p>
            </div>
          ) : (
            showForm && (
              <form onSubmit={handleSubmit} className="space-y-3.5 pt-1">
                {submitError && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                    {submitError}
                  </div>
                )}

                {/* Inquiry vs Order toggle */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-canvas border border-line">
                  {[
                    { id: "inquiry", label: "Send Inquiry" },
                    { id: "order", label: "Place Order" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setType(opt.id)}
                      className={`py-2 rounded-lg text-xs font-semibold transition ${
                        type === opt.id ? "bg-indigo-600 text-white shadow-sm" : "text-muted hover:text-fg"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div>
                  <label htmlFor="sp-name" className="block text-xs font-medium text-fg mb-1">
                    Your name *
                  </label>
                  <input
                    id="sp-name"
                    type="text"
                    required
                    maxLength={120}
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label htmlFor="sp-method" className="block text-xs font-medium text-fg mb-1">
                      Contact via *
                    </label>
                    <select
                      id="sp-method"
                      value={contactMethod}
                      onChange={(e) => setContactMethod(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-canvas border border-line text-sm text-fg focus:outline-none focus:border-indigo-500"
                    >
                      <option value="email">Email</option>
                      <option value="phone">Phone</option>
                      <option value="telegram">Telegram</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="sp-contact" className="block text-xs font-medium text-fg mb-1">
                      {contactMethod === "email"
                        ? "Email address *"
                        : contactMethod === "telegram"
                          ? "Telegram username *"
                          : "Phone number *"}
                    </label>
                    <input
                      id="sp-contact"
                      type={contactMethod === "email" ? "email" : "text"}
                      required
                      maxLength={254}
                      value={contactValue}
                      onChange={(e) => setContactValue(e.target.value)}
                      placeholder={contactPlaceholder}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="sp-message" className="block text-xs font-medium text-fg mb-1">
                    {type === "order" ? "What would you like to order?" : "How can we help?"}
                  </label>
                  <textarea
                    id="sp-message"
                    rows={3}
                    maxLength={2000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={
                      type === "order"
                        ? "Item, quantity, preferred date or delivery details…"
                        : "Tell us what you're looking for or ask a question…"
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500 resize-none"
                  />
                </div>

                {type === "order" && (
                  <div>
                    <label htmlFor="sp-value" className="block text-xs font-medium text-fg mb-1">
                      Estimated budget / order value (optional)
                    </label>
                    <input
                      id="sp-value"
                      type="number"
                      min="0"
                      step="0.01"
                      value={estimatedValue}
                      onChange={(e) => setEstimatedValue(e.target.value)}
                      placeholder="e.g. 50"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-canvas border border-line text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                )}

                {/* Honeypot input hidden from human visitors */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="sp-website">Website</label>
                  <input
                    id="sp-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 px-4 rounded-xl gradient-brand text-white text-sm font-semibold shadow-sm hover:opacity-95 disabled:opacity-60 transition flex items-center justify-center gap-2"
                >
                  <SendIcon className="w-4 h-4" />
                  <span>
                    {submitting
                      ? "Sending…"
                      : type === "order"
                        ? "Submit order request"
                        : "Send inquiry"}
                  </span>
                </button>
              </form>
            )
          )}
        </section>

        <footer className="text-center text-[11px] text-subtle">
          Powered by SteadyPost · Your details go directly to {data.business?.name}.
        </footer>
      </main>
    </div>
  );
}

export default function PublicSmartLinkPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-canvas flex items-center justify-center p-6 text-xs text-muted">
          Loading…
        </div>
      }
    >
      <LandingPageInner />
    </Suspense>
  );
}
