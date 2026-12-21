"use client";

import React, { useEffect, useMemo, useState } from "react";
import { addMonths, format } from "date-fns";
import { api } from "../lib/apiClient";
import { ModelSelector } from "./ModelSelector";
import { SparklesIcon, PlusIcon, XIcon, SpinnerIcon, CalendarIcon } from "./Icons";

const CATEGORY_OPTIONS = [
  {
    id: "seasonal",
    label: "Seasonal & Local Events",
    desc: "Holidays, seasonal shifts, and neighborhood moments",
    badge: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  },
  {
    id: "promotion",
    label: "Promotions",
    desc: "Featured products, services, and seasonal spotlights",
    badge: "bg-indigo-500/10 text-accent-fg border-indigo-500/30",
  },
  {
    id: "offer",
    label: "Offers & Deals",
    desc: "Limited-time discounts, bundles, and booking perks",
    badge: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30",
  },
  {
    id: "testimonial",
    label: "Testimonials & Proof",
    desc: "Customer reviews, stories, and social proof",
    badge: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30",
  },
];

const CADENCE_OPTIONS = [
  { value: 3, label: "3 / week (~13 posts)" },
  { value: 4, label: "4 / week (~17 posts)" },
  { value: 5, label: "5 / week (~22 posts)" },
  { value: 7, label: "Daily (~30 posts)" },
];

