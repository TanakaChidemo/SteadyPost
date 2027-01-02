import axios from "axios";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000/api/v1";

// Reading a website can take the server two 8-second attempts (a sleeping site
// is retried once after it wakes), so the browser waits longer than usual.
const WEBSITE_READ_TIMEOUT_MS = 25000;

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
  timeout: 10000,
});

export function getAccessToken() {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("accessToken");
}

export function getRefreshToken() {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("refreshToken");
}

export function setTokens({ accessToken, refreshToken } = {}) {
  if (typeof window === "undefined") return;
  if (accessToken) window.localStorage.setItem("accessToken", accessToken);
  if (refreshToken) window.localStorage.setItem("refreshToken", refreshToken);
}

export function getActiveWorkspaceId() {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("activeWorkspaceId");
}

export function setActiveWorkspaceId(workspaceId) {
  if (typeof window === "undefined") return;
  if (workspaceId) {
    window.localStorage.setItem("activeWorkspaceId", workspaceId);
  } else {
    window.localStorage.removeItem("activeWorkspaceId");
  }
}

export function clearTokens() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem("accessToken");
  window.localStorage.removeItem("refreshToken");
  window.localStorage.removeItem("activeWorkspaceId");
}

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // A request may name its workspace (e.g. a retry for a profile that's no
  // longer the active one); otherwise it's the active workspace.
  const workspaceId = getActiveWorkspaceId();
  if (workspaceId && !config.headers["X-Workspace-Id"]) {
    config.headers["X-Workspace-Id"] = workspaceId;
  }
  return config;
});

// Access tokens expire after 15 minutes (see backend JWT_ACCESS_EXPIRY). Rather
// than let every request 401 once that happens, transparently swap in a fresh
// access token via the refresh token and retry — only falling back to
// "session-expired" (dispatched for AuthHydrator to catch) when the refresh
// token itself is missing or no longer valid.
let refreshPromise = null;

