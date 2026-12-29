# Architecture

## System overview

```
┌─────────────┐      ┌──────────────────┐      ┌────────────────────────┐
│  Next.js 14 │──────▶  Express API GW  │──────▶  LLM Adapter Interface │
│  (frontend) │◀──────│  (backend)       │◀──────│  (AiServiceLlmAdapter) │
└─────────────┘      └────────┬─────────┘      └───────────┬────────────┘
                               │                            ▼
                               │                   ┌────────────────┐
                               │                   │ Flask AI svc   │
                               │                   │ (Groq / OpenAI)│
                               ▼                   └────────────────┘
                     ┌──────────────────┐
                     │ MongoDB + BullMQ │
                     │ users, accounts, │
                     │ drafts, posts,   │
                     │ PostMetrics      │
                     └────────┬─────────┘
                              │
                              ▼
                     ┌───────────────────────────────┐
                     │ Platform Publishing Adapters  │
                     │ Meta (FB/IG), X, LinkedIn,    │
                     │ GBP Local Posts (#13),        │
                     │ or sandbox simulators         │
                     └───────────────────────────────┘
```

## OAuth login (app identity)

Google (or email/password) signs the user into SteadyPost. Meta is not
involved. The backend never sends Google's tokens to the browser — only
SteadyPost JWTs.

```mermaid
flowchart LR
  FE[Frontend]
  API[Backend]
  G[Google]
  DB[(MongoDB)]

  FE -->|sign in| API
  API -->|authorization code| G
  G -->|profile| API
  API -->|users + JWT| DB
```

The frontend starts `GET /api/v1/auth/oauth/google`. The backend redirects
to Google, exchanges the code on `GET /api/v1/auth/oauth/google/callback`,
creates or links the user, and redirects to `/auth/callback` with access
(15m) and refresh (7d) JWTs. Those tokens live in `localStorage`. Email
login is the same end state via `POST /api/v1/auth/login`.

## Meta Graph API (social-account connect)

This hop requires an existing JWT from login above. Facebook Login for
Business runs in the browser (`FB.login({ config_id })` in
[`frontend/lib/facebookSdk.js`](../frontend/lib/facebookSdk.js)); the backend
only talks to Graph and stores the Page token.

```mermaid
flowchart LR
  FE[Frontend]
  API[Backend]
  M[Meta Graph]
  DB[(MongoDB)]

  FE -->|FB.login + JWT| API
  API -->|list / connect Pages| M
  M -->|Page token| API
  API -->|socialaccounts| DB
```

`POST /api/v1/auth/oauth/meta/pages` lists Pages (`/me/accounts`,
`/me/businesses`, `/{business}/owned_pages`). `POST /api/v1/auth/oauth/meta/connect`
loads `/{pageId}` and stores the **Page access token** on `socialaccounts`.
A linked Instagram Business account is a second row with the same token.
The browser never sees that token (`isLive` is sent instead). Requires
`NEXT_PUBLIC_META_APP_ID` / `NEXT_PUBLIC_META_LOGIN_CONFIG_ID`; otherwise
the UI can attach a sandbox account with no token. Live publish later
reuses the stored Page token against `/feed`, `/photos`, or IG `/media`.

## Data layer

Users, social accounts, content drafts, and publish-status records live in
MongoDB (`MONGODB_URI`), via the Mongoose models under
[`backend/src/models/`](../backend/src/models/). A demo user, two sandbox
social accounts, and a sample draft are seeded once at boot
([`backend/src/data/seed.js`](../backend/src/data/seed.js)) if they do not
already exist.

The publish job and metrics collection are handled by a unified queue architecture
([`backend/src/queue/`](../backend/src/queue/)). When Redis is configured (`REDIS_URL` or
`REDIS_HOST`), BullMQ (`bullmq`) manages distributed scheduling and workers. In local dev
and test environments without Redis, an in-memory event-driven queue (`InMemoryJobQueue`)
provides identical semantics with exponential backoff retries, delayed scheduling, and job cancellation.

## Publishing engine flow (#10)

