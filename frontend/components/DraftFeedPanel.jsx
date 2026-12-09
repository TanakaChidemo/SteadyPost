"use client";

import React, { useState } from "react";
import { FeedPostPreview, PreviewDestinations } from "./FeedPostPreview";
import { draftContent, draftId, draftsWithoutFeed, feedFor, feedPlatforms, gbpPreview, platformLabel } from "../lib/draftFeed";
import { TrashIcon } from "./Icons";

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

function DraftFeedCard({ draft, platform, account, accounts, isActive, onOpen, onDelete, campaignName }) {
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
            <CampaignTag name={campaignName} />
            <GuardrailBadge guardrails={draft.aiMetadata?.guardrails} />
          </div>
          {draft.authorName && <div className="text-[10px] text-slate-500 truncate mt-0.5">{draft.authorName}</div>}
        </div>
        <DraftActions draft={draft} isActive={isActive} onOpen={onOpen} onDelete={onDelete} />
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

/** The campaign a draft belongs to (#26), if any. */
function CampaignTag({ name }) {
  if (!name) return null;
  return (
    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[9px] font-semibold shrink-0 max-w-[110px] truncate">
      {name}
    </span>
  );
}

/** "Open in editor" (or "Editing") and, when allowed, delete. */
function DraftActions({ draft, isActive, onOpen, onDelete }) {
  return (
    <div className="shrink-0 flex items-center gap-2">
      {isActive ? (
        <span className="text-[11px] font-semibold text-indigo-300">Editing</span>
      ) : (
        onOpen && (
          <button
            type="button"
            onClick={() => onOpen(draft)}
            className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300"
          >
            Open in editor
          </button>
        )
      )}
      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(draft)}
          className="text-slate-500 hover:text-rose-400 p-0.5"
          title="Delete draft"
          aria-label="Delete draft"
        >
          <TrashIcon className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

/**
 * The saved drafts, shown as posts in each platform's feed. `canDelete(draft)`
 * says whether this person may delete a draft; `onDeleteDraft` deletes it.
 * With `campaigns`, a dropdown filters by campaign (`drafts` arrive already
 * filtered) and each draft shows its campaign's name.
 */
export function DraftFeedPanel({
  drafts = [],
  socialAccounts = [],
  activeDraftId,
  onOpenDraft,
  onDeleteDraft,
  canDelete = () => false,
  campaigns = [],
  campaignFilter = "all",
  onCampaignFilterChange,
}) {
  const campaignNameById = Object.fromEntries(campaigns.map((c) => [c.id, c.name]));
  const campaignName = (draft) => (draft.campaignId && campaignNameById[draft.campaignId]) || null;
  const [selectedPlatform, setSelectedPlatform] = useState(null);

  const availablePlatforms = feedPlatforms(drafts, socialAccounts);
  const platform = availablePlatforms.includes(selectedPlatform) ? selectedPlatform : availablePlatforms[0];
  const feed = platform ? feedFor(platform, drafts, socialAccounts) : [];
  const unplaced = draftsWithoutFeed(drafts, socialAccounts);
  const deleteFor = (draft) => (onDeleteDraft && canDelete(draft) ? onDeleteDraft : undefined);

  return (
    <div className="p-4 rounded-lg bg-slate-900/80 border border-slate-800 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider shrink-0">
          Saved Drafts Feed ({drafts.length})
        </span>
        {campaigns.length > 0 && onCampaignFilterChange && (
          <select
            value={campaignFilter}
            onChange={(e) => onCampaignFilterChange(e.target.value)}
            className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-[11px] text-slate-300 focus:outline-none focus:border-indigo-500 max-w-[170px]"
            title="Filter by campaign"
            aria-label="Filter drafts by campaign"
          >
            <option value="all">All campaigns</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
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

      {drafts.length === 0 ? (
        <div className="rounded-md bg-slate-950 border border-slate-800 p-4 py-10 text-center text-xs text-slate-500">
          {campaignFilter !== "all"
            ? "No drafts in this campaign."
            : "No drafts yet. Drafts saved by anyone on the team appear here as feed posts."}
        </div>
      ) : feed.length === 0 ? null : (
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
              onDelete={deleteFor(draft)}
              campaignName={campaignName(draft)}
            />
          ))}
        </div>
      )}

      {unplaced.length > 0 && (
        <div className="space-y-2">
          <span className="block text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
            Not in a feed (no destination picked)
          </span>
          {unplaced.map((draft) => (
            <div
              key={draftId(draft)}
              className={`p-3 rounded-md border flex items-center justify-between gap-2 ${
                activeDraftId != null && draftId(draft) === activeDraftId
                  ? "bg-indigo-950/30 border-indigo-500/50"
                  : "bg-slate-950 border-slate-800"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-300 truncate">
                    {draftContent(draft).title || "Untitled post"}
                  </span>
                  <CampaignTag name={campaignName(draft)} />
                  <GuardrailBadge guardrails={draft.aiMetadata?.guardrails} />
                </div>
                <div className="text-[10px] text-slate-500 truncate mt-0.5">
                  {draft.authorName && <span className="text-slate-400">{draft.authorName} · </span>}
                  {draftContent(draft).body}
                </div>
              </div>
              <DraftActions
                draft={draft}
                isActive={activeDraftId != null && draftId(draft) === activeDraftId}
                onOpen={onOpenDraft}
                onDelete={deleteFor(draft)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