function refreshAccessToken() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    return Promise.reject(new Error("No refresh token available"));
  }

  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${API_BASE_URL}/auth/refresh`, { refreshToken })
      .then((res) => {
        setTokens({ accessToken: res.data.accessToken });
        return res.data.accessToken;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    // If backend is not running, provide graceful structured error
    if (!error.response) {
      return Promise.reject(new Error("Network connection to backend server failed"));
    }

    const { config, response } = error;
    const isAuthEndpoint = /\/auth\/(login|register|refresh)$/.test(config?.url || "");

    if (response.status === 401 && config && !config._retry && !isAuthEndpoint) {
      // No refresh token on hand means the user was never logged in (or is
      // already fully logged out) — behave exactly as before, no refresh
      // attempt and no session-expired noise.
      if (!getRefreshToken()) {
        return Promise.reject(error);
      }

      config._retry = true;
      try {
        const newAccessToken = await refreshAccessToken();
        config.headers = { ...config.headers, Authorization: `Bearer ${newAccessToken}` };
        return apiClient(config);
      } catch (refreshErr) {
        clearTokens();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("steadypost:session-expired"));
        }
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  }
);

export const api = {
  auth: {
    login: (data) => apiClient.post("/auth/login", data).then((r) => r.data),
    register: (data) => apiClient.post("/auth/register", data).then((r) => r.data),
    me: () => apiClient.get("/auth/me").then((r) => r.data),
    // A single-use link from Telegram (F11, #24.4).
    signInWithLink: (token) => apiClient.post("/auth/sign-in-link", { token }).then((r) => r.data),
    // accessToken here is the User Access Token the Facebook JS SDK hands
    // back from FB.login() with a Business Login config_id — not our own JWT.
    listMetaPages: (accessToken) =>
      apiClient.post("/auth/oauth/meta/pages", { accessToken }).then((r) => r.data),
    connectMetaPage: (accessToken, pageId, targetPlatform) =>
      apiClient
        .post("/auth/oauth/meta/connect", { accessToken, pageId, targetPlatform })
        .then((r) => r.data),
  },
  content: {
    list: () => apiClient.get("/content").then((r) => r.data.items || []),
    getById: (id) => apiClient.get(`/content/${id}`).then((r) => r.data),
    create: (data) => apiClient.post("/content", data).then((r) => r.data),
    update: (id, data) => apiClient.put(`/content/${id}`, data).then((r) => r.data),
    delete: (id) => apiClient.delete(`/content/${id}`),
    createMediaUploadUrls: (files) =>
      apiClient
        .post("/content/media/upload-url", { files })
        .then((r) => r.data),
    uploadMediaFiles: async (files) => {
      const descriptors = files.map((file) => ({
        filename: file.name || "upload",
        contentType: file.type || "application/octet-stream",
        size: file.size,
      }));
      const { uploads = [], provider } = await apiClient
        .post("/content/media/upload-url", { files: descriptors })
        .then((r) => r.data);

      await Promise.all(
        uploads.map(async (upload, idx) => {
          const file = files[idx];
          const putRes = await fetch(upload.uploadUrl, {
            method: "PUT",
            headers: upload.headers || { "Content-Type": upload.contentType },
            body: file,
          });
          if (!putRes.ok) {
            throw new Error(`Direct media upload failed (${putRes.status})`);
          }
        })
      );

      return {
        mediaUrls: uploads.map((u) => u.publicUrl),
        count: uploads.length,
        provider,
      };
    },
    uploadMedia: (formData) =>
      apiClient.post("/content/media", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      }).then((r) => r.data),
  },
  publish: {
    now: (data) => apiClient.post("/publish/now", data).then((r) => r.data),
    getStatus: (id) => apiClient.get(`/publish/status/${id}`).then((r) => r.data),
    // Publish jobs run async on the backend (202 publishing/scheduled -> published/failed).
    // Poll status instead of trusting the 202 response so real failures surface to the user.
    // Scheduled posts (delay > 0) return immediately with status === "scheduled".
    waitForResult: async (postId, { intervalMs = 800, timeoutMs = 12000 } = {}) => {
      const start = Date.now();
      let last = null;
      while (Date.now() - start < timeoutMs) {
        last = await apiClient.get(`/publish/status/${postId}`).then((r) => r.data);
        if (last.status !== "publishing") return last;
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
      return last || { id: postId, status: "timeout", errorMessage: "Timed out waiting for publish result" };
    },
  },
  // Telegram alerts (F11, #24.1): linked per person, for every business they're on.
  telegram: {
    status: () => apiClient.get("/telegram/status").then((r) => r.data),
    startLink: () => apiClient.post("/telegram/link").then((r) => r.data),
    unlink: () => apiClient.delete("/telegram/link").then((r) => r.data),
  },
  socialAccounts: {
    list: () => apiClient.get("/social-accounts").then((r) => r.data.items || []),
    link: (data) => apiClient.post("/social-accounts", data).then((r) => r.data),
    unlink: (id) => apiClient.delete(`/social-accounts/${id}`),
  },
  workspaces: {
    list: () => apiClient.get("/workspaces").then((r) => r.data.items || []),
    current: () => apiClient.get("/workspaces/current").then((r) => r.data),
    create: (data) => apiClient.post("/workspaces", data).then((r) => r.data),
    switch: (id) => apiClient.post(`/workspaces/switch/${id}`).then((r) => r.data),
    archiveCurrent: () => apiClient.post("/workspaces/current/archive").then((r) => r.data),
    // { members, invitations }; invitations only for whoever manages the team.
    team: () => apiClient.get("/workspaces/current/members").then((r) => r.data),
    createInvite: (role, label) =>
      apiClient.post("/workspaces/current/invitations", { role, label }).then((r) => r.data),
    cancelInvite: (id) => apiClient.delete(`/workspaces/current/invitations/${id}`),
    changeRole: (memberId, role) =>
      apiClient.patch(`/workspaces/current/members/${memberId}`, { role }).then((r) => r.data),
    removeMember: (memberId) => apiClient.delete(`/workspaces/current/members/${memberId}`),
    leave: () => apiClient.post("/workspaces/current/leave").then((r) => r.data),
    previewInvite: (token) =>
      apiClient.get(`/workspaces/invitations/${encodeURIComponent(token)}`).then((r) => r.data),
    acceptInvite: (token) => apiClient.post("/workspaces/invitations/accept", { token }).then((r) => r.data),
  },
  businessProfile: {
    get: () => apiClient.get("/business-profile/profile").then((r) => r.data),
    update: (data) => apiClient.put("/business-profile/profile", data).then((r) => r.data),
    getNotifications: () => apiClient.get("/business-profile/notifications").then((r) => r.data),
    updateNotifications: (data) => apiClient.put("/business-profile/notifications", data).then((r) => r.data),
  },
  posts: {
    list: ({ status, campaignId } = {}) =>
      apiClient.get("/posts", { params: { status, campaignId } }).then((r) => r.data.items || []),
    // Counts by status and the next scheduled posts, for the dashboard.
    summary: () => apiClient.get("/posts/summary").then((r) => r.data),
    getById: (id) => apiClient.get(`/posts/${id}`).then((r) => r.data),
    create: (data) => apiClient.post("/posts", data).then((r) => r.data),
    update: (id, data) => apiClient.put(`/posts/${id}`, data).then((r) => r.data),
    delete: (id) => apiClient.delete(`/posts/${id}`),
    getTopPerforming: ({ limit = 10, channel, metric = "engagement" } = {}) =>
      apiClient.get("/posts/top-performing", { params: { limit, channel, metric } }).then((r) => r.data),
    generateVariants: (data) => apiClient.post("/posts/generate-variants", data).then((r) => r.data),
    repurposePost: (id, data) => apiClient.post(`/posts/${id}/repurpose`, data).then((r) => r.data),
    batchCreate: (posts) => apiClient.post("/posts/batch-create", { posts }).then((r) => r.data.items || []),
    submitApproval: (id, data = {}) => apiClient.post(`/posts/${id}/submit-approval`, data).then((r) => r.data),
    approve: (id, data = {}) => apiClient.post(`/posts/${id}/approve`, data).then((r) => r.data),
    requestChanges: (id, data = {}) => apiClient.post(`/posts/${id}/request-changes`, data).then((r) => r.data),
    reject: (id, data = {}) => apiClient.post(`/posts/${id}/reject`, data).then((r) => r.data),
    publishNow: (id, data = {}) => apiClient.post(`/posts/${id}/publish-now`, data).then((r) => r.data),
    publishApproved: (data = {}) => apiClient.post("/posts/publish-approved", data).then((r) => r.data),
    getMetrics: (id) => apiClient.get(`/posts/${id}/metrics`).then((r) => r.data),
    // A published post as it appears on its platform (#29).
    live: (id) => apiClient.get(`/posts/${id}/live`).then((r) => r.data),
    refreshMetrics: (id) => apiClient.post(`/posts/${id}/metrics/refresh`).then((r) => r.data),
  },
  website: {
    // Reads a site without saving anything (used before a workspace exists).
    preview: (url) =>
      apiClient.post("/website/preview", { url }, { timeout: WEBSITE_READ_TIMEOUT_MS }).then((r) => r.data),
    // Reads the site and saves it as the workspace's connection (the active
    // one unless `workspaceId` is given).
    connect: (url, workspaceId) =>
      apiClient
        .put(
          "/website/connection",
          { url },
          {
            timeout: WEBSITE_READ_TIMEOUT_MS,
            headers: workspaceId ? { "X-Workspace-Id": workspaceId } : undefined,
          }
        )
        .then((r) => r.data),
    // The saved connection, or null when the workspace has none.
    getConnection: () =>
      apiClient
        .get("/website/connection")
        .then((r) => r.data)
        .catch((err) => {
          if (err.response?.status === 404) return null;
          throw err;
        }),
  },
  ai: {
    getModels: () => apiClient.get("/ai/models").then((r) => r.data),
    generateCaption: (data) => apiClient.post("/ai/generate-caption", data).then((r) => r.data),
    suggestHashtags: (data) => apiClient.post("/ai/suggest-hashtags", data).then((r) => r.data),
    repurpose: (data) => apiClient.post("/ai/repurpose", data).then((r) => r.data),
    generateVariants: (data) => apiClient.post("/posts/generate-variants", data).then((r) => r.data),
    // F18: AI images in the composer. One image per generate call; the free
    // service can take a while, so it gets a longer timeout.
    images: {
      providers: () => apiClient.get("/ai/images/providers").then((r) => r.data),
      suggestPrompt: (data) => apiClient.post("/ai/images/suggest-prompt", data).then((r) => r.data),
      generate: (data) => apiClient.post("/ai/images/generate", data, { timeout: 90000 }).then((r) => r.data),
    },
  },
  guardrails: {
    checkDraft: (data) => apiClient.post("/guardrails/check-draft", data).then((r) => r.data),
    checkTrend: (data) => apiClient.post("/guardrails/check-trend", data).then((r) => r.data),
    checkImage: (data) => apiClient.post("/guardrails/check-image", data).then((r) => r.data),
  },
  predictions: {
    score: (data) => apiClient.post("/predictions/score", data).then((r) => r.data),
    scorePost: (postId, data = {}) => apiClient.post(`/posts/${postId}/predict`, data).then((r) => r.data),
    history: (params = {}) => apiClient.get("/predictions/history", { params }).then((r) => r.data),
    accuracy: (params = {}) => apiClient.get("/predictions/accuracy", { params }).then((r) => r.data),
    evaluate: (data = {}) => apiClient.post("/predictions/evaluate", data).then((r) => r.data),
  },
  channelSetup: {
    getGuides: () => apiClient.get("/channel-setup/guides").then((r) => r.data),
    getProgress: () => apiClient.get("/channel-setup/progress").then((r) => r.data),
    updateProgress: (platform, data) =>
      apiClient.put(`/channel-setup/progress/${encodeURIComponent(platform)}`, data).then((r) => r.data),
    checkPlatform: (platform, data = {}) =>
      apiClient.post(`/channel-setup/check/${encodeURIComponent(platform)}`, data).then((r) => r.data),
  },
  campaigns: {
    list: ({ status } = {}) =>
      apiClient.get("/campaigns", { params: status ? { status } : undefined }).then((r) => r.data.items || []),
    getById: (id) => apiClient.get(`/campaigns/${id}`).then((r) => r.data),
    plan: (data) => apiClient.post("/campaigns/plan", data, { timeout: 30000 }).then((r) => r.data),
    monthlySuggestions: (month) =>
      apiClient
        .get("/campaigns/monthly-suggestions", { params: month ? { month } : undefined })
        .then((r) => r.data),
    monthlyPlan: (data) =>
      apiClient.post("/campaigns/monthly-plan", data, { timeout: 45000 }).then((r) => r.data),
    create: (data) => apiClient.post("/campaigns", data).then((r) => r.data),
    update: (id, data) => apiClient.put(`/campaigns/${id}`, data).then((r) => r.data),
    delete: (id, { deleteDrafts = false } = {}) =>
      apiClient
        .delete(`/campaigns/${id}`, { params: deleteDrafts ? { deleteDrafts: "true" } : undefined })
        .then((r) => r.data),
    addPosts: (id, data) => apiClient.post(`/campaigns/${id}/posts`, data).then((r) => r.data),
    submitAll: (id, data = {}) => apiClient.post(`/campaigns/${id}/submit-all`, data).then((r) => r.data),
    approveAll: (id, data = {}) => apiClient.post(`/campaigns/${id}/approve-all`, data).then((r) => r.data),
  },
  feedback: {
    summary: (params = {}) => apiClient.get("/feedback/summary", { params }).then((r) => r.data),
    compare: (data) => apiClient.post("/feedback/compare", data, { timeout: 30000 }).then((r) => r.data),
    vote: (id, data) => apiClient.post(`/feedback/compare/${id}/vote`, data).then((r) => r.data),
    comparisons: (params = {}) =>
      apiClient.get("/feedback/comparisons", { params }).then((r) => r.data),
  },
  smartLinks: {
    list: () => apiClient.get("/smart-links").then((r) => r.data.items || []),
    getForPost: (postId) => apiClient.get(`/posts/${postId}/smart-link`).then((r) => r.data),
    updateForPost: (postId, data) => apiClient.put(`/posts/${postId}/smart-link`, data).then((r) => r.data),
  },
  inquiries: {
    list: (params = {}) => apiClient.get("/inquiries", { params }).then((r) => r.data),
    summary: () => apiClient.get("/inquiries/summary").then((r) => r.data),
    getById: (id) => apiClient.get(`/inquiries/${id}`).then((r) => r.data),
    update: (id, data) => apiClient.patch(`/inquiries/${id}`, data).then((r) => r.data),
    delete: (id) => apiClient.delete(`/inquiries/${id}`),
  },
  publicSmartLinks: {
    get: (slug) =>
      axios.get(`${API_BASE_URL}/public/smart-links/${encodeURIComponent(slug)}`, { timeout: 10000 }).then((r) => r.data),
    trackClick: (slug) =>
      axios.post(`${API_BASE_URL}/public/smart-links/${encodeURIComponent(slug)}/click`, {}, { timeout: 10000 }).then((r) => r.data),
    submit: (slug, data) =>
      axios.post(`${API_BASE_URL}/public/smart-links/${encodeURIComponent(slug)}/submit`, data, { timeout: 10000 }).then((r) => r.data),
    trackAction: (slug, data) =>
      axios.post(`${API_BASE_URL}/public/smart-links/${encodeURIComponent(slug)}/action`, data, { timeout: 10000 }).then((r) => r.data),
  },
};
