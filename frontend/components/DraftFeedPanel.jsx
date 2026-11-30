"use client";

import React, { useState } from "react";
import { FeedPostPreview } from "./FeedPostPreview";

const PREVIEWABLE_PLATFORMS = ["instagram", "facebook"];

// Old drafts may not record any platform; the editor treats those as targeting
// both, so the feed does too.
function draftPlatforms(draft) {
  return draft.platforms?.length > 0 ? draft.platforms : PREVIEWABLE_PLATFORMS;
}

function DraftFeedCard({ draft, platform, accountName, isActive, onOpen }) {
  const [mediaIndex, setMediaIndex] = useState(0);

  return (
    <div
      className={`rounded-md border p-4 space-y-3 ${
        isActive ? "bg-indigo-950/30 border-indigo-500/50" : "bg-slate-950 border-slate-800"
      }`}
    >
      <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-800">
        <span className="text-xs font-semibold text-slate-300 truncate">{draft.title}</span>
        {isActive ? (
          <span className="shrink-0 text-[11px] font-semibold text-indigo-300">Editing</span>
        ) : (
          <button
            onClick={() => onOpen(draft)}
            className="shrink-0 text-[11px] font-semibold text-indigo-400 hover:text-indigo-300"
          >
            Open in editor
          </button>
        )}
      </div>

      <FeedPostPreview
        platform={platform}
        accountName={accountName}
        body={draft.body}
        mediaUrls={draft.mediaUrls || []}
        mediaIndex={mediaIndex}
        onSelectMedia={setMediaIndex}
      />
    </div>
  );
}

export function DraftFeedPanel({ drafts, socialAccounts, activeDraftId, onOpenDraft }) {
  const [selectedPlatform, setSelectedPlatform] = useState(PREVIEWABLE_PLATFORMS[0]);

  const availablePlatforms = PREVIEWABLE_PLATFORMS.filter((p) =>
    drafts.some((d) => draftPlatforms(d).includes(p))
  );
  const platform = availablePlatforms.includes(selectedPlatform) ? selectedPlatform : availablePlatforms[0];
  const feed = platform ? drafts.filter((d) => draftPlatforms(d).includes(platform)) : [];
  const accountName = socialAccounts.find((a) => a.platform === platform)?.displayName;

  return (
    <div className="p-4 rounded-lg bg-slate-900/80 border border-slate-800 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Draft Feed View</span>
        <div className="flex items-center gap-1 p-0.5 rounded bg-slate-950 border border-slate-800">
          {availablePlatforms.map((plt) => (
            <button
              key={plt}
              onClick={() => setSelectedPlatform(plt)}
              className={`px-2.5 py-1 rounded text-[11px] font-semibold capitalize transition ${
                platform === plt ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {plt}
            </button>
          ))}
        </div>
      </div>

      {feed.length === 0 ? (
        <div className="rounded-md bg-slate-950 border border-slate-800 p-4 py-10 text-center text-xs text-slate-500">
          Saved drafts will appear here as feed posts.
        </div>
      ) : (
        <div className="space-y-3 max-h-[32rem] overflow-y-auto">
          {feed.map((draft) => (
            <DraftFeedCard
              key={draft._id}
              draft={draft}
              platform={platform}
              accountName={accountName}
              isActive={draft._id === activeDraftId}
              onOpen={onOpenDraft}
            />
          ))}
        </div>
      )}
    </div>
  );
}
