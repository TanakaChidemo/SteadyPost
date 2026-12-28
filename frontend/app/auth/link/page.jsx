"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAppStore } from "../../../lib/store";
import { api, clearTokens, setActiveWorkspaceId, setTokens } from "../../../lib/apiClient";
import { safeReturnPath } from "../../../lib/signInReturn";
import { SparklesIcon } from "../../../components/Icons";

/**
 * Where Telegram's Edit button lands (F11, #24.4): signs in with the single-use
 * token in the address's #fragment, then opens the draft it was made for.
 */
export default function SignInLinkPage() {
  const router = useRouter();
  const { authReady, user, setUser, fetchWorkspaces } = useAppStore();
  const ran = useRef(false);
  const [error, setError] = useState("");
  // Set when someone else is signed in here: they choose before being switched.
  const [pending, setPending] = useState(null);

  const open = useCallback(
    async (session) => {
      clearTokens();
      setTokens(session);
      setActiveWorkspaceId(session.workspaceId);
      setUser(session.user, session.accessToken, session.refreshToken);
      // The composer drops the draft it was asked for if the business changes after it opens.
      await fetchWorkspaces();
      router.replace(safeReturnPath(session.path) || "/dashboard");
    },
    [fetchWorkspaces, router, setUser]
  );

  useEffect(() => {
    if (!authReady || ran.current) return;
    ran.current = true;
    const token = window.location.hash.slice(1);
    // Out of the address bar and the browser's history.
    window.history.replaceState(null, "", window.location.pathname);
    if (!token) {
      setError("This link is incomplete.");
      return;
    }
    api.auth
      .signInWithLink(token)
      .then((session) => (user && user.id !== session.user.id ? setPending(session) : open(session)))
      .catch((err) => setError(err?.response?.data?.error || "We couldn't sign you in. Check your connection, then tap Edit in Telegram again."));
  }, [authReady, user, open]);

  return (
    <main className="min-h-screen bg-canvas flex items-center justify-center p-4">
      <div className="w-full max-w-md p-6 rounded-xl bg-surface border border-line space-y-4 text-center">
        <div className="w-10 h-10 mx-auto rounded-lg gradient-brand flex items-center justify-center">
          <SparklesIcon className="w-5 h-5 text-fg" />
        </div>
        {error ? (
          <>
            <h1 className="text-lg font-bold text-fg">This link can&apos;t be used</h1>
            <p className="text-xs text-muted">{error}</p>
            <Link href="/dashboard/content" className="block w-full px-4 py-2.5 rounded-lg gradient-brand text-sm font-semibold text-white">
              Go to Content Studio
            </Link>
          </>
        ) : pending ? (
          <>
            <h1 className="text-lg font-bold text-fg">Switch to {pending.user.name}?</h1>
            <p className="text-xs text-muted">
              You&apos;re signed in as {user?.name || "someone else"}. This link is for {pending.user.name}.
            </p>
            <button
              onClick={() => open(pending)}
              className="w-full px-4 py-2.5 rounded-lg gradient-brand text-sm font-semibold text-white"
            >
              Continue as {pending.user.name}
            </button>
            <Link href="/dashboard" className="block text-xs text-subtle hover:text-fg">
              Stay signed in as {user?.name || "you are"}
            </Link>
          </>
        ) : (
          <p className="text-xs text-subtle animate-pulse">Opening your draft...</p>
        )}
      </div>
    </main>
  );
}
