"use client";

import React, { useEffect, useRef, useState } from "react";
import { api } from "../lib/apiClient";
import {
  ASPECT_RATIOS,
  DEFAULT_VARIANT_COUNT,
  MAX_PROMPT_LENGTH,
  MIN_PROMPT_LENGTH,
  VARIANT_COUNTS,
  canAttach,
  createLabel,
  cssAspectRatio,
  defaultAspectRatio,
  describeImageError,
  MAX_IMAGE_ATTEMPTS,
  newVariantSlots,
  secondsLeft,
} from "../lib/aiImages";
import { CheckIcon, RefreshIcon, SparklesIcon, SpinnerIcon, XIcon } from "./Icons";

/**
 * AI images in the composer (F18, #09). Describe the image (or ask for a
 * suggestion from the caption), pick a shape and how many, and generate 1 to 4
 * variants one after another. Each can be attached to the post or made again.
 * The prompt passes the brand guardrails before any image is made.
 */
export function AiImagePanel({ caption, platforms, mediaUrls, maxMedia, onAttach, onClose, addToast }) {
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState(() => defaultAspectRatio(platforms));
  const [count, setCount] = useState(DEFAULT_VARIANT_COUNT);
  const [variants, setVariants] = useState([]);
  const [blocked, setBlocked] = useState(null);
  const [notice, setNotice] = useState(null);
  const [suggesting, setSuggesting] = useState(false);
  const [running, setRunning] = useState(false);
  const [watermarked, setWatermarked] = useState(false);
  const [providerLabel, setProviderLabel] = useState("");
  // Bumped to drop results from a round that was replaced or closed.
  const roundRef = useRef(0);
  const panelRef = useRef(null);
  const [now, setNow] = useState(() => Date.now());
  const waiting = variants.some((v) => v.status === "cooldown");

  // Ticks the countdown while an option waits for the free image service.
  useEffect(() => {
    if (!waiting) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [waiting]);

  // On opening, bring the panel into view and move keyboard focus to it, so
  // screen readers announce it and Tab goes on to its first field.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }, []);

  // The description box starts empty: the user writes their own, or asks for
  // a suggestion with "Suggest from caption".
  useEffect(() => {
    api.ai.images
      .providers()
      .then((res) => {
        const current = res.providers?.find((p) => p.provider === res.defaultProvider);
        setWatermarked(!!current?.watermarked);
        setProviderLabel(current?.label || "");
      })
      .catch(() => {});
    return () => {
      roundRef.current += 1;
    };
    // Only when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function suggest() {
    setSuggesting(true);
    try {
      const res = await api.ai.images.suggestPrompt({ caption: caption || "" });
      if (res.prompt) {
        setPrompt(res.prompt);
        setBlocked(null);
      } else {
        addToast("info", "Write a caption or fill in your business profile first, or describe the image yourself");
      }
    } catch (err) {
      addToast("error", err.response?.data?.error || "Couldn't suggest a description");
    } finally {
      setSuggesting(false);
    }
  }

  // `previous` is the option being made again, if any: when a remake fails or
  // is blocked, that option keeps its image and the other options stay.
  async function makeOne(round, key, previous = null) {
    const restore = (message) => {
      setVariants((prev) => prev.map((v) => (v.key === key ? { ...previous, key } : v)));
      setNotice(message);
    };
    for (let attempt = 1; attempt <= MAX_IMAGE_ATTEMPTS; attempt += 1) {
      setVariants((prev) => prev.map((v) => (v.key === key ? { ...v, status: "loading", error: null } : v)));
      try {
        const image = await api.ai.images.generate({ prompt: prompt.trim(), aspectRatio });
        if (roundRef.current !== round) return { stop: true };
        setWatermarked(!!image.watermarked);
        setVariants((prev) => prev.map((v) => (v.key === key ? { ...v, status: "done", image } : v)));
        return { stop: false };
      } catch (err) {
        if (roundRef.current !== round) return { stop: true };
        const info = describeImageError(err);
        if (info.blocked) {
          setBlocked(info);
          if (previous?.image) restore(null);
          else setVariants([]);
          return { stop: true };
        }
        // The free service only makes one image every so often: wait, then try again.
        if (info.retryAfterSeconds && attempt < MAX_IMAGE_ATTEMPTS) {
          const until = Date.now() + (info.retryAfterSeconds + 1) * 1000;
          setNow(Date.now());
          setVariants((prev) => prev.map((v) => (v.key === key ? { ...v, status: "cooldown", until } : v)));
          await new Promise((resolve) => setTimeout(resolve, until - Date.now()));
          if (roundRef.current !== round) return { stop: true };
          continue;
        }
        if (previous?.image) {
          restore(`Couldn't make that option again, so it keeps its image. ${info.message}`);
          return { stop: info.stop };
        }
        setVariants((prev) => prev.map((v) => (v.key === key ? { ...v, status: "error", error: info.message } : v)));
        if (info.stop) setNotice(info.message);
        return { stop: info.stop };
      }
    }
    return { stop: true };
  }

  async function generateAll() {
    if (prompt.trim().length < MIN_PROMPT_LENGTH) {
      return addToast("info", "Describe the image you want first");
    }
    const round = ++roundRef.current;
    const slots = newVariantSlots(count, round);
    setBlocked(null);
    setNotice(null);
    setVariants(slots);
    setRunning(true);
    // One after another: the free service only takes one request at a time.
    for (const slot of slots) {
      const { stop } = await makeOne(round, slot.key);
      if (stop) {
        if (roundRef.current === round) {
          setVariants((prev) => prev.filter((v) => v.status !== "waiting"));
        }
        break;
      }
    }
    if (roundRef.current === round) setRunning(false);
  }

  async function regenerate(key) {
    if (running || prompt.trim().length < MIN_PROMPT_LENGTH) return;
    const round = roundRef.current;
    const previous = variants.find((v) => v.key === key) || null;
    setNotice(null);
    setBlocked(null);
    setRunning(true);
    await makeOne(round, key, previous?.status === "done" ? previous : null);
    if (roundRef.current === round) setRunning(false);
  }

  function attach(image) {
    const check = canAttach(mediaUrls, image.url, maxMedia);
    if (!check.ok) {
      return addToast("info", check.reason === "full" ? `A post can have up to ${maxMedia} images or videos` : "That image is already on the post");
    }
    onAttach(image.url);
    addToast("success", "Image added to the post");
  }

  const ratioCss = cssAspectRatio(aspectRatio);
  // The shape, count and Create buttons wait for a description of the image.
  const ready = prompt.trim().length >= MIN_PROMPT_LENGTH;
  const full = mediaUrls.length >= maxMedia;

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-label="Create images with AI"
      className="mt-2 p-3 sm:p-4 rounded-xl bg-surface border border-line space-y-3 scroll-mt-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-fg">
            <SparklesIcon className="w-4 h-4 text-accent-fg" />
            Create images with AI
          </h3>
          <p className="text-[11px] text-muted mt-0.5">
            Describe the picture, then pick the one you like. Brand guardrails check the description first.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the image panel"
          className="p-1 rounded-md text-muted hover:text-fg hover:bg-canvas transition"
        >
          <XIcon className="w-4 h-4" />
        </button>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label htmlFor="ai-image-prompt" className="text-xs font-medium text-muted">
            Describe the image
          </label>
          <button
            type="button"
            onClick={suggest}
            disabled={suggesting}
            className="text-[11px] font-medium text-accent-fg hover:underline disabled:opacity-60"
          >
            {suggesting ? "Suggesting…" : "Suggest from caption"}
          </button>
        </div>
        <textarea
          id="ai-image-prompt"
          rows={3}
          maxLength={MAX_PROMPT_LENGTH}
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            setBlocked(null);
          }}
          placeholder="For example: a loaf of sourdough on a wooden table in morning light"
          className="w-full px-3 py-2 rounded-md bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500 leading-relaxed"
        />
        <div className="text-[10px] text-subtle text-right">
          {prompt.length}/{MAX_PROMPT_LENGTH}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <fieldset className="min-w-0" disabled={!ready || running} aria-describedby={ready ? undefined : "ai-image-needs-prompt"}>
          <legend className="text-xs font-medium text-muted mb-1">Shape</legend>
          <div className="flex flex-wrap gap-1.5">
            {ASPECT_RATIOS.map((r) => (
              <button
                key={r.value}
                type="button"
                title={r.hint}
                aria-pressed={aspectRatio === r.value}
                onClick={() => setAspectRatio(r.value)}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition ${
                  aspectRatio === r.value
                    ? "bg-accent-soft border-indigo-500/50 text-accent-fg"
                    : "bg-canvas border-line text-muted hover:text-fg"
                } disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:text-muted`}
              >
                {r.label} <span className="text-subtle">{r.value}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={!ready || running} aria-describedby={ready ? undefined : "ai-image-needs-prompt"}>
          <legend className="text-xs font-medium text-muted mb-1">How many</legend>
          <div className="flex gap-1.5">
            {VARIANT_COUNTS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={count === n}
                onClick={() => setCount(n)}
                className={`w-8 py-1 rounded-md border text-[11px] font-semibold transition ${
                  count === n
                    ? "bg-accent-soft border-indigo-500/50 text-accent-fg"
                    : "bg-canvas border-line text-muted hover:text-fg"
                } disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:text-muted`}
              >
                {n}
              </button>
            ))}
          </div>
        </fieldset>

        <button
          type="button"
          onClick={generateAll}
          disabled={running || !ready}
          aria-describedby={ready ? undefined : "ai-image-needs-prompt"}
          className="sm:ml-auto shrink-0 whitespace-nowrap flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {running ? <SpinnerIcon className="w-3.5 h-3.5 animate-spin" /> : <SparklesIcon className="w-3.5 h-3.5" />}
          {running ? "Creating…" : variants.length > 0 ? (count === 1 ? "Create new image" : "Create new set") : createLabel(count)}
        </button>
      </div>

      {!ready && (
        <p id="ai-image-needs-prompt" className="-mt-1 text-[11px] text-muted">
          Describe the image first, then pick a shape and how many.
        </p>
      )}

      {blocked && (
        <div role="alert" className="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-700 dark:text-rose-300 space-y-1">
          <p className="font-semibold">{blocked.message}</p>
          {blocked.reasons.map((r, i) => (
            <p key={i}>• {r}</p>
          ))}
          <p className="text-fg">Change the description and try again.</p>
        </div>
      )}

      {notice && (
        <p role="status" className="text-[11px] text-amber-700 dark:text-amber-300">
          {notice}
        </p>
      )}

      {variants.length > 0 && (
        <ul className={`grid gap-2 ${variants.length === 1 ? "grid-cols-1 max-w-xs" : "grid-cols-2"}`} aria-live="polite">
          {variants.map((v, i) => (
            <li key={v.key} className="rounded-lg bg-canvas border border-line overflow-hidden flex flex-col">
              <div className="relative w-full bg-surface-2" style={{ aspectRatio: v.image ? cssAspectRatio(v.image.aspectRatio) : ratioCss }}>
                {v.status === "done" && v.image ? (
                  <img src={v.image.url} alt={`Option ${i + 1}: ${v.image.prompt}`} className="absolute inset-0 w-full h-full object-cover" />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 text-center text-[11px] text-muted">
                    {v.status === "loading" && (
                      <>
                        <SpinnerIcon className="w-5 h-5 animate-spin text-accent-fg" />
                        <span>Creating option {i + 1}…</span>
                      </>
                    )}
                    {v.status === "waiting" && <span className="text-subtle">Waiting…</span>}
                    {v.status === "cooldown" && (
                      <>
                        <span className="text-lg font-semibold text-fg tabular-nums">{secondsLeft(v.until, now)}s</span>
                        <span>The free image service makes one image at a time. Option {i + 1} starts soon.</span>
                      </>
                    )}
                    {v.status === "error" && <span className="text-rose-700 dark:text-rose-300">{v.error}</span>}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 p-1.5">
                <button
                  type="button"
                  onClick={() => v.image && attach(v.image)}
                  disabled={v.status !== "done" || full || mediaUrls.includes(v.image?.url)}
                  className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckIcon className="w-3 h-3" />
                  {mediaUrls.includes(v.image?.url) ? "Added" : "Use this"}
                </button>
                <button
                  type="button"
                  onClick={() => regenerate(v.key)}
                  disabled={running || !ready || v.status === "waiting" || v.status === "loading" || v.status === "cooldown"}
                  aria-label={`Make option ${i + 1} again`}
                  title="Make this one again"
                  className="p-1.5 rounded border border-line text-muted hover:text-fg transition disabled:opacity-50"
                >
                  <RefreshIcon className="w-3 h-3" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="text-[10px] text-subtle">
        {full
          ? `This post already has ${maxMedia} images or videos. Remove one to add another.`
          : `${providerLabel ? `Images are made by ${providerLabel}. ` : ""}The approver sees the description each image came from.`}
        {watermarked && " Free images carry a small Pollinations mark."}
      </p>
    </section>
  );
}
