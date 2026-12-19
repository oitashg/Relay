#!/usr/bin/env bash
# Safe, human-confirmed, idempotent teardown of Relay GCP infrastructure.
# Preserves the (default) Firestore database to prevent accidental loss of user briefs.

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-geminisprint26del-4654}"
REGION="${REGION:-asia-south1}"
LAB_SANDBOX_MODE="${LAB_SANDBOX_MODE:-false}"
SERVICE_NAME="${SERVICE_NAME:-relay-web}"
AR_REPO="relay"
BUILD_BUCKET="${PROJECT_ID}-relay-build"
SECRET_SESSION="relay-session-secret"
METRIC_NAME="relay_gemini_errors"
BUDGET_DISPLAY_NAME="Relay Monthly Budget Cap"
RUN_SA_NAME="relay-run-sa"
BUILD_SA_NAME="relay-build-sa"
RUN_SA_EMAIL="${RUN_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
BUILD_SA_EMAIL="${BUILD_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

AUTO_CONFIRM="${1:-}"

log() {
  printf "\n[%s] %s\n" "$(date '+%H:%M:%S')" "$1"
}

if [[ "${AUTO_CONFIRM}" != "--yes-delete-all" ]]; then
  cat <<EOF
WARNING: This will permanently delete Relay GCP resources in project ${PROJECT_ID} (${REGION}):
  - Cloud Run service:      ${SERVICE_NAME}
  - Monitoring alert policies tagged service=${SERVICE_NAME}
  - Logs-based metric:      ${METRIC_NAME}
  - Artifact Registry repo: ${AR_REPO} (all container images)
  - Secret Manager secret:  ${SECRET_SESSION} (all secret versions)
  - Staging bucket:         gs://${BUILD_BUCKET} (all objects)
  - IAM bindings & SAs:     ${RUN_SA_EMAIL}, ${BUILD_SA_EMAIL}
  - Billing Budget:         ${BUDGET_DISPLAY_NAME}

Note: Firestore database (default) is preserved so user briefs are not lost silently.

EOF
  read -r -p "Type 'DELETE ${PROJECT_ID}' to continue: " CONFIRM_INPUT
  if [[ "${CONFIRM_INPUT}" != "DELETE ${PROJECT_ID}" ]]; then
    echo "Teardown aborted."
    exit 1
  fi
fi

log "0/9 Checking active gcloud authentication..."
# Verify an active gcloud account is configured before deleting GCP resources.
ACTIVE_ACCOUNT="$(gcloud auth list --filter="status:ACTIVE" --format="value(account)" --limit=1 --quiet)"
if [[ -z "${ACTIVE_ACCOUNT}" ]]; then
  echo "ERROR: No active gcloud account found. Run 'gcloud auth login' first." >&2
  exit 1
fi
echo "Authenticated as: ${ACTIVE_ACCOUNT}"

log "1/9 Deleting Cloud Run service (${SERVICE_NAME})..."
# Check whether the Cloud Run service exists before deleting it.
if gcloud run services describe "${SERVICE_NAME}" --region="${REGION}" --project="${PROJECT_ID}" --format="value(metadata.name)" --quiet >/dev/null 2>&1; then
  # Delete the Relay Cloud Run service in asia-south1.
  gcloud run services delete "${SERVICE_NAME}" --region="${REGION}" --project="${PROJECT_ID}" --quiet
else
  echo "Cloud Run service not found: ${SERVICE_NAME}"
fi

log "2/9 Deleting Cloud Monitoring alert policies for ${SERVICE_NAME}..."
# List all Cloud Monitoring alert policy resource names tagged for relay-web.
POLICY_NAMES="$(gcloud monitoring policies list --project="${PROJECT_ID}" --filter="user_label.service=\"${SERVICE_NAME}\"" --limit=50 --format="value(name)" --quiet || true)"
for POLICY_NAME in ${POLICY_NAMES}; do
  # Delete the matched Cloud Monitoring alert policy.
  gcloud monitoring policies delete "${POLICY_NAME}" --project="${PROJECT_ID}" --quiet || true
done

log "3/9 Deleting logs-based metric (${METRIC_NAME})..."
# Check whether the logs-based metric exists before deleting it.
if gcloud logging metrics describe "${METRIC_NAME}" --project="${PROJECT_ID}" --format="value(name)" --quiet >/dev/null 2>&1; then
  # Delete the relay_gemini_errors logs-based metric.
  gcloud logging metrics delete "${METRIC_NAME}" --project="${PROJECT_ID}" --quiet
else
  echo "Logs-based metric not found: ${METRIC_NAME}"
fi

log "4/9 Deleting Artifact Registry repository (${AR_REPO})..."
# Check whether the Artifact Registry repository exists before deleting it.
if gcloud artifacts repositories describe "${AR_REPO}" --location="${REGION}" --project="${PROJECT_ID}" --format="value(name)" --quiet >/dev/null 2>&1; then
  # Delete the Artifact Registry repository and its container images.
  gcloud artifacts repositories delete "${AR_REPO}" --location="${REGION}" --project="${PROJECT_ID}" --quiet
