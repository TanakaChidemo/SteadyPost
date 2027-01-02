const BaseAdapter = require("./BaseAdapter");
const { validateInstagramPost } = require("../../utils/instagramValidation");

const GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || "v20.0";
const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;
const DEFAULT_IG_POLL_INTERVAL_MS = 1500;
const DEFAULT_IG_MAX_POLL_ATTEMPTS = 10;

function parseDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl || "");
  if (!match) return null;
  const [, mimeType, base64] = match;
  return { mimeType, buffer: Buffer.from(base64, "base64") };
}

function graphFailure(message, body) {
  const err = new Error(message);
  err.graphError = body?.error || null;
  return err;
}

/** A plain explanation of why Meta wouldn't return a post's metrics. */
function metricsUnavailableReason(graphError, fallbackMessage, platform = "facebook") {
  const label = platform === "instagram" ? "Instagram" : "Facebook";
  const code = graphError?.code;
  const message = String(graphError?.message || "");
  if (code === 190) {
    return `The ${label} connection has expired. Reconnect it on the Social Accounts page.`;
  }
  if (code === 10 || code === 200 || /permission/i.test(message)) {
    const permissionMatch = message.match(/'([a-z0-9_]+)'/i);
    const permission = permissionMatch
      ? `the ${permissionMatch[1]} permission`
      : /pages_read_user_content/.test(message)
        ? "the pages_read_user_content permission"
        : /instagram_manage_insights/.test(message)
          ? "the instagram_manage_insights permission"
          : "more permissions";
    return `${label} won't share this post's metrics until the app has ${permission} (requested at sign-in, then approved in Meta's App Review).`;
  }
  return `${label} didn't return metrics: ${(message || fallbackMessage || "unknown error").slice(0, 200)}`;
}

class MetaAdapter extends BaseAdapter {
  constructor(platform = "facebook", { igPollIntervalMs = DEFAULT_IG_POLL_INTERVAL_MS, igMaxPollAttempts = DEFAULT_IG_MAX_POLL_ATTEMPTS } = {}) {
    super(platform);
    this.igPollIntervalMs = igPollIntervalMs;
    this.igMaxPollAttempts = igMaxPollAttempts;
  }

  _sleep(ms) {
    if (!ms || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  isLiveAccount(account) {
    return Boolean(
      process.env.META_APP_ID &&
      account &&
      account.accessToken &&
      account.externalAccountId &&
      !account.isMock
    );
  }

  async publish({ postId, content, mediaUrls = [], hashtags = [], account, platform }) {
    const targetPlatform = platform || this.platform;
    const isLive = this.isLiveAccount(account);

    if (!isLive) {
      this.logger.info({ targetPlatform, postId }, "Publishing via Meta Sandbox Simulator");
      return {
        platform: targetPlatform,
        externalId: `${targetPlatform}_post_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        simulated: true,
        publishedAt: new Date().toISOString(),
      };
    }

    if (targetPlatform === "facebook") {
      return this._publishFacebook({ account, content, mediaUrls, postId, hashtags });
    }

    if (targetPlatform === "instagram") {
      return this._publishInstagram({ account, content, mediaUrls, postId, hashtags });
    }

    throw new Error(`MetaAdapter does not support sub-platform: ${targetPlatform}`);
  }

  async _uploadFacebookPhoto({ account, mediaUrl, published, caption }) {
    const media = parseDataUrl(mediaUrl);
    let response;

    if (media) {
      const form = new FormData();
      form.append("access_token", account.accessToken);
      form.append("published", String(published));
      if (caption) form.append("caption", caption);
      form.append("source", new Blob([media.buffer], { type: media.mimeType }), "upload");
      response = await fetch(`${GRAPH_API_BASE}/${account.externalAccountId}/photos`, {
        method: "POST",
        body: form,
      });
    } else {
      response = await fetch(`${GRAPH_API_BASE}/${account.externalAccountId}/photos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: mediaUrl,
          published,
          ...(caption ? { caption } : {}),
          access_token: account.accessToken,
        }),
      });
    }

