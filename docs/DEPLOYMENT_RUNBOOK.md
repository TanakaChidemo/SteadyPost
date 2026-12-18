# Deployment Runbook (GCP Cloud Run & Production Docker)

SteadyPost deploys as three containerized services (`steadypost-ai-service`, `steadypost-backend`, and `steadypost-frontend`) targeting **Google Cloud Run**, with **MongoDB Atlas** for persistence and optional **Redis (BullMQ)** for distributed scheduled publishing.

---

## 1. Prerequisites

1. **MongoDB Atlas**:
   - Ensure your cluster's **Network Access** allows connections from Cloud Run (`0.0.0.0/0` with a strong database user password, or VPC Serverless Connector).
   - Put your connection string in `backend/.env` (`MONGODB_URI=...`) along with strong `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` values.
2. **LLM Provider Key**:
   - Set at least one key (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`) in `ai-service/.env`.
3. **Google Cloud SDK (`gcloud`)**:
   - Install the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) and authenticate:
     ```powershell
     gcloud auth login
     ```
   - Ensure billing is enabled on your target GCP project.

---

## 2. One-Command Deployment from Windows (PowerShell)

The root script [`deploy-gcp.ps1`](../deploy-gcp.ps1) automates enabling the required GCP APIs, creating the Artifact Registry repository, building all three images in the cloud via **Cloud Build** (no local Docker daemon required), deploying them to **Cloud Run** in dependency order, and wiring the live URLs together:

```powershell
.\deploy-gcp.ps1 -ProjectId "your-gcp-project-id" -Region "us-central1"
```

### What the script does automatically:
1. Enables `run.googleapis.com`, `artifactregistry.googleapis.com`, and `cloudbuild.googleapis.com`.
2. Creates the `steadypost` Docker repository in Artifact Registry if it doesn't exist.
3. Builds and deploys **`steadypost-ai-service`** using your local `ai-service/.env` keys and captures its Cloud Run URL.
4. Builds and deploys **`steadypost-backend`** with `AI_SERVICE_URL` pointing to the live AI service and variables loaded from `backend/.env`.
5. Builds **`steadypost-frontend`** with `--build-arg NEXT_PUBLIC_API_BASE_URL=<backend-url>/api/v1` baked into the Next.js production bundle, and deploys it to Cloud Run.
6. Updates **`steadypost-backend`** with `FRONTEND_URL`, `CORS_ORIGIN`, and `GOOGLE_REDIRECT_URI` pointing to the live Cloud Run URLs.

---

## 3. Post-Deployment OAuth Checklist (Optional)

If you use live Google Sign-In or live Meta Graph publishing (rather than Demo Login / Sandbox Simulator mode):

1. **Google OAuth 2.0 Client** ([GCP Credentials Console](https://console.cloud.google.com/apis/credentials)):
   - Add `<BACKEND_CLOUD_RUN_URL>/api/v1/auth/oauth/google/callback` to **Authorized redirect URIs**.
   - Add `<FRONTEND_CLOUD_RUN_URL>` to **Authorized JavaScript origins**.
2. **Meta App Dashboard**:
   - Add `<FRONTEND_CLOUD_RUN_URL>` to **Allowed Domains for the JavaScript SDK** under Facebook Login for Business settings.

---

## 4. Upgrading to Durable Scheduled Queues (Optional)

By default, when `REDIS_URL` is omitted, `backend` uses `InMemoryJobQueue`. If Cloud Run scales the `backend` container to zero after idle periods, far-future `scheduledAt` timers held in memory will reset.

To make scheduled post queues durable across container restarts without changing code:
1. Create a free serverless Redis instance (e.g. [Upstash Redis](https://upstash.com/) in `us-central1`).
2. Add `REDIS_URL=rediss://...` to `backend/.env` (or update the Cloud Run service):
   ```powershell
   gcloud run services update steadypost-backend --region us-central1 --update-env-vars "REDIS_URL=rediss://..."
   ```

---

## 5. Automated CI/CD via GitHub Actions

[`.github/workflows/deploy-gcp.yml`](../.github/workflows/deploy-gcp.yml) automatically builds and deploys all three services to Cloud Run on pushes to `main` (or via manual **Run workflow** dispatch) using keyless **Workload Identity Federation (OIDC)**.

Add these Repository Secrets in GitHub (`Settings -> Secrets and variables -> Actions`):

- `GCP_PROJECT_ID`: Your Google Cloud project ID
- `GCP_WIF_PROVIDER`: Full Workload Identity Provider resource name (`projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-pool/providers/github-provider`)
- `GCP_SERVICE_ACCOUNT`: Service account email (`github-deployer@<PROJECT_ID>.iam.gserviceaccount.com`) with roles:
  - `Cloud Run Admin` (`roles/run.admin`)
  - `Artifact Registry Writer` (`roles/artifactregistry.writer`)
  - `Service Account User` (`roles/iam.serviceAccountUser`)
  - `Browser` (`roles/browser`, for reading project number)
  - `Workload Identity User` (`roles/iam.workloadIdentityUser`) bound to your GitHub repo principalSet
- `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`
- `GROQ_API_KEY` (and/or `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`)
- Optional: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `REDIS_URL`
- Optional: `POLLINATIONS_API_KEY`, a secret key (`sk_...`) from https://enter.pollinations.ai/keys for AI images in the composer (F18). Without it, images come from Pollinations' free service: one image every 45 seconds, with a watermark. Each keyed image is charged to the Pollinations account's pollen balance; set a budget on the key to cap spending. To use another Pollinations image model, set the repository variable (not secret) `POLLINATIONS_MODEL`; it defaults to `flux`.
