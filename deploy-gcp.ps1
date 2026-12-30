<#
.SYNOPSIS
  Deploys SteadyPost (ai-service, backend, frontend) to Google Cloud Run.

.DESCRIPTION
  Builds production container images via Google Cloud Build (or local Docker),
  pushes them to GCP Artifact Registry, and deploys the three Cloud Run services
  in dependency order:
    1. steadypost-ai-service
    2. steadypost-backend (wired to ai-service URL)
    3. steadypost-frontend (built with backend URL baked into NEXT_PUBLIC_API_BASE_URL)
    4. Updates steadypost-backend FRONTEND_URL & GOOGLE_REDIRECT_URI with the live URLs.

.PARAMETER ProjectId
  Your GCP Project ID (required).

.PARAMETER Region
  GCP Region for Artifact Registry and Cloud Run (default: us-central1).

.PARAMETER RepoName
  Artifact Registry repository name (default: steadypost).
#>

param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [string]$Region = "us-central1",
  [string]$RepoName = "steadypost"
)

$ErrorActionPreference = "Stop"

function Read-DotEnv([string]$Path) {
  $map = @{}
  if (Test-Path $Path) {
    Get-Content $Path | ForEach-Object {
      $line = $_.Trim()
      if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
        $parts = $line.Split("=", 2)
        $key = $parts[0].Trim()
        $val = $parts[1].Trim()
        if ($val) {
          $map[$key] = $val
        }
      }
    }
  }
  return $map
}

function Assert-LastExitCode([string]$StepName) {
  if ($LASTEXITCODE -ne 0) {
    throw "$StepName failed with exit code $LASTEXITCODE"
  }
}

Write-Host "==> Configuring gcloud for project: $ProjectId ($Region)" -ForegroundColor Cyan
gcloud config set project $ProjectId
Assert-LastExitCode "gcloud config set project"