else
  echo "Artifact Registry repository not found: ${AR_REPO}"
fi

log "5/9 Deleting Secret Manager secret (${SECRET_SESSION})..."
# Check whether the Secret Manager secret exists before deleting it.
if gcloud secrets describe "${SECRET_SESSION}" --project="${PROJECT_ID}" --format="value(name)" --quiet >/dev/null 2>&1; then
  # Delete the session signing secret and destroy all versions.
  gcloud secrets delete "${SECRET_SESSION}" --project="${PROJECT_ID}" --quiet
else
  echo "Secret not found: ${SECRET_SESSION}"
fi

log "6/9 Deleting Cloud Build staging bucket (gs://${BUILD_BUCKET})..."
# Check whether the staging bucket exists before deleting its contents and bucket.
if gcloud storage buckets describe "gs://${BUILD_BUCKET}" --project="${PROJECT_ID}" --format="value(name)" --quiet >/dev/null 2>&1; then
  # Recursively delete all staged objects and the bucket itself.
  gcloud storage rm --recursive "gs://${BUILD_BUCKET}" --project="${PROJECT_ID}" --quiet
else
  echo "Bucket not found: gs://${BUILD_BUCKET}"
fi

log "7/9 Removing project IAM bindings for Relay service accounts..."
if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  echo "Skipping project-level IAM binding removal in LAB_SANDBOX_MODE (pre-bound lab SAs are never modified)."
else
  for ROLE in roles/aiplatform.user roles/datastore.user roles/logging.logWriter roles/monitoring.metricWriter; do
    # Remove project IAM role binding from the runtime service account if present.
    gcloud projects remove-iam-policy-binding "${PROJECT_ID}" --member="serviceAccount:${RUN_SA_EMAIL}" --role="${ROLE}" --all --quiet >/dev/null 2>&1 || true
  done
  for ROLE in roles/run.developer roles/logging.logWriter roles/serviceusage.serviceUsageConsumer; do
    # Remove project IAM role binding from the build service account if present.
    gcloud projects remove-iam-policy-binding "${PROJECT_ID}" --member="serviceAccount:${BUILD_SA_EMAIL}" --role="${ROLE}" --all --quiet >/dev/null 2>&1 || true
  done
fi

log "8/9 Deleting dedicated service accounts..."
# Check whether the runtime service account exists before deleting it.
if gcloud iam service-accounts describe "${RUN_SA_EMAIL}" --project="${PROJECT_ID}" --format="value(email)" --quiet >/dev/null 2>&1; then
  # Delete the Relay Cloud Run runtime service account.
  gcloud iam service-accounts delete "${RUN_SA_EMAIL}" --project="${PROJECT_ID}" --quiet
fi
# Check whether the build service account exists before deleting it.
if gcloud iam service-accounts describe "${BUILD_SA_EMAIL}" --project="${PROJECT_ID}" --format="value(email)" --quiet >/dev/null 2>&1; then
  # Delete the Relay Cloud Build deployment service account.
  gcloud iam service-accounts delete "${BUILD_SA_EMAIL}" --project="${PROJECT_ID}" --quiet
fi

log "9/9 Deleting Relay Monthly Budget Cap..."
# Look up the billing account linked to the project.
BILLING_ACCOUNT_NAME="$(gcloud billing projects describe "${PROJECT_ID}" --format="value(billingAccountName)" --quiet || true)"
if [[ -n "${BILLING_ACCOUNT_NAME}" ]]; then
  BILLING_ACCOUNT_ID="${BILLING_ACCOUNT_NAME#billingAccounts/}"
  if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
    # Find and remove any budget matching Relay Monthly Budget Cap if accessible; otherwise skip cleanly.
    if BUDGET_NAME="$(gcloud billing budgets list --billing-account="${BILLING_ACCOUNT_ID}" --filter="displayName=\"${BUDGET_DISPLAY_NAME}\"" --limit=5 --format="value(name)" --quiet 2>/dev/null)"; then
      for B in ${BUDGET_NAME}; do
        # Delete the Relay monthly billing budget.
        gcloud billing budgets delete "${B}" --billing-account="${BILLING_ACCOUNT_ID}" --quiet 2>/dev/null || true
      done
    else
      echo "Skipping billing budget cleanup on restricted lab billing account ${BILLING_ACCOUNT_ID}."
    fi
  else
    # Find the budget resource name matching Relay Monthly Budget Cap.
    BUDGET_NAME="$(gcloud billing budgets list --billing-account="${BILLING_ACCOUNT_ID}" --filter="displayName=\"${BUDGET_DISPLAY_NAME}\"" --limit=5 --format="value(name)" --quiet || true)"
    for B in ${BUDGET_NAME}; do
      # Delete the Relay monthly billing budget.
      gcloud billing budgets delete "${B}" --billing-account="${BILLING_ACCOUNT_ID}" --quiet || true
    done
  fi
fi

log "Teardown complete!"
echo "Preserved Firestore database '(default)' in ${PROJECT_ID} to avoid accidental user-data deletion."
