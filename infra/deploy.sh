#!/usr/bin/env bash
# Build and deploy Relay to Cloud Run in asia-south1, then verify live endpoints.
# Every gcloud command below is GA and uses least-privilege service accounts.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

PROJECT_ID="${PROJECT_ID:-geminisprint26del-4654}"
REGION="${REGION:-asia-south1}"
LAB_SANDBOX_MODE="${LAB_SANDBOX_MODE:-false}"
SERVICE_NAME="${SERVICE_NAME:-relay-web}"
AR_REPO="relay"
BUILD_BUCKET="${PROJECT_ID}-relay-build"
RUN_SA_EMAIL="relay-run-sa@${PROJECT_ID}.iam.gserviceaccount.com"
BUILD_SA_EMAIL="relay-build-sa@${PROJECT_ID}.iam.gserviceaccount.com"
IMAGE_TAG="${IMAGE_TAG:-$(date '+%Y%m%d-%H%M%S')}"
IMAGE_URI="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/${SERVICE_NAME}:${IMAGE_TAG}"

# Optional public Identity Platform / Google Sign-In config injected at Cloud Run runtime.
FIREBASE_WEB_API_KEY="${FIREBASE_WEB_API_KEY:-}"
GOOGLE_OAUTH_CLIENT_ID="${GOOGLE_OAUTH_CLIENT_ID:-}"

log() {
  printf "\n[%s] %s\n" "$(date '+%H:%M:%S')" "$1"
}

log "0/3 Checking active gcloud authentication..."
# Verify an active gcloud account is configured before building or deploying.
ACTIVE_ACCOUNT="$(gcloud auth list --filter="status:ACTIVE" --format="value(account)" --limit=1 --quiet)"
if [[ -z "${ACTIVE_ACCOUNT}" ]]; then
  echo "ERROR: No active gcloud account found. Run 'gcloud auth login' first, then re-run ./infra/deploy.sh." >&2
  exit 1
fi
echo "Authenticated as: ${ACTIVE_ACCOUNT}"

if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  echo "WARNING (LAB_SANDBOX_MODE=true, see ADR-013): Deploying with pre-bound lab service accounts."
  # Resolve the numeric project ID to target the pre-bound Compute Engine runtime SA.
  PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format="value(projectNumber)" --quiet)"
  if [[ -z "${PROJECT_NUMBER}" ]]; then
    echo "ERROR: Could not resolve project number for ${PROJECT_ID}." >&2
    exit 1
  fi
  RUN_SA_EMAIL="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
fi

cd "${PROJECT_ROOT}"

log "1/3 Building and pushing container image (${IMAGE_URI})..."
if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  # Build the Next.js standalone container image in Cloud Build (asia-south1) using the project's pre-bound default Cloud Build SA.
  gcloud builds submit . \
    --tag="${IMAGE_URI}" \
    --region="${REGION}" \
    --gcs-source-staging-dir="gs://${BUILD_BUCKET}/source" \
    --gcs-log-dir="gs://${BUILD_BUCKET}/logs" \
    --project="${PROJECT_ID}" \
    --quiet
else
  # Build the Next.js standalone container image in Cloud Build (asia-south1) using relay-build-sa and push to Artifact Registry.
  gcloud builds submit . \
    --tag="${IMAGE_URI}" \
    --region="${REGION}" \
    --service-account="projects/${PROJECT_ID}/serviceAccounts/${BUILD_SA_EMAIL}" \
    --gcs-source-staging-dir="gs://${BUILD_BUCKET}/source" \
    --gcs-log-dir="gs://${BUILD_BUCKET}/logs" \
    --project="${PROJECT_ID}" \
    --quiet
fi

log "2/3 Deploying ${SERVICE_NAME} to Cloud Run (${REGION})..."
# Deploy the container revision to Cloud Run with least-privilege runtime SA, Secret Manager binding, and scale-to-zero cost caps.
gcloud run deploy "${SERVICE_NAME}" \
  --image="${IMAGE_URI}" \
  --region="${REGION}" \
  --service-account="${RUN_SA_EMAIL}" \
  --no-invoker-iam-check \
  --port=8080 \
  --cpu=1 \
  --memory=512Mi \
  --min-instances=0 \
  --max-instances=2 \
  --concurrency=80 \
  --timeout=120 \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=${PROJECT_ID},GOOGLE_CLOUD_LOCATION=global,GOOGLE_GENAI_USE_VERTEXAI=true,GEMINI_MODEL=gemini-3.5-flash-lite,RELAY_DEV_MODE=false,RELAY_RATE_LIMIT_PER_HOUR=20,FIREBASE_WEB_API_KEY=${FIREBASE_WEB_API_KEY},FIREBASE_AUTH_DOMAIN=${PROJECT_ID}.firebaseapp.com,FIREBASE_PROJECT_ID=${PROJECT_ID},GOOGLE_OAUTH_CLIENT_ID=${GOOGLE_OAUTH_CLIENT_ID}" \
  --set-secrets="SESSION_SECRET=relay-session-secret:latest" \
  --liveness-probe="httpGet.path=/api/health,httpGet.port=8080,initialDelaySeconds=5,periodSeconds=30,timeoutSeconds=5" \
  --project="${PROJECT_ID}" \
  --quiet

log "3/3 Verifying live Cloud Run deployment..."
PROJECT_ID="${PROJECT_ID}" REGION="${REGION}" SERVICE_NAME="${SERVICE_NAME}" "${SCRIPT_DIR}/verify-live.sh"
