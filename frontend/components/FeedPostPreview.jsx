"use client";

import React from "react";
import { GoogleIcon, LayersIcon, LinkedInIcon, TwitterIcon } from "./Icons";
import { GBP_CTA_LABELS, initials, isVideoUrl, normalizePlatformId, platformLabel, safeMediaIndex } from "../lib/draftFeed";

export { isVideoUrl };

function PostMedia({ url, alt, heightClass, mediaCount, mediaIndex }) {
  return (
    <div className={`relative rounded-md overflow-hidden border border-slate-800 ${heightClass} bg-slate-900`}>
      {isVideoUrl(url) ? (
        <video src={url} controls className="w-full h-full object-cover" />
      ) : (
        <img src={url} alt={alt} className="w-full h-full object-cover" />
      )}
      {mediaCount > 1 && (
        <span className="absolute top-2 right-2 flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 text-[10px] text-white">
          <LayersIcon className="w-3 h-3" />
          {mediaIndex + 1}/{mediaCount}
        </span>
      )}
    </div>
  );
}

function MediaDots({ mediaCount, mediaIndex, onSelectMedia }) {
  if (mediaCount <= 1 || !onSelectMedia) return null;
  return (
    <div className="flex items-center">
      {Array.from({ length: mediaCount }, (_, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onSelectMedia(i)}
          className="p-1 rounded-full"
          title={`Show media ${i + 1}`}
          aria-label={`Show media ${i + 1} of ${mediaCount}`}
          aria-pressed={i === mediaIndex}
        >
          <span
            className={`block w-1.5 h-1.5 rounded-full ${i === mediaIndex ? "bg-indigo-400" : "bg-slate-700"}`}
          />
        </button>
      ))}
    </div>
  );
}

function Avatar({ accountName, className }) {
  return <div className={className}>{initials(accountName)}</div>;
}