Write-Host "==> Enabling required GCP APIs..." -ForegroundColor Cyan
gcloud services enable `
  run.googleapis.com `
  artifactregistry.googleapis.com `
  cloudbuild.googleapis.com
Assert-LastExitCode "gcloud services enable"

# Grant Cloud Build permissions to the default compute service account (required on new GCP projects)
$ProjectNumber = (gcloud projects describe $ProjectId --format="value(projectNumber)").Trim()
$ComputeSa = "serviceAccount:$ProjectNumber-compute@developer.gserviceaccount.com"
Write-Host "==> Ensuring Cloud Build IAM roles on $ComputeSa..." -ForegroundColor Cyan
foreach ($role in @("roles/cloudbuild.builds.builder", "roles/storage.objectViewer", "roles/logging.logWriter", "roles/artifactregistry.writer")) {
  $null = gcloud projects add-iam-policy-binding $ProjectId --member=$ComputeSa --role=$role --quiet
}

Write-Host "==> Ensuring Artifact Registry repository '$RepoName' exists..." -ForegroundColor Cyan
$prevErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$null = gcloud artifacts repositories describe $RepoName --location=$Region --project=$ProjectId 2>&1
$repoExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevErrorAction

if (-not $repoExists) {
  gcloud artifacts repositories create $RepoName `
    --repository-format=docker `
    --location=$Region `
    --project=$ProjectId `
    --description="SteadyPost container images"
}

$RegistryPrefix = "$Region-docker.pkg.dev/$ProjectId/$RepoName"

# Load local .env files if present to populate environment variables
$aiEnv = Read-DotEnv "./ai-service/.env"
$backendEnv = Read-DotEnv "./backend/.env"
$frontendEnv = Read-DotEnv "./frontend/.env"

# -----------------------------------------------------------------------------
# 1. Build & Deploy ai-service
# -----------------------------------------------------------------------------
Write-Host "==> [1/4] Building & deploying steadypost-ai-service..." -ForegroundColor Cyan
$AiImage = "$RegistryPrefix/ai-service:latest"
$TempAiBuild = Join-Path $PSScriptRoot "cloudbuild.ai.tmp.yaml"
Set-Content -Path $TempAiBuild -Value @"
steps:
  - name: 'gcr.io/cloud-builders/docker'
    args: ['build', '--target', 'production', '-t', '$AiImage', '.']
images:
  - '$AiImage'
"@

try {
  gcloud builds submit ./ai-service --config $TempAiBuild
  Assert-LastExitCode "Cloud Build for ai-service"
} finally {
  Remove-Item $TempAiBuild -ErrorAction SilentlyContinue
}

$aiEnvPairs = @("FLASK_ENV=production")
foreach ($k in @("GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY")) {
  if ($aiEnv.ContainsKey($k)) {
    $aiEnvPairs += "$k=$($aiEnv[$k])"
  }
}
$aiEnvString = $aiEnvPairs -join ","

gcloud run deploy steadypost-ai-service `
  --image $AiImage `
  --region $Region `
  --platform managed `
  --allow-unauthenticated `
  --port 5001 `
  --set-env-vars $aiEnvString
Assert-LastExitCode "Cloud Run deploy for ai-service"

$AiServiceUrl = "https://steadypost-ai-service-$ProjectNumber.$Region.run.app"
Write-Host "    ai-service live at: $AiServiceUrl" -ForegroundColor Green

# -----------------------------------------------------------------------------
# 2. Build & Deploy backend
# -----------------------------------------------------------------------------
Write-Host "==> [2/4] Building & deploying steadypost-backend..." -ForegroundColor Cyan
$BackendImage = "$RegistryPrefix/backend:latest"
$TempBackendBuild = Join-Path $PSScriptRoot "cloudbuild.backend.tmp.yaml"
Set-Content -Path $TempBackendBuild -Value @"
steps:
  - name: 'gcr.io/cloud-builders/docker'
    args: ['build', '--target', 'production', '-t', '$BackendImage', '.']
images:
  - '$BackendImage'
"@

try {
  gcloud builds submit ./backend --config $TempBackendBuild
  Assert-LastExitCode "Cloud Build for backend"
} finally {
  Remove-Item $TempBackendBuild -ErrorAction SilentlyContinue
}

# Write a temporary env file for Cloud Run (--env-vars-file safely handles special chars in MONGODB_URI)
$TempBackendEnvFile = [System.IO.Path]::GetTempFileName()
$JwtAccessExpiry = if ($backendEnv.ContainsKey("JWT_ACCESS_EXPIRY")) { $backendEnv["JWT_ACCESS_EXPIRY"] } else { "15m" }
$JwtRefreshExpiry = if ($backendEnv.ContainsKey("JWT_REFRESH_EXPIRY")) { $backendEnv["JWT_REFRESH_EXPIRY"] } else { "7d" }
# Known before the deploy: the backend needs its own public address for the
# Telegram webhook (#24.1).
$BackendUrl = "https://steadypost-backend-$ProjectNumber.$Region.run.app"
$backendYamlLines = @(
  "NODE_ENV: `"production`"",
  "AI_SERVICE_URL: `"$AiServiceUrl`"",
  "BACKEND_URL: `"$BackendUrl`"",
  "JWT_ACCESS_EXPIRY: `"$JwtAccessExpiry`"",
  "JWT_REFRESH_EXPIRY: `"$JwtRefreshExpiry`""
)

