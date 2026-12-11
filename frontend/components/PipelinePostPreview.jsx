"use client";

import React, { useState } from "react";
import { FeedPostPreview } from "./FeedPostPreview";
import { draftContent, gbpPreview, normalizePlatformId } from "../lib/draftFeed";

/**
 * A post in the Publishing Pipeline, shown the way it will look in the
 * platform's feed (text and images), so the owner can see exactly what the
 * editor sent before approving it. Reuses the Saved Drafts Feed's preview.
 */
export function PipelinePostPreview({ post, accountName }) {
  const [mediaIndex, setMediaIndex] = useState(0);
  const { body, mediaUrls } = draftContent(post);
  const platform = normalizePlatformId(post.channel);

  return (
    <div className="max-w-md">
      <FeedPostPreview
        platform={platform}
        accountName={accountName}
        body={body}
        mediaUrls={mediaUrls}
        mediaIndex={mediaIndex}
        onSelectMedia={setMediaIndex}
        gbp={platform === "gbp" ? gbpPreview(post.aiMetadata?.gbpOptions) : null}
      />
    </div>
  );
}