    const result = await response.json();
    if (!response.ok) {
      throw new Error(`Facebook photo upload failed: ${JSON.stringify(result)}`);
    }
    return result;
  }

  async _publishFacebook({ account, content, mediaUrls, postId, hashtags = [] }) {
    let finalContent = content || "";
    if (hashtags.length > 0) {
      const tagsString = hashtags
        .map((t) => (t.startsWith("#") ? t : `#${t}`))
        .join(" ");
      if (!finalContent.includes(tagsString)) {
        finalContent = `${finalContent}\n\n${tagsString}`.trim();
      }
    }

    let response;
    if (mediaUrls.length === 0) {
      response = await fetch(`${GRAPH_API_BASE}/${account.externalAccountId}/feed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: finalContent, access_token: account.accessToken }),
      });
    } else if (mediaUrls.length === 1) {
      const photo = await this._uploadFacebookPhoto({
        account,
        mediaUrl: mediaUrls[0],
        published: true,
        caption: finalContent,
      });
      return {
        platform: "facebook",
        externalId: photo.id || photo.post_id,
        raw: photo,
        publishedAt: new Date().toISOString(),
      };
    } else {
      const photos = await Promise.all(
        mediaUrls.map((mediaUrl) =>
          this._uploadFacebookPhoto({ account, mediaUrl, published: false })
        )
      );

      response = await fetch(`${GRAPH_API_BASE}/${account.externalAccountId}/feed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: finalContent,
          attached_media: photos.map((photo) => ({ media_fbid: photo.id })),
          access_token: account.accessToken,
        }),
      });
    }

    const result = await response.json();
    if (!response.ok) {
      throw new Error(`Facebook publish failed for post ${postId}: ${JSON.stringify(result)}`);
    }

    return {
      platform: "facebook",
      externalId: result.id || result.post_id,
      raw: result,
      publishedAt: new Date().toISOString(),
    };
  }

  async _createInstagramContainer({ igAccountId, payload, postId }) {
    const containerRes = await fetch(`${GRAPH_API_BASE}/${encodeURIComponent(igAccountId)}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const container = await containerRes.json();
    if (!containerRes.ok || !container?.id) {
      const reason = container?.error?.message || JSON.stringify(container);
      throw graphFailure(`Instagram container creation failed for post ${postId}: ${reason}`, container);
    }
    return container;
  }

  async _waitForInstagramContainer({ containerId, accessToken, postId }) {
    let lastStatus = "UNKNOWN";

    for (let attempt = 1; attempt <= this.igMaxPollAttempts; attempt += 1) {
      const statusUrl = `${GRAPH_API_BASE}/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`;
      const statusRes = await fetch(statusUrl);
      const statusData = await statusRes.json();

      if (!statusRes.ok) {
        const reason = statusData?.error?.message || JSON.stringify(statusData);
        throw graphFailure(`Instagram container status check failed for post ${postId}: ${reason}`, statusData);
      }

      const code = String(statusData.status_code || "").toUpperCase();
      lastStatus = code || "UNKNOWN";

      if (code === "FINISHED" || code === "PUBLISHED") {
        return statusData;
      }

      if (code === "ERROR" || code === "EXPIRED") {
        const detail = statusData.status ? `: ${statusData.status}` : "";
        throw new Error(`Instagram media processing failed (${code})${detail}`);
      }

      if (attempt < this.igMaxPollAttempts) {
        await this._sleep(this.igPollIntervalMs);
      }
    }

    throw new Error(
      `Instagram media container ${containerId} was not ready after ${this.igMaxPollAttempts} checks (last status: ${lastStatus}).`
    );
  }

  async _publishInstagram({ account, content, mediaUrls, postId, hashtags = [] }) {
    const validationErr = validateInstagramPost({ mediaUrls, isLive: true });
    if (validationErr) {
      throw new Error(validationErr);
    }

    let finalContent = content || "";
    if (hashtags.length > 0) {
      const tagsString = hashtags
        .map((t) => (t.startsWith("#") ? t : `#${t}`))
        .join(" ");
      if (!finalContent.includes(tagsString)) {
        finalContent = `${finalContent}\n\n${tagsString}`.trim();
      }
    }

    let creationId;
    const isCarousel = mediaUrls.length > 1;

    if (!isCarousel) {
      // Single-photo Instagram post
      const container = await this._createInstagramContainer({
        igAccountId: account.externalAccountId,
        postId,
        payload: {
          image_url: mediaUrls[0],
          caption: finalContent,
          access_token: account.accessToken,
        },
      });
      await this._waitForInstagramContainer({
        containerId: container.id,
        accessToken: account.accessToken,
        postId,
      });
      creationId = container.id;
    } else {
      // Multi-photo Instagram carousel: create child items, wait for each, then create parent container
      const childIds = [];
      for (const mediaUrl of mediaUrls) {
        const child = await this._createInstagramContainer({
          igAccountId: account.externalAccountId,
          postId,
          payload: {
            image_url: mediaUrl,
            is_carousel_item: true,
            access_token: account.accessToken,
          },
        });
        await this._waitForInstagramContainer({
          containerId: child.id,
          accessToken: account.accessToken,
          postId,
        });
        childIds.push(child.id);
      }

      const parent = await this._createInstagramContainer({
        igAccountId: account.externalAccountId,
        postId,
        payload: {
          media_type: "CAROUSEL",
          children: childIds,
          caption: finalContent,
          access_token: account.accessToken,
        },
      });
      await this._waitForInstagramContainer({
        containerId: parent.id,
        accessToken: account.accessToken,
        postId,
      });
      creationId = parent.id;
    }

    // Final step: publish ready container
    const publishRes = await fetch(
      `${GRAPH_API_BASE}/${encodeURIComponent(account.externalAccountId)}/media_publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          creation_id: creationId,
          access_token: account.accessToken,
        }),
      }
    );

    const published = await publishRes.json();
    if (!publishRes.ok || !published?.id) {
      const reason = published?.error?.message || JSON.stringify(published);
      throw graphFailure(`Instagram publish failed for post ${postId}: ${reason}`, published);
    }

    return {
      platform: "instagram",
      externalId: published.id,
      isCarousel,
      mediaCount: mediaUrls.length,
      raw: published,
      publishedAt: new Date().toISOString(),
    };
  }

  /**
   * A published Facebook or Instagram post's permalink.
   * - Facebook feed posts have `permalink_url`; single photos have `link`.
   * - Instagram media objects expose `permalink`.
   */
  async getPermalink({ externalPostId, account, platform }) {
    const targetPlatform = platform || this.platform;
    if (
      !["facebook", "instagram"].includes(targetPlatform) ||
      !externalPostId ||
      !this.isLiveAccount(account)
    ) {
      return null;
    }

    const fields = targetPlatform === "instagram" ? ["permalink"] : ["permalink_url", "link"];

    for (const field of fields) {
      const url = `${GRAPH_API_BASE}/${encodeURIComponent(externalPostId)}?fields=${field}&access_token=${encodeURIComponent(account.accessToken)}`;
      try {
        const res = await fetch(url);
        const data = await res.json();
        if (res.ok && typeof data[field] === "string" && data[field]) {
          return data[field];
        }
      } catch (err) {
        this.logger.warn(
          { err: err.message, externalPostId, field, platform: targetPlatform },
          "Meta permalink lookup failed"
        );
      }
    }
    return null;
  }

  async getMetrics({ externalPostId, account, platform }) {
    const targetPlatform = platform || this.platform;
    const isLive = this.isLiveAccount(account);

    if (!isLive || !externalPostId) {
      // Return simulated realistic metrics
      const base = Math.floor(Math.random() * 20) + 5;
      return {
        reach: base * 12 + Math.floor(Math.random() * 50),
        likes: base * 4 + Math.floor(Math.random() * 10),
        comments: Math.floor(base * 0.8) + 1,
        shares: Math.floor(base * 0.4),
        clicks: base * 2 + Math.floor(Math.random() * 8),
        simulated: true,
      };
    }

    try {
      if (targetPlatform === "facebook") {
        const url = `${GRAPH_API_BASE}/${externalPostId}?fields=shares,comments.summary(true),likes.summary(true),insights.metric(post_impressions,post_engaged_users)&access_token=${encodeURIComponent(account.accessToken)}`;
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok) {
          throw graphFailure(`Facebook metrics fetch failed: ${JSON.stringify(data)}`, data);
        }

        const likes = data.likes?.summary?.total_count || 0;
        const comments = data.comments?.summary?.total_count || 0;
        const shares = data.shares?.count || 0;
        let reach = 0;
        let clicks = 0;

        if (Array.isArray(data.insights?.data)) {
          for (const item of data.insights.data) {
            if (item.name === "post_impressions") {
              reach = item.values?.[0]?.value || 0;
            }
            if (item.name === "post_engaged_users") {
              clicks = item.values?.[0]?.value || 0;
            }
          }
        }

        return { reach, likes, comments, shares, clicks, raw: data, simulated: false };
      }

      if (targetPlatform === "instagram") {
        const url = `${GRAPH_API_BASE}/${encodeURIComponent(externalPostId)}?fields=like_count,comments_count&access_token=${encodeURIComponent(account.accessToken)}`;
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok) {
          throw graphFailure(`IG metrics fetch failed: ${JSON.stringify(data)}`, data);
        }

        const likes = typeof data.like_count === "number" ? data.like_count : 0;
        const comments = typeof data.comments_count === "number" ? data.comments_count : 0;

        // Try Instagram Insights for real reach & shares; leave as null (unavailable)
        // when not returned rather than fabricating estimates from likes/comments.
        let reach = null;
        let shares = null;
        let insightsRaw = null;
        try {
          const insightsUrl = `${GRAPH_API_BASE}/${encodeURIComponent(externalPostId)}/insights?metric=reach,shares&access_token=${encodeURIComponent(account.accessToken)}`;
          const insightsRes = await fetch(insightsUrl);
          const insightsData = await insightsRes.json();
          if (insightsRes.ok && Array.isArray(insightsData?.data)) {
            insightsRaw = insightsData;
            for (const item of insightsData.data) {
              const val = item?.values?.[0]?.value;
              if (typeof val === "number") {
                if (item.name === "reach") reach = val;
                if (item.name === "shares") shares = val;
              }
            }
          }
        } catch (insightsErr) {
          this.logger.debug(
            { err: insightsErr.message, externalPostId },
            "Instagram insights unavailable; keeping likes and comments only"
          );
        }

        return {
          reach,
          likes,
          comments,
          shares,
          clicks: null,
          raw: insightsRaw ? { media: data, insights: insightsRaw } : data,
          simulated: false,
        };
      }
    } catch (err) {
      this.logger.warn({ err: err.message, externalPostId, platform: targetPlatform }, "Failed to fetch live Meta metrics");
      return { unavailable: true, reason: metricsUnavailableReason(err.graphError, err.message, targetPlatform) };
    }

    return { unavailable: true, reason: `Metrics aren't supported for ${targetPlatform} yet.` };
  }
}

module.exports = MetaAdapter;
