"use client";

import React, { useState } from "react";
import { FeedPostPreview, PreviewDestinations } from "./FeedPostPreview";
import { draftContent, draftId, feedFor, feedPlatforms, gbpPreview, platformLabel } from "../lib/draftFeed";

function GuardrailBadge({ guardrails }) {
  if (!guardrails) return null;
  return (
    <span
      className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
        guardrails.passed
          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
          : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
      }`}
      title={
        guardrails.passed
          ? `Guardrails passed (${guardrails.score}/100)`
          : `${guardrails.violations?.length || 1} guardrail violation(s) flagged`
      }
    >
      {guardrails.passed ? "✓ Safe" : "⚠️ Flagged"}
    </span>
  );
}

function DraftFeedCard({ draft, platform, account, accounts, isActive, onOpen }) {
  const [mediaIndex, setMediaIndex] = useState(0);
  // The destination picked under the card; the draft's first one until then.
  const [pickedAccountId, setPickedAccountId] = useState(null);
  const shownAccount = accounts.find((a) => a.id === pickedAccountId) || account;
  const { title, body, mediaUrls } = draftContent(draft);

  return (
    <div
      className={`rounded-md border p-4 space-y-3 ${
        isActive ? "bg-indigo-950/30 border-indigo-500/50" : "bg-slate-950 border-slate-800"
      }`}
    >
      <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-300 truncate">{title}</span>
            <GuardrailBadge guardrails={draft.aiMetadata?.guardrails} />
          </div>
          {draft.authorName && <div className="text-[10px] text-slate-500 truncate mt-0.5">{draft.authorName}</div>}
        </div>
        {isActive ? (
          <span className="shrink-0 text-[11px] font-semibold text-indigo-300">Editing</span>
        ) : (
          onOpen && (
            <button
              type="button"
              onClick={() => onOpen(draft)}
              className="shrink-0 text-[11px] font-semibold text-indigo-400 hover:text-indigo-300"
            >
              Open in editor
            </button>
          )
        )}
      </div>

      <FeedPostPreview
        platform={platform}
        accountName={shownAccount?.displayName}
        body={body}
        mediaUrls={mediaUrls}
        mediaIndex={mediaIndex}
        onSelectMedia={setMediaIndex}
        gbp={platform === "gbp" ? gbpPreview(draft.aiMetadata?.gbpOptions) : null}
      />

      <PreviewDestinations
        platform={platform}
        accounts={accounts}
        activeId={shownAccount?.id}
        onSelect={setPickedAccountId}
      />
    </div>
  );
}

export function DraftFeedPanel({ drafts = [], socialAccounts = [], activeDraftId, onOpenDraft }) {
  const [selectedPlatform, setSelectedPlatform] = useState(null);

  const availablePlatforms = feedPlatforms(drafts, socialAccounts);
  const platform = availablePlatforms.includes(selectedPlatform) ? selectedPlatform : availablePlatforms[0];
  const feed = platform ? feedFor(platform, drafts, socialAccounts) : [];

  return (
    <div className="p-4 rounded-lg bg-slate-900/80 border border-slate-800 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider shrink-0">Saved Drafts Feed</span>
        {availablePlatforms.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 p-0.5 rounded bg-slate-950 border border-slate-800">
            {availablePlatforms.map((plt) => (
              <button
                key={plt}
                type="button"
                onClick={() => setSelectedPlatform(plt)}
                aria-pressed={platform === plt}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                  platform === plt ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {platformLabel(plt)}
              </button>
            ))}
          </div>
        )}
      </div>

      {feed.length === 0 ? (
        <div className="rounded-md bg-slate-950 border border-slate-800 p-4 py-10 text-center text-xs text-slate-500">
          Saved drafts will appear here as feed posts.
        </div>
      ) : (
        <div className="space-y-3 max-h-[32rem] overflow-y-auto">
          {feed.map(({ draft, account, accounts }) => (
            <DraftFeedCard
              key={draftId(draft)}
              draft={draft}
              platform={platform}
              account={account}
              accounts={accounts || []}
              isActive={activeDraftId != null && draftId(draft) === activeDraftId}
              onOpen={onOpenDraft}
            />
          ))}
        </div>
      )}
    </div>
  );
}
