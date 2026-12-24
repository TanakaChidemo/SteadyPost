"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "../lib/store";
import { api } from "../lib/apiClient";
import { telegramView, telegramHandle } from "../lib/telegram";
import { TelegramIcon, CheckIcon, SpinnerIcon } from "./Icons";

const POLL_MS = 3000;

/**
 * Connects the signed-in person's Telegram, where SteadyPost sends opportunity
 * alerts (F11, #24.1). It's per person, not per business: one chat gets the
 * alerts for every business they're on, each message naming the business.
 */
export function TelegramAlertsCard() {
  const { authReady, user, addToast } = useAppStore();
  const userId = user?.id || null;
  const [status, setStatus] = useState(null);
  const [pendingLink, setPendingLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Answers that arrive after the signed-in person changed are dropped.
  const requestFor = useRef(null);

  const refresh = useCallback(async () => {
    const forUser = requestFor.current;
    try {
      const next = await api.telegram.status();
      if (requestFor.current === forUser) setStatus(next);
    } catch {
      // A hiccup while polling keeps what's shown; failing the first time offers a retry.
      if (requestFor.current === forUser) setStatus((s) => (s && !s.failed ? s : { failed: true }));
    }
  }, []);

  // Start over whenever the signed-in person changes, once sign-in has settled.
  useEffect(() => {
    requestFor.current = userId;
    setStatus(null);
    setPendingLink(null);
    setConfirmingDisconnect(false);
    if (authReady && userId) refresh();
  }, [authReady, userId, refresh]);

  async function retry() {
    setStatus(null);
    await refresh();
  }

  const view = telegramView(status, pendingLink, now);

  // While a link is out, check every few seconds and when the person comes back to this tab.
  useEffect(() => {
    if (view.kind !== "waiting") return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      refresh();
    }, POLL_MS);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [view.kind, refresh]);

  useEffect(() => {
    if (pendingLink && status?.linked) {
      setPendingLink(null);
      addToast("success", "Telegram connected");
    }
  }, [pendingLink, status?.linked, addToast]);

  async function connect() {
    setBusy(true);
    try {
      setPendingLink(await api.telegram.startLink());
      setNow(Date.now());
    } catch (err) {
      addToast("error", err.response?.data?.error || "Couldn't start connecting Telegram");
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      setStatus(await api.telegram.unlink());
      setConfirmingDisconnect(false);
      addToast("success", "Telegram disconnected");
    } catch (err) {
      addToast("error", err.response?.data?.error || "Couldn't disconnect Telegram");
    } finally {
      setBusy(false);
    }
  }

  if (!authReady || !user) return null;

  return (
    <section className="p-4 rounded-2xl bg-surface border border-line flex flex-col sm:flex-row sm:items-center gap-4">
      <div className="flex items-start gap-3 min-w-0 flex-1">
        <span className="shrink-0 p-2 rounded-xl border text-sky-600 dark:text-sky-400 border-sky-500/30 bg-sky-500/10">
          <TelegramIcon className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-fg">Telegram alerts</h2>
          <p className="mt-0.5 text-xs text-muted">
            {view.kind === "linked" ? (
              <>
                Connected to {telegramHandle(view.username)}. SteadyPost messages you there when there&apos;s
                something worth posting, for every business you&apos;re on.
              </>
            ) : view.kind === "error" ? (
              "Couldn't check your Telegram connection."
            ) : view.kind === "unavailable" ? (
              "Telegram alerts aren't set up on this server yet."
            ) : view.kind === "waiting" ? (
              "Open Telegram and press Start. This link works for 10 minutes, once."
            ) : (
              <>
                Get a message when there&apos;s something worth posting, with a draft ready to approve. Just for you,
                across all your businesses.
                {view.expired && " The last link ran out: get a new one."}
              </>
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {view.kind === "loading" && <SpinnerIcon className="w-4 h-4 animate-spin text-subtle" />}

        {view.kind === "error" && (
          <button
            type="button"
            onClick={retry}
            className="px-3 py-2 rounded-lg bg-surface border border-line hover:border-subtle text-xs font-semibold text-fg transition"
          >
            Try again
          </button>
        )}

        {view.kind === "unlinked" && (
          <button
            type="button"
            onClick={connect}
            disabled={busy}
            className="px-4 py-2 rounded-lg gradient-brand text-white text-xs font-semibold hover:opacity-95 transition disabled:opacity-60"
          >
            Connect Telegram
          </button>
        )}

        {view.kind === "waiting" && (
          <>
            <span className="flex items-center gap-1.5 text-xs text-subtle">
              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
              Waiting
            </span>
            <button
              type="button"
              onClick={() => setPendingLink(null)}
              className="px-3 py-2 rounded-lg bg-surface border border-line hover:border-subtle text-xs font-semibold text-fg transition"
            >
              Cancel
            </button>
            <a
              href={view.url}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2 rounded-lg gradient-brand text-white text-xs font-semibold hover:opacity-95 transition"
            >
              Open Telegram
            </a>
          </>
        )}

        {view.kind === "linked" && !confirmingDisconnect && (
          <>
            <span className="flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckIcon className="w-4 h-4" />
              Connected
            </span>
            <button
              type="button"
              onClick={() => setConfirmingDisconnect(true)}
              className="px-3 py-2 rounded-lg bg-surface border border-line hover:border-subtle text-xs font-semibold text-fg transition"
            >
              Disconnect
            </button>
          </>
        )}

        {view.kind === "linked" && confirmingDisconnect && (
          <>
            <span className="text-xs text-muted">Stop Telegram alerts?</span>
            <button
              type="button"
              onClick={() => setConfirmingDisconnect(false)}
              disabled={busy}
              className="px-3 py-2 rounded-lg bg-surface border border-line hover:border-subtle text-xs font-semibold text-fg transition"
            >
              Keep
            </button>
            <button
              type="button"
              onClick={disconnect}
              disabled={busy}
              className="px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition disabled:opacity-60"
            >
              Disconnect
            </button>
          </>
        )}
      </div>
    </section>
  );
}