export function MonthlyPlannerForm({
  channels,
  selectedChannels,
  toggleChannel,
  channelUsable,
  connectedPlatforms,
  tone,
  setTone,
  toneOptions,
  selectedModelProvider,
  setSelectedModelProvider,
  availableModels,
  nextProvider,
  setNextProvider,
  businessProfile,
  onOpenBusinessProfile,
  onPlanGenerated,
  addToast,
}) {
  const thisMonth = useMemo(() => format(new Date(), "yyyy-MM"), []);
  const nextMonth = useMemo(() => format(addMonths(new Date(), 1), "yyyy-MM"), []);

  const [month, setMonth] = useState(nextMonth);
  const [planName, setPlanName] = useState("");
  const [postsPerWeek, setPostsPerWeek] = useState(4);
  const [categories, setCategories] = useState(["seasonal", "promotion", "offer", "testimonial"]);
  const [notes, setNotes] = useState("");
  const [generating, setGenerating] = useState(false);

  // Suggested seasonal & local events fetched for the chosen month
  const [suggestedEvents, setSuggestedEvents] = useState([]);
  const [events, setEvents] = useState([]);
  const [eventTitle, setEventTitle] = useState("");
  const [eventDate, setEventDate] = useState("");

  // Promotions, Offers, Testimonials
  const [promotions, setPromotions] = useState([]);
  const [promoInput, setPromoInput] = useState("");

  const [offers, setOffers] = useState([]);
  const [offerTitle, setOfferTitle] = useState("");
  const [offerCode, setOfferCode] = useState("");

  const [testimonials, setTestimonials] = useState([]);
  const [quoteInput, setQuoteInput] = useState("");
  const [authorInput, setAuthorInput] = useState("");

  const monthBounds = useMemo(() => {
    const [y, m] = String(month || "").split("-").map(Number);
    if (!y || !m) return { min: undefined, max: undefined };
    const lastDay = new Date(y, m, 0).getDate();
    return {
      min: `${y}-${String(m).padStart(2, "0")}-01`,
      max: `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
    };
  }, [month]);

  useEffect(() => {
    setEvents((prev) => prev.filter((ev) => !ev.date || String(ev.date).startsWith(`${month}-`)));
    setEventDate((prev) => (prev && !prev.startsWith(`${month}-`) ? "" : prev));
  }, [month]);

  useEffect(() => {
    let active = true;
    api.campaigns
      .monthlySuggestions(month)
      .then((res) => {
        if (!active) return;
        setSuggestedEvents(res?.events || []);
      })
      .catch(() => {
        if (active) setSuggestedEvents([]);
      });
    return () => {
      active = false;
    };
  }, [month]);

  function toggleCategory(id) {
    setCategories((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) {
          addToast("info", "Keep at least one content category selected");
          return prev;
        }
        return prev.filter((c) => c !== id);
      }
      return [...prev, id];
    });
  }

  function toggleSuggestedEvent(ev) {
    setEvents((prev) => {
      const exists = prev.some((e) => e.title === ev.title && e.date === ev.date);
      if (exists) {
        return prev.filter((e) => !(e.title === ev.title && e.date === ev.date));
      }
      return [...prev, { title: ev.title, date: ev.date, notes: ev.notes || "" }];
    });
  }

  function addCustomEvent() {
    const title = eventTitle.trim();
    if (!title) return;
    setEvents((prev) => [...prev, { title, date: eventDate || null }]);
    setEventTitle("");
    setEventDate("");
  }

  function addPromotion() {
    const title = promoInput.trim();
    if (!title) return;
    setPromotions((prev) => [...prev, { title }]);
    setPromoInput("");
  }

  function addOffer() {
    const title = offerTitle.trim();
    if (!title) return;
    setOffers((prev) => [...prev, { title, codeOrCta: offerCode.trim() || undefined }]);
    setOfferTitle("");
    setOfferCode("");
  }

  function addTestimonial() {
    const quote = quoteInput.trim();
    if (!quote) return;
    setTestimonials((prev) => [...prev, { quote, author: authorInput.trim() || undefined }]);
    setQuoteInput("");
    setAuthorInput("");
  }

  async function handleGenerateMonthlyPlan(e) {
    e?.preventDefault();
    if (selectedChannels.length === 0) {
      return addToast("error", "Select at least one target channel");
    }

    setGenerating(true);
    try {
      const res = await api.campaigns.monthlyPlan({
        month,
        name: planName.trim() || undefined,
        channels: selectedChannels,
        postsPerWeek: Number(postsPerWeek) || 4,
        tone,
        categories,
        events,
        promotions,
        offers,
        testimonials,
        notes: notes.trim() || undefined,
        save: false,
        modelProvider: selectedModelProvider,
      });

      if (res.plan?.nextProvider) {
        setNextProvider(res.plan.nextProvider);
      }
      if (res.plan?.fallbackUsed && res.plan?.fallbackNotice) {
        addToast("info", res.plan.fallbackNotice);
      }
      onPlanGenerated(res.plan);
      addToast(
        "success",
        `Generated ${res.plan?.posts?.length || 0} posts for ${res.plan?.monthLabel || month}`
      );
    } catch (err) {
      addToast("error", err.response?.data?.error || err.message || "Failed to generate monthly plan");
    } finally {
      setGenerating(false);
    }
  }

  return (
    <form onSubmit={handleGenerateMonthlyPlan} className="p-4 rounded-2xl bg-surface border border-line space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-fg flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-accent-fg" />
            <span>Plan a month of content in one sitting</span>
          </h2>
          <p className="text-[11px] text-muted mt-0.5">
            Mix seasonal &amp; local events, promotions, offers, and customer testimonials — ready for your calendar.
          </p>
        </div>

        {businessProfile && (
          <button
            type="button"
            onClick={onOpenBusinessProfile}
            className="text-[11px] px-2.5 py-1 rounded bg-canvas border border-line text-fg hover:border-indigo-500/50 transition self-start"
          >
            {businessProfile.offer
              ? `Using your profile: ${businessProfile.businessType || "business"}`
              : "Set up your business profile →"}
          </button>
        )}
      </div>

      {/* Month & Cadence */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-semibold text-fg">Target month</label>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setMonth(thisMonth)}
                className={`text-[10px] px-1.5 py-0.5 rounded border ${
                  month === thisMonth
                    ? "bg-indigo-500/15 border-indigo-500/50 text-accent-fg"
                    : "bg-canvas border-line text-muted hover:text-fg"
                }`}
              >
                This month
              </button>
              <button
                type="button"
                onClick={() => setMonth(nextMonth)}
                className={`text-[10px] px-1.5 py-0.5 rounded border ${
                  month === nextMonth
                    ? "bg-indigo-500/15 border-indigo-500/50 text-accent-fg"
                    : "bg-canvas border-line text-muted hover:text-fg"
                }`}
              >
                Next month
              </button>
            </div>
          </div>
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            required
            className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-fg mb-1">Cadence</label>
          <select
            value={postsPerWeek}
            onChange={(e) => setPostsPerWeek(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
          >
            {CADENCE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-fg mb-1">Tone</label>
          <select
            value={tone}
            onChange={(e) => setTone(e.target.value)}
            className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
          >
            {toneOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Content Mix Categories */}
      <div className="space-y-2">
        <label className="block text-xs font-semibold text-fg">Content mix</label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {CATEGORY_OPTIONS.map((cat) => {
            const active = categories.includes(cat.id);
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => toggleCategory(cat.id)}
                className={`p-2.5 rounded-lg border text-left transition flex items-start justify-between gap-2 ${
                  active
                    ? "bg-indigo-500/10 border-indigo-500/50"
                    : "bg-canvas border-line opacity-65 hover:opacity-100"
                }`}
              >
                <div>
                  <div className="text-xs font-semibold text-fg">{cat.label}</div>
                  <div className="text-[11px] text-muted">{cat.desc}</div>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${
                    active ? cat.badge : "bg-surface text-subtle border-line"
                  }`}
                >
                  {active ? "Included" : "Off"}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Category-specific quick inputs */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {categories.includes("seasonal") && (
          <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
            <div className="text-xs font-semibold text-fg">Seasonal &amp; local events (optional)</div>
            {suggestedEvents.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {suggestedEvents.map((ev) => {
                  const selected = events.some((e) => e.title === ev.title && e.date === ev.date);
                  return (
                    <button
                      key={`${ev.title}_${ev.date}`}
                      type="button"
                      onClick={() => toggleSuggestedEvent(ev)}
                      className={`px-2 py-0.5 rounded-full border text-[11px] transition ${
                        selected
                          ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300 font-semibold"
                          : "bg-surface border-line text-muted hover:text-fg"
                      }`}
                    >
                      {selected ? "✓ " : "+ "}
                      {ev.title}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex gap-1.5">
              <input
                type="text"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="Add local event..."
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg"
              />
              <input
                type="date"
                value={eventDate}
                min={monthBounds.min}
                max={monthBounds.max}
                onChange={(e) => setEventDate(e.target.value)}
                className="px-2 py-1.5 rounded bg-surface border border-line text-xs text-fg"
              />
              <button
                type="button"
                onClick={addCustomEvent}
                className="px-2.5 py-1.5 rounded bg-surface-2 border border-line text-xs font-semibold text-fg hover:border-indigo-500/50"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </button>
            </div>
            {events.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {events.map((ev, i) => (
                  <span
                    key={`${ev.title}_${i}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface border border-line text-[11px] text-fg"
                  >
                    <span>
                      {ev.title}
                      {ev.date ? ` (${ev.date})` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEvents((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-subtle hover:text-rose-500"
                    >
                      <XIcon className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {categories.includes("promotion") && (
          <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
            <div className="text-xs font-semibold text-fg">Promotions to highlight (optional)</div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={promoInput}
                onChange={(e) => setPromoInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addPromotion();
                  }
                }}
                placeholder="e.g. New winter espresso flight"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg"
              />
              <button
                type="button"
                onClick={addPromotion}
                className="px-2.5 py-1.5 rounded bg-surface-2 border border-line text-xs font-semibold text-fg hover:border-indigo-500/50"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </button>
            </div>
            {promotions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {promotions.map((p, i) => (
                  <span
                    key={`${p.title}_${i}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface border border-line text-[11px] text-fg"
                  >
                    <span>{p.title}</span>
                    <button
                      type="button"
                      onClick={() => setPromotions((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-subtle hover:text-rose-500"
                    >
                      <XIcon className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {categories.includes("offer") && (
          <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
            <div className="text-xs font-semibold text-fg">Offers &amp; deals (optional)</div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={offerTitle}
                onChange={(e) => setOfferTitle(e.target.value)}
                placeholder="e.g. 20% off weekday mornings"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg"
              />
              <input
                type="text"
                value={offerCode}
                onChange={(e) => setOfferCode(e.target.value)}
                placeholder="Code / CTA"
                className="w-24 px-2 py-1.5 rounded bg-surface border border-line text-xs text-fg"
              />
              <button
                type="button"
                onClick={addOffer}
                className="px-2.5 py-1.5 rounded bg-surface-2 border border-line text-xs font-semibold text-fg hover:border-indigo-500/50"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </button>
            </div>
            {offers.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {offers.map((o, i) => (
                  <span
                    key={`${o.title}_${i}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface border border-line text-[11px] text-fg"
                  >
                    <span>
                      {o.title}
                      {o.codeOrCta ? ` · ${o.codeOrCta}` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOffers((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-subtle hover:text-rose-500"
                    >
                      <XIcon className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {categories.includes("testimonial") && (
          <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
            <div className="text-xs font-semibold text-fg">Customer testimonials (optional)</div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={quoteInput}
                onChange={(e) => setQuoteInput(e.target.value)}
                placeholder="Paste a customer review or quote..."
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-surface border border-line text-xs text-fg"
              />
              <input
                type="text"
                value={authorInput}
                onChange={(e) => setAuthorInput(e.target.value)}
                placeholder="Name"
                className="w-24 px-2 py-1.5 rounded bg-surface border border-line text-xs text-fg"
              />
              <button
                type="button"
                onClick={addTestimonial}
                className="px-2.5 py-1.5 rounded bg-surface-2 border border-line text-xs font-semibold text-fg hover:border-indigo-500/50"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </button>
            </div>
            {testimonials.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {testimonials.map((t, i) => (
                  <span
                    key={`${t.quote}_${i}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface border border-line text-[11px] text-fg max-w-full"
                  >
                    <span className="truncate">
                      &ldquo;{t.quote}&rdquo;{t.author ? ` — ${t.author}` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTestimonials((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-subtle hover:text-rose-500 shrink-0"
                    >
                      <XIcon className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Channels */}
      <div className="space-y-2">
        <label className="block text-xs font-semibold text-fg">Channels</label>
        <div className="flex flex-wrap gap-2">
          {[...channels]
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
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition ${
                    active
                      ? "bg-indigo-500/15 border-indigo-500/60 text-fg"
                      : usable
                      ? "bg-canvas border-line text-muted hover:text-fg"
                      : "bg-canvas/50 border-line/60 text-subtle opacity-75 hover:opacity-100"
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${ch.badge.split(" ")[0]}`} />
                  <span>{ch.label}</span>
                  {connected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" title="Connected" />
                  )}
                </button>
              );
            })}
        </div>
      </div>

      {/* Optional Plan Name + Notes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-fg mb-1">Plan name (optional)</label>
          <input
            type="text"
            value={planName}
            onChange={(e) => setPlanName(e.target.value)}
            placeholder={`e.g. ${month} Content Calendar`}
            className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-fg mb-1">Extra notes (optional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Focus on weekend foot traffic"
            className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-line">
        <ModelSelector
          selectedProvider={selectedModelProvider}
          onChange={setSelectedModelProvider}
          models={availableModels}
          nextProvider={nextProvider}
          compact
        />

        <button
          type="submit"
          disabled={generating}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold transition"
        >
          {generating ? (
            <>
              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
              <span>Planning month...</span>
            </>
          ) : (
            <>
              <SparklesIcon className="w-3.5 h-3.5" />
              <span>Generate Monthly Plan</span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}
