"use client";

import React from "react";
import { LayersIcon } from "./Icons";

export function isVideoUrl(url) {
  return url.startsWith("data:video");
}

function PostMedia({ url, alt, heightClass, mediaUrls, mediaIndex }) {
  return (
    <div className={`relative rounded-md overflow-hidden border border-slate-800 ${heightClass} bg-slate-900`}>
      {isVideoUrl(url) ? (
        <video src={url} controls className="w-full h-full object-cover" />
      ) : (
        <img src={url} alt={alt} className="w-full h-full object-cover" />
      )}
      {mediaUrls.length > 1 && (
        <span className="absolute top-2 right-2 flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 text-[10px] text-white">
          <LayersIcon className="w-3 h-3" />
          {mediaIndex + 1}/{mediaUrls.length}
        </span>
      )}
    </div>
  );
}

function MediaDots({ mediaUrls, mediaIndex, onSelectMedia }) {
  if (mediaUrls.length <= 1) return null;
  return (
    <div className="flex items-center gap-1.5">
      {mediaUrls.map((_, i) => (
        <button
          key={i}
          onClick={() => onSelectMedia(i)}
          className={`w-1.5 h-1.5 rounded-full ${i === mediaIndex ? "bg-indigo-400" : "bg-slate-700"}`}
          title={`Show media ${i + 1}`}
        />
      ))}
    </div>
  );
}

// A post rendered the way it would appear in the platform's feed. Shared by
// the Live Feed Preview (the post being edited) and the Draft Feed View (saved
// drafts) so the two always look the same.
export function FeedPostPreview({ platform, accountName, body, mediaUrls, mediaIndex, onSelectMedia }) {
  const activeMediaUrl = mediaUrls[mediaIndex] ?? mediaUrls[0];

  if (platform === "instagram") {
    return (
      <div className="space-y-3 font-sans">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-yellow-400 via-pink-500 to-purple-600 p-0.5">
              <div className="w-full h-full rounded-full bg-slate-950 flex items-center justify-center text-[10px] font-bold text-white">
                TP
              </div>
            </div>
            <span className="text-xs font-bold text-white">{accountName || "Connect an Instagram account"}</span>
          </div>
          <span className="text-slate-500">•••</span>
        </div>

        {activeMediaUrl ? (
          <PostMedia
            url={activeMediaUrl}
            alt="Instagram post"
            heightClass="max-h-64"
            mediaUrls={mediaUrls}
            mediaIndex={mediaIndex}
          />
        ) : (
          <div className="h-44 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center text-xs text-slate-500">
            Upload media for Instagram post
          </div>
        )}

        <MediaDots mediaUrls={mediaUrls} mediaIndex={mediaIndex} onSelectMedia={onSelectMedia} />

        <div className="space-y-1">
          <div className="flex items-center gap-3 text-sm text-slate-300">
            <span>❤️</span>
            <span>💬</span>
            <span>✈️</span>
          </div>
          <p className="text-xs text-slate-200 line-clamp-3">
            <strong className="text-white mr-1.5">{accountName || "your_account"}</strong>
            {body || "Your Instagram caption and hashtags..."}
          </p>
        </div>
      </div>
    );
  }

  if (platform === "facebook") {
    return (
      <div className="space-y-3 font-sans">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-blue-600 flex items-center justify-center text-white text-xs font-bold">
            TP
          </div>
          <div>
            <div className="text-xs font-bold text-white">{accountName || "Connect a Facebook Page"}</div>
            <span className="text-[10px] text-slate-500">Public · Just now</span>
          </div>
        </div>

        <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
          {body || "Your Facebook post copy..."}
        </p>

        {activeMediaUrl && (
          <PostMedia
            url={activeMediaUrl}
            alt="Facebook media"
            heightClass="max-h-56"
            mediaUrls={mediaUrls}
            mediaIndex={mediaIndex}
          />
        )}

        <MediaDots mediaUrls={mediaUrls} mediaIndex={mediaIndex} onSelectMedia={onSelectMedia} />

        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-2 border-t border-slate-800">
          <span>👍 86 · 💬 14 shares</span>
        </div>
      </div>
    );
  }

  return null;
}