1. User/owner triggers publishing via `/posts/publish-approved`, `/posts/:id/publish-now`,
   or `/publish/now` (supporting immediate publish, future `scheduledAt` delays,
   2-3+ connected channels simultaneously, and GBP Local Posts #13 `options`).
2. Workspace ownership check (`validateAccountWorkspaceOwnership` in
   [`backend/src/utils/workspaceValidation.js`](../backend/src/utils/workspaceValidation.js)):
   ensures each selected social account belongs to the requester's active workspace before
   queuing, preventing cross-tenant publishing vulnerabilities. Role-based access enforces
   that only workspace owners can trigger publication (`requireWorkspaceRole("owner")`), while
   workspace editors can author drafts/posts and submit them for owner approval.
3. Post state updates to `scheduled` (when `delay > 0`) or `publishing` (when immediate), and a
   job is queued via `enqueuePublishJob(...)` with exponential backoff retries (`maxRetries`/`attempts`).
4. The queue worker (`publishProcessor.js`) executes the job:
   - Resolves workspace credentials strictly scoped to `workspaceId` (with safe sandbox fallback
     only when no live token exists).
   - Looks up the platform adapter from `adapterRegistry` (`MetaAdapter`, `TwitterAdapter`,
     `LinkedInAdapter`, `GbpAdapter` for GBP Local Posts #13).
   - Calls the adapter's `publish(...)` method. In live mode with credentials, calls the
     real platform API; in sandbox mode, safely simulates publishing and returns a mock external ID.
   - On success: marks post as `published`, sets `publishedAt` and `externalPostId`, and clears
     any prior `errorMessage`.
   - On failure: retries with exponential backoff up to `maxRetries` / BullMQ `attempts` (default 3).
     If all retries exhaust, marks post as `failed` with descriptive `errorMessage`.
   - On server shutdown, `closeQueues()` cleanly closes BullMQ workers/queues and clears in-memory timers.
5. Metrics collection:
   - Immediately following successful publication, the adapter's `getMetrics(...)` is invoked
     to collect initial engagement metrics (reach, likes, comments, shares, clicks), persisted
     to `PostMetrics`.
   - Delayed follow-up metrics jobs are automatically enqueued via `enqueueMetricsJob(...)` to track
     post performance over time, and workspace members can inspect or trigger fresh snapshots via
     `GET /api/v1/posts/:id/metrics` and `POST /api/v1/posts/:id/metrics/refresh`.

## Platform & LLM adapter architecture

### Platform publishing adapters
Every publishing channel inherits from `BaseAdapter`
([`backend/src/services/publishers/BaseAdapter.js`](../backend/src/services/publishers/BaseAdapter.js)):
- **Consistent interface**: `publish(params)`, `getMetrics(params)`, `validateCredentials(account)`.
- **Swappable & mockable**: Registered in `adapterRegistry`, enabling unit tests to swap or mock
  adapters without hitting external APIs or network dependencies.
- **Unified omnichannel channels**:
  - Meta (`facebook`, `instagram`)
  - Twitter / X (`twitter`)
  - LinkedIn (`linkedin`)
  - Google Business Profile (`gbp`) for Local Posts (#13) supporting four topic types (`STANDARD`, `EVENT`, `OFFER`, `ALERT`), six call-to-action buttons (`BOOK`, `ORDER`, `SHOP`, `LEARN_MORE`, `SIGN_UP`, `CALL`), and media attachments.

### Google Business Profile (GBP) Local Posts (#13) Architecture

Google Business Profile allows local businesses to publish timely announcements, events, and promotions directly to Google Search and Google Maps. `GbpAdapter` (`backend/src/services/publishers/GbpAdapter.js`) implements this capability behind the shared `BaseAdapter` interface:

#### 1. Local Post Types & Fields
The Google Business Profile Local Posts API requires specific payload structures per topic type:
- `STANDARD`: General business announcements with optional CTA button and photo attachments.
- `EVENT`: Scheduled events requiring `event.title` and `event.schedule` (`startDate`, `startTime`, `endDate`, `endTime`).
- `OFFER`: Promotional deals requiring `offer.couponCode`, `offer.redeemOnlineUrl`, and `offer.termsConditions`.
- `ALERT`: Safety and operational notices requiring `alertType` (e.g. `COVID_19`), pinned prominently to the listing.

#### 2. Call-To-Action (CTA) Actions
GBP supports six CTA button actions:
- Web destination CTAs: `BOOK`, `ORDER`, `SHOP`, `LEARN_MORE`, `SIGN_UP` (require valid target URL; automatically fall back to workspace `websiteUrl`).
- Phone call CTA: `CALL` (omits target URL; Google routes directly to the phone number configured on the business profile).

#### 3. Access Risk Mitigation & Posting Aggregator Evaluation
Google strictly gates direct access to the Business Profile API behind an OAuth allowlist application process that often requires weeks or months of review. To satisfy project timelines while maintaining high architectural fidelity:
- **Architecture design**: `GbpAdapter` encapsulates direct API access, third-party posting aggregators (e.g. `bundle.social`, `ayrshare`), and sandbox simulation behind the **exact same adapter interface**.
- **Mode switching**: Controlled seamlessly via environment variables (`GBP_POSTING_MODE=aggregator|direct|simulator`, `GBP_AGGREGATOR_URL`, `GBP_AGGREGATOR_API_KEY`).
- **Composer isolation**: The frontend Content Studio, BullMQ job queue, and database models interact exclusively with the adapter registry (`adapterRegistry.getAdapter("gbp")`), making direct API vs aggregator posting completely interchangeable without modifying a single line of application code.
- **Reference Contract Note**: The JSON request payload currently emitted by `publishViaAggregator` is an architectural reference/prototype contract modeling multi-channel aggregator dispatch; production deployments integrating with specific vendors (such as bundle.social or Ayrshare) should align the payload schema to that vendor's exact endpoint spec.

| Approach | Direct Google Business Profile API | Posting Aggregator (bundle.social) | SteadyPost Architecture Choice |
| :--- | :--- | :--- | :--- |
| **Approval Timeline** | Several weeks / months (strict Google allowlist review) | Instant (uses aggregator's pre-approved API quota) | **Hybrid Adapter**: Aggregator for immediate production, direct API as documented stretch |
| **API Complexity** | Complex multi-stage OAuth, location path resolving (`accounts/{id}/locations/{id}`) | Single unified REST endpoint for multi-location dispatch | **Abstracted**: `GbpAdapter` handles both transparently |
| **Cost** | Free (within Google API quota) | Commercial aggregator subscription | **Configurable**: Configurable per deployment environment |

#### 4. Deprecated Per-Post Insights & Smart-Link Tracking Integration (#12)
Google deprecated per-post insights for GBP Local Posts with no direct API replacement. Consequently:
- Google API reports no granular post-level reach, impressions, or likes.
- In SteadyPost, post-level performance for GBP is driven entirely by **Smart-Link Tracking (#12)**: `GbpAdapter.getMetrics()` queries `smartLinkModel.findByPostId(postId)` to aggregate genuine CTA click and link engagement analytics.

#### 5. Listing Verification Guardrail & Setup Walkthrough Handoff (#08, F27)
Google rejects Local Posts on unverified business listings. SteadyPost guards against publishing errors:
- Account linking tracks `verificationState` (`VERIFIED`, `PENDING_VERIFICATION`, `UNVERIFIED`). Anything other than `VERIFIED` is treated as not publishable.
- Attempting to publish to an unverified or pending location fails fast with `400 Bad Request` (`code: "GBP_LISTING_UNVERIFIED", handoff: "setup_walkthrough", walkthroughStep: 5`). Drafting remains unrestricted so businesses can prepare posts while waiting for Google verification to complete.
- The UI directs owners to Step 5 of the Setup Walkthrough modal (`SetupWalkthroughModal.jsx`), guiding them through Google's postcard, phone, or video verification process or offering instant Sandbox Mode testing.

### LLM provider adapters
All AI/LLM calls across controllers and services sit behind `BaseLlmAdapter`
([`backend/src/services/llm/BaseLlmAdapter.js`](../backend/src/services/llm/BaseLlmAdapter.js)):
- **Consistent interface**: `generateCaption(params)`, `suggestHashtags(params)`,
  `repurposeContent(params)`, `generateVariants(params)`, `evaluateTone(params)`,
  `checkSensitivity(params)`, and `healthCheck()`.
- **Swappable & mockable**: Registered in `llmAdapterRegistry`
  ([`backend/src/services/llm/llmAdapterRegistry.js`](../backend/src/services/llm/llmAdapterRegistry.js)),
  with [`AiServiceLlmAdapter`](../backend/src/services/llm/AiServiceLlmAdapter.js) registered as the
  default provider (`ai-service`). Controllers, `contentAdaptation.service.js`, and F09 guardrail
  evaluators resolve `getLlmAdapter(...)`, allowing providers to be swapped or mocked cleanly in tests.

### Engagement prediction engine (#19, F06)
Pre-publish engagement scoring and format/timing recommendation preserve the stateless AI microservice boundary:
- **Python prediction engine (`ai-service/app/services/`)**:
  - `feature_extractor.py`: builds a deterministic, versioned JSON `featureSnapshot` (`f06-features-v1`) covering copy fit, CTA/question hooks, hashtags, inferred format (social & GBP topic types), and local-timezone timing features.
  - `engagement_predictor.py`: uses a cold-start domain prior (`f06-prior-v1`) when fewer than 8 historical posts exist and blends into a time-weighted L2-regularized linear model (`f06-ridge-v1`) once workspace history grows, plus counterfactual format comparison and explainable score drivers.
  - `time_slot_recommender.py`: applies Empirical Bayes shrinkage over channel priors and strictly past workspace posts to rank upcoming posting slots.
  - `evaluation.py`: implements strict chronological (leakage-free) train/test split evaluation (MAE, RMSE, Spearman $\rho$, Kendall $\tau$ vs. account-average baseline) and a separate timing benchmark against a fixed weekly slot.
- **Node.js adapter & persistence (`backend/src/services/prediction/`)**:
  - `BasePredictionAdapter` / `AiServicePredictionAdapter` registered in `predictionAdapterRegistry.js`, with a deterministic `localFallbackPredictor.js` (`f06-local-fallback-v1`) if the Python service is unreachable.
  - Every scored post persists a `PredictionRecord` with `modelVersion` and `featureSnapshot`, and `metricsRecorder.js` automatically reconciles `actualScore` and `evaluationDelta` whenever `PostMetrics` are captured.

### Smart Links, Inquiry & Order Capture (#12, F25)
Native organic social posts cannot embed forms, and Google Business Profile deprecated per-post insights. SteadyPost closes the conversion loop with hosted landing pages and tracked links:
- **Automatic provisioning:** Every `Post` created across any channel or entry point (studio draft, AI variants, repurpose, batch create, campaign, or opportunity conversion) automatically receives a `SmartLink` (`backend/src/services/smartLink.service.js`) with a unique short slug pointing to its hosted landing page (`/p/:slug`) and optional short redirect (`/l/:slug`).
- **GBP CTA integration:** When publishing a GBP Local Post without an explicit external CTA URL, `GbpAdapter.buildLocalPostPayload()` defaults the CTA target to the post's Smart Link so GBP clicks flow into SteadyPost tracking.
- **Conversion actions:** Public landing pages are served only for `published` posts (unpublished drafts, pending, and rejected posts return `404`; internal previews append `?preview=1` to skip tracking). Each landing page supports a lightweight **Inquiry / Order form**, deduplicated **Click-to-Telegram** (`https://t.me/<username>?text=...`), deduplicated **Click-to-Call** (`tel:<phone>`), or direct **Website Redirect**, using per-post overrides or workspace `BusinessProfile.contact` defaults. Telegram/Call taps are counted on `SmartLink.actionClickCount` without creating synthetic `Inquiry` rows.
- **Untrusted public input hardening:** Public intake routes (`/api/v1/public/smart-links/:slug/*`) enforce dedicated per-IP and per-slug rate limits (`publicRateLimit.js`), honeypot bot traps, HMAC-signed dwell-time `formToken` checks, duplicate-burst suppression, and Zod sanitization (`inquiryValidation.service.js`) before persisting `Inquiry` records or triggering downstream analytics.
- **Ground-truth feedback loop (#19 / #22):** Verified clicks, form submissions, and click-to-Telegram/call conversions on **published** posts reconcile `PredictionRecord.actualScore` via `metricsRecorder.reconcileSmartLinkConversion(postId)`, feeding real conversion outcomes into F06 prediction accuracy without polluting forecasts for unpublished drafts.
- **RBAC & tenant isolation (F10):** Workspace endpoints (`/api/v1/inquiries`, `/api/v1/smart-links`, `/api/v1/posts/:id/smart-link`) enforce `inquiry.read` (owner & editor only — customer contact PII is hidden from viewers), `inquiry.manage` (owner & editor), and `inquiry.delete` (owner only) strictly scoped to the active workspace.

### Proactive opportunity assistant (#24, F11)
An hourly run (`POST /internal/opportunities/run`) turns a business's own data into a few Telegram nudges, each with a draft and one-tap buttons. The code is in `backend/src/services/opportunities/`:
- **Find → draft → budget:** `triggers.js` finds moments, `pipeline.js` drafts, screens and scores them, and `budget.js` lets out only what the daily cap and quiet hours allow.
- **Send:** `sender.js` sends what's due through the `Notifier` (`services/notifier/`). Drafting and sending each have a switch, off by default (`OPPORTUNITY_DRAFTING_ENABLED`, `OPPORTUNITY_SENDING_ENABLED`). A nudge Telegram refuses is tried again; one that may have arrived is never sent twice.
- **Buttons:** `buttons.js` acts through the F10 `approval.service` with the tapper's real role. An owner's Approve approves and schedules the post at the recommended time; an editor's only submits it, and the owner gets their own message to approve. A button approves exactly the draft its message showed, to the account it named: if the draft changed or that account is gone, the tap is refused.
- **Edit:** gives the person who tapped a link that signs them in (`signInLink.service.js`): single use, 15 minutes, and only while their Telegram is linked and they're on the team.
- **Learning:** an opportunity becomes `approved` only when its post is approved, from any channel (`feedback.recordPostApproved`), which raises that trigger's weight; "Not relevant" lowers it.

## AI microservice boundary

The AI service is deliberately isolated from the core backend:
- Different language/runtime (Python) suits the LLM ecosystem (OpenAI-
  compatible SDK against Groq) better than Node.
- It's a stateless request/response service — no data store, no shared
  state with the backend.
- The Express backend proxies all AI calls (`/api/v1/ai/*`) via `AiServiceLlmAdapter` rather than
  the frontend calling the AI service directly, keeping JWT auth, rate limiting, and provider
  swapping in one place.
- Two independent fallback layers exist so the demo never hard-fails: the
  AI service itself falls back to a template generator if no
  `GROQ_API_KEY`/`OPENAI_API_KEY` is set, and the backend's `ai.controller.js` /
  `contentAdaptation.service.js` fall back to built-in generators if the active LLM
  adapter returns `null` or is unreachable.

## Media uploads

`POST /api/v1/content/media` accepts one image or video file (multer,
in-memory buffer, 25MB limit) and returns it as a base64 `data:` URL. There
is no object storage — the encoded file is only ever held in the browser's
state and the request/response cycle. This is why media doesn't survive a
page refresh: it was never written anywhere durable.

## Known limitations (intentional at this stage)

- No object storage for uploaded media (base64 in memory only).
- When running in local development mode without Redis, in-memory queue timers
  do not persist across process restarts; in production with `REDIS_URL` or
  `REDIS_HOST`, BullMQ provides durable persistence.
- Sandbox social accounts (no live token) run against the sandbox simulators.
- Live Instagram publish sends `image_url`; uploads in this app are `data:`
  URLs, which Graph cannot fetch. Facebook `/photos` already uploads those
  as multipart `source`.