foreach ($k in @(
  "MONGODB_URI",
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "META_APP_ID",
  "META_APP_SECRET",
  "META_GRAPH_API_VERSION",
  "META_LOGIN_CONFIG_ID",
  "REDIS_URL",
  "GBP_POSTING_MODE",
  "GBP_AGGREGATOR_URL",
  "GBP_AGGREGATOR_API_KEY",
  "POLLINATIONS_API_KEY",
  "POLLINATIONS_MODEL",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "TELEGRAM_BOT_USERNAME",
  "OPPORTUNITY_JOB_SECRET",
  "OPPORTUNITY_DRAFTING_ENABLED",
  "OPPORTUNITY_SENDING_ENABLED"
)) {
  if ($backendEnv.ContainsKey($k)) {
    $escaped = $backendEnv[$k].Replace('"', '\"')
    $backendYamlLines += "${k}: `"$escaped`""
  }
}

Set-Content -Path $TempBackendEnvFile -Value ($backendYamlLines -join "`n")

try {
  gcloud run deploy steadypost-backend `
    --image $BackendImage `
    --region $Region `
    --platform managed `
    --allow-unauthenticated `
    --port 4000 `
    --env-vars-file $TempBackendEnvFile
  Assert-LastExitCode "Cloud Run deploy for backend"
} finally {
  Remove-Item $TempBackendEnvFile -ErrorAction SilentlyContinue
}

Write-Host "    backend live at: $BackendUrl" -ForegroundColor Green

# -----------------------------------------------------------------------------
# 3. Build & Deploy frontend (with NEXT_PUBLIC_API_BASE_URL pointing to backend)
# -----------------------------------------------------------------------------
Write-Host "==> [3/4] Building & deploying steadypost-frontend..." -ForegroundColor Cyan
$FrontendImage = "$RegistryPrefix/frontend:latest"
$ApiBaseUrl = "$BackendUrl/api/v1"
$MetaAppId = if ($frontendEnv.ContainsKey("NEXT_PUBLIC_META_APP_ID")) { $frontendEnv["NEXT_PUBLIC_META_APP_ID"] } elseif ($backendEnv.ContainsKey("META_APP_ID")) { $backendEnv["META_APP_ID"] } else { "" }
$MetaConfigId = if ($frontendEnv.ContainsKey("NEXT_PUBLIC_META_LOGIN_CONFIG_ID")) { $frontendEnv["NEXT_PUBLIC_META_LOGIN_CONFIG_ID"] } elseif ($backendEnv.ContainsKey("META_LOGIN_CONFIG_ID")) { $backendEnv["META_LOGIN_CONFIG_ID"] } else { "" }

# Generate a temporary Cloud Build config to pass --build-arg values to frontend/Dockerfile
$TempCloudBuild = Join-Path $PSScriptRoot "cloudbuild.frontend.tmp.yaml"
$cloudBuildYaml = @"
steps:
  - name: 'gcr.io/cloud-builders/docker'
    args:
      - 'build'
      - '--target'
      - 'production'
      - '--build-arg'
      - 'NEXT_PUBLIC_API_BASE_URL=$ApiBaseUrl'
      - '--build-arg'
      - 'NEXT_PUBLIC_META_APP_ID=$MetaAppId'
      - '--build-arg'
      - 'NEXT_PUBLIC_META_LOGIN_CONFIG_ID=$MetaConfigId'
      - '-t'
      - '$FrontendImage'
      - '.'
images:
  - '$FrontendImage'
"@
Set-Content -Path $TempCloudBuild -Value $cloudBuildYaml

try {
  gcloud builds submit ./frontend `
    --config $TempCloudBuild
  Assert-LastExitCode "Cloud Build for frontend"
} finally {
  Remove-Item $TempCloudBuild -ErrorAction SilentlyContinue
}

gcloud run deploy steadypost-frontend `
  --image $FrontendImage `
  --region $Region `
  --platform managed `
  --allow-unauthenticated `
  --port 3000 `
  --set-env-vars "NODE_ENV=production"
Assert-LastExitCode "Cloud Run deploy for frontend"

$FrontendUrl = "https://steadypost-frontend-$ProjectNumber.$Region.run.app"
$FrontendLegacyUrl = (gcloud run services describe steadypost-frontend --region $Region --format="value(status.url)").Trim()
Write-Host "    frontend live at: $FrontendUrl" -ForegroundColor Green

# -----------------------------------------------------------------------------
# 4. Wire FRONTEND_URL, CORS_ORIGIN, and GOOGLE_REDIRECT_URI back onto backend
# -----------------------------------------------------------------------------
Write-Host "==> [4/4] Updating backend with FRONTEND_URL and GOOGLE_REDIRECT_URI..." -ForegroundColor Cyan
$GoogleRedirectUri = "$BackendUrl/api/v1/auth/oauth/google/callback"
$CorsOriginList = @($FrontendUrl)
if ($FrontendLegacyUrl -and ($FrontendLegacyUrl -ne $FrontendUrl)) {
  $CorsOriginList += $FrontendLegacyUrl
}
$CorsOrigins = $CorsOriginList -join ","

gcloud run services update steadypost-backend `
  --region $Region `
  --update-env-vars "^@^FRONTEND_URL=$FrontendUrl@CORS_ORIGIN=$CorsOrigins@GOOGLE_REDIRECT_URI=$GoogleRedirectUri"
Assert-LastExitCode "Cloud Run update for backend redirect URLs"

Write-Host ""
Write-Host "=================================================================" -ForegroundColor Green
Write-Host "SteadyPost Cloud Run Deployment Complete!" -ForegroundColor Green
Write-Host "  Frontend URL        : $FrontendUrl"
Write-Host "  Backend API URL     : $BackendUrl/api/v1"
Write-Host "  AI Service URL      : $AiServiceUrl"
Write-Host "  Google OAuth URI    : $GoogleRedirectUri"
Write-Host "=================================================================" -ForegroundColor Green
