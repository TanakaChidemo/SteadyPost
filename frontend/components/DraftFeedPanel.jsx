"use client";

import React, { useState } from "react";
import { FeedPostPreview, PreviewDestinations } from "./FeedPostPreview";
import { draftContent, draftId, draftTargets, gbpPreview, platformLabel } from "../lib/draftFeed";
import { postSnippet, postThumb, postTime, visibleItems } from "../lib/postList";
import { PostListRow, RowBadge, SeeMore } from "./PostListRow";
import { PlatformIcon } from "./PlatformIcon";
import { TrashIcon } from "./Icons";

const LIST_LIMIT = 3;

/** The campaign a draft belongs to (#26), if any. */
function CampaignTag({ name }) {
  if (!name) return null;
  return (
    <RowBadge className="bg-indigo-500/10 text-accent-fg border-indigo-500/30 max-w-[110px] truncate">{name}</RowBadge>
  );
}

function GuardrailBadge({ guardrails }) {
  if (!guardrails || guardrails.passed) return null;
  return (
    <RowBadge
      className="bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
      title={`${guardrails.violations?.length || 1} brand guardrail issue(s) flagged`}
    >
      ⚠ Flagged
    </RowBadge>
  );
}

/** An open draft: how it looks on each platform it goes to, and what you can do with it. */
function DraftDetails({ draft, socialAccounts, isActive, onOpen, onDelete }) {
  const targets = draftTargets(draft, socialAccounts);
  const [platform, setPlatform] = useState(targets[0]?.platform || null);
  const [pickedAccountId, setPickedAccountId] = useState(null);
  const [mediaIndex, setMediaIndex] = useState(0);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const target = targets.find((t) => t.platform === platform) || targets[0];
  const accounts = target?.accounts || [];
  const shownAccount = accounts.find((a) => a.id === pickedAccountId) || target?.account;
  const { body, mediaUrls } = draftContent(draft);

  return (
    <>
      {targets.length > 1 && (
        <div className="flex flex-wrap items-center gap-1 p-0.5 rounded bg-surface border border-line w-fit">
          {targets.map((t) => (
            <button
              key={t.platform}
              type="button"
              onClick={() => {
                setPlatform(t.platform);
                setPickedAccountId(null);
              }}
              aria-pressed={target?.platform === t.platform}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition ${
                target?.platform === t.platform ? "bg-indigo-600 text-white" : "text-muted hover:text-fg"
              }`}
            >
              {platformLabel(t.platform)}
            </button>
          ))}
        </div>
      )}

      {target ? (
        <FeedPostPreview
          platform={target.platform}
          accountName={shownAccount?.displayName}
          body={body}
          mediaUrls={mediaUrls}
          mediaIndex={mediaIndex}
          onSelectMedia={setMediaIndex}
          gbp={target.platform === "gbp" ? gbpPreview(draft.aiMetadata?.gbpOptions) : null}
        />
      ) : (
        <p className="p-2.5 rounded bg-surface border border-line text-fg whitespace-pre-wrap">{body || "No text yet"}</p>
      )}

      {target && (
        <PreviewDestinations platform={target.platform} accounts={accounts} activeId={shownAccount?.id} onSelect={setPickedAccountId} />
      )}
      {!target && <p className="text-[11px] text-subtle">No destination picked yet. Open it in the editor to choose one.</p>}

      <div className="flex items-center justify-between gap-2 pt-1">
        {isActive ? (
          <span className="text-[11px] font-semibold text-accent-fg">Open in the editor</span>
        ) : (
          onOpen && (
            <button
              type="button"
              onClick={() => onOpen(draft)}
              className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition"
            >
              Open in editor
            </button>
          )
        )}
        {onDelete &&
          (confirmingDelete ? (
            <span className="flex items-center gap-1.5 text-[11px]">
              <span className="text-muted">Delete this draft?</span>
              <button
                type="button"
                onClick={() => onDelete(draft)}
                className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold"
              >
                Delete
              </button>
              <button type="button" onClick={() => setConfirmingDelete(false)} className="px-2 py-1 rounded text-muted hover:text-fg font-semibold">
                Keep
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold text-subtle hover:text-rose-600 dark:hover:text-rose-400"
            >
              <TrashIcon className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          ))}
      </div>
    </>
  );
}

/**
 * The business's saved drafts as a short list; a draft opens in place to show
 * the whole post. `canDelete(draft)` says whether this person may delete a
 * draft; `onDeleteDraft` deletes it. With `campaigns`, a dropdown filters by
 * campaign (`drafts` arrive already filtered) and rows show their campaign.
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
  const [openId, setOpenId] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const campaignNameById = Object.fromEntries(campaigns.map((c) => [c.id, c.name]));
  const deleteFor = (draft) => (onDeleteDraft && canDelete(draft) ? onDeleteDraft : undefined);
  const { shown, hidden } = visibleItems(drafts, LIST_LIMIT, showAll, openId ?? activeDraftId);

  return (
    <section className="p-3.5 rounded-2xl bg-surface border border-line space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg shrink-0">
          Saved drafts <span className="text-subtle font-medium">{drafts.length}</span>
        </h2>
        {campaigns.length > 0 && onCampaignFilterChange && (
          <select
            value={campaignFilter}
            onChange={(e) => onCampaignFilterChange(e.target.value)}
            className="px-2 py-1 rounded bg-canvas border border-line text-[11px] text-fg focus:outline-none focus:border-indigo-500 max-w-[170px]"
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
      </div>

      {drafts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-5 text-center text-xs text-subtle">
          {campaignFilter !== "all" ? "No drafts in this campaign." : "No drafts yet. Drafts saved by anyone on the team appear here."}
        </p>
      ) : (
        <div className="space-y-1">
          {shown.map((draft) => {
            const id = draftId(draft);
            const isActive = activeDraftId != null && id === activeDraftId;
            const targets = draftTargets(draft, socialAccounts);
            const meta = [draft.authorName, targets.map((t) => platformLabel(t.platform)).join(", "), postTime(draft)]
              .filter(Boolean)
              .join(" · ");
            return (
              <PostListRow
                key={id}
                id={`draft-${id}`}
                icon={<PlatformIcon platform={targets[0]?.platform || draft.channel} className="w-4 h-4" />}
                thumb={postThumb(draft)}
                snippet={postSnippet(draft)}
                badges={
                  <>
                    {isActive && <RowBadge className="bg-indigo-600 text-white border-indigo-600">Editing</RowBadge>}
                    <CampaignTag name={draft.campaignId && campaignNameById[draft.campaignId]} />
                    <GuardrailBadge guardrails={draft.aiMetadata?.guardrails} />
                  </>
                }
                meta={meta}
                open={openId === id}
                active={isActive}
                onToggle={() => setOpenId(openId === id ? null : id)}
              >
                <DraftDetails
                  draft={draft}
                  socialAccounts={socialAccounts}
                  isActive={isActive}
                  onOpen={onOpenDraft}
                  onDelete={deleteFor(draft)}
                />
              </PostListRow>
            );
          })}
          <SeeMore hidden={hidden} expanded={showAll} onToggle={() => setShowAll(!showAll)} />
        </div>
      )}
    </section>
  );
}
