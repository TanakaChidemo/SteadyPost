#!/usr/bin/env bash
# One-time setup (F11, #24.2): the Cloud Scheduler job that runs the
# opportunity triggers every hour, by calling the backend's protected
# POST /api/v1/internal/opportunities/run with the shared secret header.
# Running it again updates the job (e.g. after changing the secret).
#
# Run it on your own machine, signed in with gcloud, after the backend has
# been deployed with OPPORTUNITY_JOB_SECRET set (a GitHub repo secret):
#
#   GCP_PROJECT_ID=<project> bash backend/scripts/create-opportunity-scheduler.sh
#
# It asks for the secret without echoing it; use the same value as the
# GitHub secret. GCP_REGION defaults to us-central1, as in deploy-gcp.yml.
set -euo pipefail

: "${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
REGION="${GCP_REGION:-us-central1}"
JOB="steadypost-opportunity-triggers"
SCHEDULE="${OPPORTUNITY_SCHEDULE:-0 * * * *}" # every hour, on the hour (UTC)

if [ -z "${OPPORTUNITY_JOB_SECRET:-}" ]; then
  read -rsp "OPPORTUNITY_JOB_SECRET: " OPPORTUNITY_JOB_SECRET
  echo
fi
[ -n "$OPPORTUNITY_JOB_SECRET" ] || { echo "No secret given" >&2; exit 1; }

gcloud services enable cloudscheduler.googleapis.com --project "$GCP_PROJECT_ID"

BACKEND_URL="$(gcloud run services describe steadypost-backend --project "$GCP_PROJECT_ID" --region "$REGION" --format 'value(status.url)')"
[ -n "$BACKEND_URL" ] || { echo "Couldn't find the steadypost-backend service in $REGION" >&2; exit 1; }
URI="$BACKEND_URL/api/v1/internal/opportunities/run"

COMMON=(--project "$GCP_PROJECT_ID" --location "$REGION" --schedule "$SCHEDULE" --time-zone "UTC"
  --uri "$URI" --http-method POST --attempt-deadline 300s)

if gcloud scheduler jobs describe "$JOB" --project "$GCP_PROJECT_ID" --location "$REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "$JOB" "${COMMON[@]}" --update-headers "X-SteadyPost-Job-Secret=$OPPORTUNITY_JOB_SECRET"
  echo "Updated $JOB -> $URI"
else
  gcloud scheduler jobs create http "$JOB" "${COMMON[@]}" --headers "X-SteadyPost-Job-Secret=$OPPORTUNITY_JOB_SECRET"
  echo "Created $JOB -> $URI"
fi
echo "To run it once now: gcloud scheduler jobs run $JOB --project $GCP_PROJECT_ID --location $REGION"