// A post rendered the way it would appear in the platform's feed. Shared by
// the Draft Live Feed View (the post being edited) and the Saved Drafts Feed (saved
// drafts) so the two always look the same. `gbp` is the post's Google Business
// options, as gbpPreview() in lib/draftFeed gives them.
export function FeedPostPreview({
  platform: rawPlatform,
  accountName,
  body = "",
  mediaUrls = [],
  mediaIndex = 0,
  onSelectMedia,
  gbp = null,
}) {
  const platform = normalizePlatformId(rawPlatform);
  const media = Array.isArray(mediaUrls) ? mediaUrls : [];
  const index = safeMediaIndex(mediaIndex, media.length);
  const activeMediaUrl = media[index];
  const text = body || "";

  const mediaBlock = (alt, heightClass) =>
    activeMediaUrl && (
      <PostMedia url={activeMediaUrl} alt={alt} heightClass={heightClass} mediaCount={media.length} mediaIndex={index} />
    );
  const dots = <MediaDots mediaCount={media.length} mediaIndex={index} onSelectMedia={onSelectMedia} />;

  if (platform === "instagram") {
    return (
      <div className="space-y-3 font-sans">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-yellow-400 via-pink-500 to-purple-600 p-0.5">
              <Avatar
                accountName={accountName}
                className="w-full h-full rounded-full bg-slate-950 flex items-center justify-center text-[10px] font-bold text-white"
              />
            </div>
            <span className="text-xs font-bold text-white">{accountName || "Connect an Instagram account"}</span>
          </div>
          <span className="text-slate-500">•••</span>
        </div>

        {mediaBlock("Instagram post", "max-h-64") || (
          <div className="h-44 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center text-xs text-slate-500">
            Upload media for Instagram post
          </div>
        )}

        {dots}

        <div className="space-y-1">
          <div className="flex items-center gap-3 text-sm text-slate-300">
            <span>❤️</span>
            <span>💬</span>
            <span>✈️</span>
          </div>
          <p className="text-xs text-slate-200 line-clamp-3">
            <strong className="text-white mr-1.5">{accountName || "your_account"}</strong>
            {text || "Your Instagram caption and hashtags..."}
          </p>
        </div>
      </div>
    );
  }

  if (platform === "facebook") {
    return (
      <div className="space-y-3 font-sans">
        <div className="flex items-center gap-2.5">
          <Avatar
            accountName={accountName}
            className="w-9 h-9 rounded-full bg-blue-600 flex items-center justify-center text-white text-xs font-bold"
          />
          <div>
            <div className="text-xs font-bold text-white">{accountName || "Connect a Facebook Page"}</div>
            <span className="text-[10px] text-slate-500">Public · Just now</span>
          </div>
        </div>

        <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
          {text || "Your Facebook post copy..."}
        </p>

        {mediaBlock("Facebook media", "max-h-56")}
        {dots}

        <div className="flex items-center gap-6 text-[11px] text-slate-500 pt-2 border-t border-slate-800">
          <span>👍 Like</span>
          <span>💬 Comment</span>
          <span>↗ Share</span>
        </div>
      </div>
    );
  }

  if (platform === "twitter") {
    return (
      <div className="space-y-3 font-sans">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-sky-300">
              <TwitterIcon className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-white">{accountName || "Connect a Twitter / X Account"}</div>
              <span className="text-[10px] text-slate-500">Just now</span>
            </div>
          </div>
          <span className={`text-[10px] font-mono ${text.length > 280 ? "text-rose-400" : "text-slate-400"}`}>
            {text.length}/280
          </span>
        </div>

        <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
          {text || "Your X / Twitter post copy..."}
        </p>

        {mediaBlock("Twitter media", "max-h-52")}
        {dots}

        <div className="flex items-center gap-6 text-[11px] text-slate-500 pt-2 border-t border-slate-800">
          <span>💬</span>
          <span>🔁</span>
          <span>❤️</span>
        </div>
      </div>
    );
  }

  if (platform === "linkedin") {
    return (
      <div className="space-y-3 font-sans">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded bg-blue-500/20 border border-blue-500/40 flex items-center justify-center text-blue-300">
            <LinkedInIcon className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-white">{accountName || "Connect a LinkedIn Page"}</div>
            <span className="text-[10px] text-slate-500">Company Update · Just now</span>
          </div>
        </div>

        <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
          {text || "Your LinkedIn post copy..."}
        </p>

        {mediaBlock("LinkedIn media", "max-h-56")}
        {dots}

        <div className="flex items-center gap-6 text-[11px] text-slate-500 pt-2 border-t border-slate-800">
          <span>👍 Like</span>
          <span>💬 Comment</span>
          <span>🔁 Repost</span>
        </div>
      </div>
    );
  }

  if (platform === "gbp") {
    // Local posts carry one photo and no video.
    const photoUrl = media.find((url) => !isVideoUrl(url));
    const topicType = gbp?.topicType || "STANDARD";
    return (
      <div className="space-y-3 font-sans">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300">
              <GoogleIcon className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-white">{accountName || "Connect a Google Business location"}</div>
              <span className="text-[10px] text-slate-500">Google Search &amp; Maps · Local Post</span>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] font-bold text-amber-300">
            {topicType}
          </span>
        </div>

        {topicType === "ALERT" && (
          <div className="p-2 rounded bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-300 font-semibold">
            ⚠️ COVID-19 / Public Safety Advisory
          </div>
        )}

        {topicType === "EVENT" && (
          <div className="p-2.5 rounded bg-slate-950 border border-slate-800 space-y-1">
            <div className="text-xs font-bold text-white">📅 {gbp?.eventTitle || "Local Business Event"}</div>
            {(gbp?.startDate || gbp?.endDate) && (
              <div className="text-[10px] text-amber-300 font-medium">
                {[gbp.startDate && `Starts: ${gbp.startDate}`, gbp.endDate && `Ends: ${gbp.endDate}`]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </div>
        )}

        {topicType === "OFFER" && (
          <div className="p-2.5 rounded bg-amber-500/10 border border-amber-500/30 flex items-center justify-between text-xs">
            <div>
              <div className="font-bold text-amber-300">Special Promotion</div>
              {gbp?.couponCode && (
                <div className="text-[10px] text-slate-300 font-mono mt-0.5">
                  Promo Code: <strong className="text-white">{gbp.couponCode}</strong>
                </div>
              )}
            </div>
            {gbp?.redeemUrl && <span className="text-[10px] text-blue-400 font-medium underline">Redeem online</span>}
          </div>
        )}

        {photoUrl && (
          <div className="rounded-md overflow-hidden border border-slate-800 max-h-52 bg-slate-900">
            <img src={photoUrl} alt="GBP Local Post photo" className="w-full h-full object-cover" />
          </div>
        )}

        <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
          {text || "Your Google Business Profile local update, offer, or announcement..."}
        </p>

        {topicType === "OFFER" && gbp?.terms && <p className="text-[10px] text-slate-500 italic">*{gbp.terms}</p>}

        {gbp?.ctaAction && (
          <div className="pt-1">
            <span className="inline-flex items-center px-3 py-1.5 rounded bg-blue-600/20 border border-blue-500/40 text-blue-300 text-xs font-semibold">
              {GBP_CTA_LABELS[gbp.ctaAction] || gbp.ctaAction}
            </span>
          </div>
        )}
      </div>
    );
  }

  return null;
}

const DESTINATION_NOUNS = {
  instagram: ["Instagram account", "Instagram accounts"],
  facebook: ["Facebook Page", "Facebook Pages"],
  twitter: ["X account", "X accounts"],
  linkedin: ["LinkedIn Page", "LinkedIn Pages"],
  gbp: ["Google Business location", "Google Business locations"],
};

function destinationNoun(rawPlatform, count) {
  const platform = normalizePlatformId(rawPlatform);
  const [one, many] = DESTINATION_NOUNS[platform] || [`${platformLabel(platform)} account`, `${platformLabel(platform)} accounts`];
  return count === 1 ? one : many;
}

// Under a feed preview: every account on the platform that gets this same
// post. Shown only when there is more than one. With onSelect, each name
// switches the preview to that account; without it, the names are a list.
export function PreviewDestinations({ platform, accounts = [], activeId, onSelect }) {
  if (accounts.length < 2) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] text-slate-400">
        Same post goes to {accounts.length} {destinationNoun(platform, accounts.length)}:
      </p>
      <div className="flex flex-wrap gap-1.5">
        {accounts.map((account) => {
          const active = account.id === activeId;
          const className = `inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-medium ${
            active
              ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
              : "border-slate-800 bg-slate-950 text-slate-400"
          }`;
          const label = (
            <>
              {active && <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" aria-hidden="true" />}
              {account.displayName}
            </>
          );
          return onSelect ? (
            <button
              key={account.id}
              type="button"
              onClick={() => onSelect(account.id)}
              aria-pressed={active}
              title={`Preview as ${account.displayName}`}
              className={`${className} ${active ? "" : "hover:text-slate-200 hover:border-slate-700"}`}
            >
              {label}
            </button>
          ) : (
            <span key={account.id} className={className}>
              {label}
            </span>
          );
        })}
      </div>
    </div>
  );
}
