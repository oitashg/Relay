#!/usr/bin/env bash
# Idempotent GCP infrastructure bootstrap for Relay.
# Target project: geminisprint26del-4654 | Default region: asia-south1 (Mumbai)
# Monthly budget cap: $5.00 USD (override BUDGET_AMOUNT if billing currency differs, e.g. BUDGET_AMOUNT=450INR)

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-geminisprint26del-4654}"
REGION="${REGION:-asia-south1}"
LAB_SANDBOX_MODE="${LAB_SANDBOX_MODE:-false}"
RUN_SA_NAME="relay-run-sa"
BUILD_SA_NAME="relay-build-sa"
RUN_SA_EMAIL="${RUN_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
BUILD_SA_EMAIL="${BUILD_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
AR_REPO="relay"
BUILD_BUCKET="${PROJECT_ID}-relay-build"
SECRET_SESSION="relay-session-secret"
BUDGET_DISPLAY_NAME="Relay Monthly Budget Cap"
BUDGET_AMOUNT="${BUDGET_AMOUNT:-5USD}"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/relay-setup.XXXXXX")"
trap 'rm -rf "${TMP_DIR}"' EXIT

log() {
  printf "\n[%s] %s\n" "$(date '+%H:%M:%S')" "$1"
}

log "0/9 Checking active gcloud authentication..."
# Verify an active gcloud user account is configured before mutating GCP state.
ACTIVE_ACCOUNT="$(gcloud auth list --filter="status:ACTIVE" --format="value(account)" --limit=1 --quiet)"
if [[ -z "${ACTIVE_ACCOUNT}" ]]; then
  echo "ERROR: No active gcloud account found. Run 'gcloud auth login' first, then re-run ./infra/setup.sh." >&2
  exit 1
fi
echo "Authenticated as: ${ACTIVE_ACCOUNT}"

log "1/9 Configuring default gcloud project and region..."
# Set the default GCP project in the active gcloud configuration.
gcloud config set project "${PROJECT_ID}" --quiet
# Set the default Cloud Run region to asia-south1.
gcloud config set run/region "${REGION}" --quiet
# Set the default Artifact Registry location to asia-south1.
gcloud config set artifacts/location "${REGION}" --quiet

log "2/9 Enabling required Google Cloud APIs (idempotent)..."
# Enable Cloud Run, Vertex AI, Firestore, Secret Manager, Artifact Registry, Cloud Build, Identity Platform, Observability, Billing Budgets, and IAM APIs.
gcloud services enable \
  run.googleapis.com \
  aiplatform.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  identitytoolkit.googleapis.com \
  logging.googleapis.com \
  monitoring.googleapis.com \
  cloudbilling.googleapis.com \
  billingbudgets.googleapis.com \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  --project="${PROJECT_ID}" \
  --quiet

if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  log "3/9 Resolving pre-bound lab service accounts (LAB_SANDBOX_MODE=true)..."
  echo "WARNING (LAB_SANDBOX_MODE=true, see ADR-013): Using the lab's pre-bound service accounts because project IAM admin roles are restricted on this sandbox."
  # Look up the numeric project ID required to construct pre-bound Compute and Cloud Build SA emails.
  PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format="value(projectNumber)" --quiet)"
  if [[ -z "${PROJECT_NUMBER}" ]]; then
    echo "ERROR: Could not resolve project number for ${PROJECT_ID}." >&2
    exit 1
  fi
  RUN_SA_EMAIL="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
  CLOUDBUILD_DEFAULT_SA="${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com"
  BUILD_SA_EMAIL="${CLOUDBUILD_DEFAULT_SA}"
  echo "Skipping custom SA creation; using pre-bound lab SAs:"
  echo "  Runtime SA: ${RUN_SA_EMAIL}"
  echo "  Build SA:   ${CLOUDBUILD_DEFAULT_SA} (Cloud Build default)"
else
  log "3/9 Creating dedicated least-privilege service accounts..."
  # Check whether the Cloud Run runtime service account already exists.
  if ! gcloud iam service-accounts describe "${RUN_SA_EMAIL}" --project="${PROJECT_ID}" --format="value(email)" --quiet >/dev/null 2>&1; then
    # Create the dedicated Cloud Run runtime service account.
    gcloud iam service-accounts create "${RUN_SA_NAME}" \
      --display-name="Relay Cloud Run Runtime SA" \
      --description="Least-privilege runtime identity for Relay web app and API" \
      --project="${PROJECT_ID}" \
      --quiet
  else
    echo "Service account already exists: ${RUN_SA_EMAIL}"
  fi

  # Check whether the Cloud Build deployment service account already exists.
  if ! gcloud iam service-accounts describe "${BUILD_SA_EMAIL}" --project="${PROJECT_ID}" --format="value(email)" --quiet >/dev/null 2>&1; then
    # Create the dedicated Cloud Build deployment service account.
    gcloud iam service-accounts create "${BUILD_SA_NAME}" \
      --display-name="Relay Cloud Build Deploy SA" \
      --description="Least-privilege CI/CD identity for building and deploying Relay" \
      --project="${PROJECT_ID}" \
      --quiet
  else
    echo "Service account already exists: ${BUILD_SA_EMAIL}"
  fi
fi

if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  log "4/9 Skipping project-level IAM bindings (LAB_SANDBOX_MODE=true)..."
  echo "Using lab-provisioned bindings (${RUN_SA_EMAIL} has roles/editor; ${CLOUDBUILD_DEFAULT_SA} has roles/cloudbuild.builds.builder)."
else
  log "4/9 Applying least-privilege IAM bindings..."
  # Grant runtime SA permission to invoke Gemini on Vertex AI without a static API key.
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${RUN_SA_EMAIL}" \
    --role="roles/aiplatform.user" \
    --condition=None \
    --quiet

  # Grant runtime SA permission to read and write structured briefs in Firestore.
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${RUN_SA_EMAIL}" \
    --role="roles/datastore.user" \
    --condition=None \
    --quiet

  # Grant runtime SA permission to emit structured application logs to Cloud Logging.
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${RUN_SA_EMAIL}" \
    --role="roles/logging.logWriter" \
    --condition=None \
    --quiet

  # Grant runtime SA permission to write custom application metrics to Cloud Monitoring.
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${RUN_SA_EMAIL}" \
    --role="roles/monitoring.metricWriter" \
    --condition=None \
    --quiet

  # Grant build SA permission to deploy Cloud Run service revisions.
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${BUILD_SA_EMAIL}" \
    --role="roles/run.developer" \
    --condition=None \
    --quiet

  # Grant build SA permission to stream Cloud Build execution logs to Cloud Logging.
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${BUILD_SA_EMAIL}" \
    --role="roles/logging.logWriter" \
    --condition=None \
    --quiet

  # Grant build SA Service Usage Consumer permission required for Cloud Build and Cloud Run deployments.
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${BUILD_SA_EMAIL}" \
    --role="roles/serviceusage.serviceUsageConsumer" \
    --condition=None \
    --quiet

  # Allow build SA to act as only the runtime SA when deploying Cloud Run revisions.
  gcloud iam service-accounts add-iam-policy-binding "${RUN_SA_EMAIL}" \
    --member="serviceAccount:${BUILD_SA_EMAIL}" \
    --role="roles/iam.serviceAccountUser" \
    --condition=None \
    --project="${PROJECT_ID}" \
    --quiet
fi

log "5/9 Provisioning regional Cloud Build source staging bucket (7-day auto-delete)..."
cat > "${TMP_DIR}/bucket-lifecycle.json" <<'EOF'
{
  "rule": [
    {
      "action": { "type": "Delete" },
      "condition": { "age": 7 }
    }
  ]
}
EOF

# Check whether the regional Cloud Build staging bucket already exists.
if ! gcloud storage buckets describe "gs://${BUILD_BUCKET}" --project="${PROJECT_ID}" --format="json(name)" --quiet >/dev/null 2>&1; then
  # Create the regional staging bucket with uniform access, public access prevention, 0s soft-delete, and 7-day auto-delete lifecycle.
  gcloud storage buckets create "gs://${BUILD_BUCKET}" \
    --location="${REGION}" \
    --uniform-bucket-level-access \
    --public-access-prevention \
    --soft-delete-duration=0 \
    --lifecycle-file="${TMP_DIR}/bucket-lifecycle.json" \
    --project="${PROJECT_ID}" \
    --quiet
else
  echo "Bucket already exists: gs://${BUILD_BUCKET}"
  # Ensure existing staging bucket enforces the 7-day auto-delete lifecycle and zero soft-delete retention.
  gcloud storage buckets update "gs://${BUILD_BUCKET}" \
    --lifecycle-file="${TMP_DIR}/bucket-lifecycle.json" \
    --soft-delete-duration=0 \
    --project="${PROJECT_ID}" \
    --quiet
fi

if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  # Grant the default Compute Engine SA objectAdmin scoped strictly to the staging bucket.
  gcloud storage buckets add-iam-policy-binding "gs://${BUILD_BUCKET}" \
    --member="serviceAccount:${RUN_SA_EMAIL}" \
    --role="roles/storage.objectAdmin" \
    --condition=None \
    --project="${PROJECT_ID}" \
    --quiet

  # Grant the legacy Cloud Build SA objectAdmin on the staging bucket if that SA exists in the project.
  gcloud storage buckets add-iam-policy-binding "gs://${BUILD_BUCKET}" \
    --member="serviceAccount:${CLOUDBUILD_DEFAULT_SA}" \
    --role="roles/storage.objectAdmin" \
    --condition=None \
    --project="${PROJECT_ID}" \
    --quiet || echo "Note: ${CLOUDBUILD_DEFAULT_SA} not present; using ${RUN_SA_EMAIL} for Cloud Build."
else
  # Grant build SA objectAdmin scoped strictly to the Cloud Build staging bucket.
  gcloud storage buckets add-iam-policy-binding "gs://${BUILD_BUCKET}" \
    --member="serviceAccount:${BUILD_SA_EMAIL}" \
    --role="roles/storage.objectAdmin" \
    --condition=None \
    --project="${PROJECT_ID}" \
    --quiet

  # Grant build SA storage.buckets.get on the staging bucket so Cloud Build preflight validation succeeds.
  gcloud storage buckets add-iam-policy-binding "gs://${BUILD_BUCKET}" \
    --member="serviceAccount:${BUILD_SA_EMAIL}" \
    --role="roles/storage.legacyBucketReader" \
    --condition=None \
    --project="${PROJECT_ID}" \
    --quiet
fi

log "6/9 Provisioning Firestore Native database in ${REGION}..."
# Check whether the default Firestore database already exists.
if ! gcloud firestore databases describe --database="(default)" --project="${PROJECT_ID}" --format="json(name)" --quiet >/dev/null 2>&1; then
  # Create the Firestore Native Standard database in asia-south1 (free tier eligible).
  gcloud firestore databases create \
    --database="(default)" \
    --location="${REGION}" \
    --type=firestore-native \
    --edition=standard \
    --project="${PROJECT_ID}" \
    --quiet
else
  echo "Firestore database (default) already exists."
fi

log "7/9 Provisioning Artifact Registry repository and cleanup policy..."
# Check whether the Artifact Registry Docker repository already exists.
if ! gcloud artifacts repositories describe "${AR_REPO}" --location="${REGION}" --project="${PROJECT_ID}" --format="json(name)" --quiet >/dev/null 2>&1; then
  # Create the regional Artifact Registry Docker repository for Relay container images.
  gcloud artifacts repositories create "${AR_REPO}" \
    --location="${REGION}" \
    --repository-format=docker \
    --description="Relay container images" \
    --project="${PROJECT_ID}" \
    --quiet
else
  echo "Artifact Registry repository already exists: ${AR_REPO}"
fi

cat > "${TMP_DIR}/ar-cleanup-policy.json" <<'EOF'
[
  {
    "name": "delete-old-images",
    "action": { "type": "Delete" },
    "condition": {
      "tagState": "any",
      "olderThan": "604800s"
    }
  },
  {
    "name": "keep-latest-two",
    "action": { "type": "Keep" },
    "mostRecentVersions": {
      "keepCount": 2
    }
  }
]
EOF

# Preview the Artifact Registry cleanup policy with dry-run before applying it.
gcloud artifacts repositories set-cleanup-policies "${AR_REPO}" \
  --location="${REGION}" \
  --policy="${TMP_DIR}/ar-cleanup-policy.json" \
  --dry-run \
  --project="${PROJECT_ID}" \
  --quiet

# Apply the Artifact Registry cleanup policy to keep only the 2 most recent image versions (stays under 500 MB free tier).
gcloud artifacts repositories set-cleanup-policies "${AR_REPO}" \
  --location="${REGION}" \
  --policy="${TMP_DIR}/ar-cleanup-policy.json" \
  --project="${PROJECT_ID}" \
  --quiet

if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  echo "Skipping repository-level AR IAM bindings in LAB_SANDBOX_MODE=true (pre-bound SAs already have AR upload/download access)."
else
  # Grant build SA writer access scoped strictly to the Relay Artifact Registry repository.
  gcloud artifacts repositories add-iam-policy-binding "${AR_REPO}" \
    --location="${REGION}" \
    --member="serviceAccount:${BUILD_SA_EMAIL}" \
    --role="roles/artifactregistry.writer" \
    --condition=None \
    --project="${PROJECT_ID}" \
    --quiet

  # Grant runtime SA reader access scoped strictly to the Relay Artifact Registry repository.
  gcloud artifacts repositories add-iam-policy-binding "${AR_REPO}" \
    --location="${REGION}" \
    --member="serviceAccount:${RUN_SA_EMAIL}" \
    --role="roles/artifactregistry.reader" \
    --condition=None \
    --project="${PROJECT_ID}" \
    --quiet
fi

log "8/9 Provisioning regional Secret Manager secret (${SECRET_SESSION})..."
# Check whether the Relay session signing secret already exists.
if ! gcloud secrets describe "${SECRET_SESSION}" --project="${PROJECT_ID}" --format="json(name)" --quiet >/dev/null 2>&1; then
  # Create the session signing secret replicated strictly inside asia-south1.
  gcloud secrets create "${SECRET_SESSION}" \
    --replication-policy=user-managed \
    --locations="${REGION}" \
    --project="${PROJECT_ID}" \
    --quiet
else
  echo "Secret already exists: ${SECRET_SESSION}"
fi

# Check whether an enabled version already exists for the session signing secret.
EXISTING_VERSION="$(gcloud secrets versions list "${SECRET_SESSION}" --filter="state:ENABLED" --limit=1 --format="value(name)" --project="${PROJECT_ID}" --quiet)"
if [[ -z "${EXISTING_VERSION}" ]]; then
  # Generate a 256-bit random signing secret and store it in Secret Manager without printing or writing it to disk.
  openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add "${SECRET_SESSION}" --data-file=- --project="${PROJECT_ID}" --quiet
else
  echo "Enabled secret version already exists for ${SECRET_SESSION}; skipping rotation."
fi

# Grant runtime SA secretAccessor scoped strictly to relay-session-secret.
gcloud secrets add-iam-policy-binding "${SECRET_SESSION}" \
  --member="serviceAccount:${RUN_SA_EMAIL}" \
  --role="roles/secretmanager.secretAccessor" \
  --condition=None \
  --project="${PROJECT_ID}" \
  --quiet

log "9/9 Configuring monthly Billing Budget alert (${BUDGET_AMOUNT})..."
# Look up the billing account linked to the project.
BILLING_ACCOUNT_NAME="$(gcloud billing projects describe "${PROJECT_ID}" --format="value(billingAccountName)" --quiet || true)"
BUDGET_STATUS="${BUDGET_DISPLAY_NAME} (${BUDGET_AMOUNT} @ 50%/90%/100%)"
if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  if [[ -z "${BILLING_ACCOUNT_NAME}" ]]; then
    echo "WARNING (LAB_SANDBOX_MODE): Could not read billing account for ${PROJECT_ID}; monitor spend in Cloud Console -> Billing."
    BUDGET_STATUS="Skipped (shared/restricted lab billing account — monitor spend in Cloud Console -> Billing)"
  else
    BILLING_ACCOUNT_ID="${BILLING_ACCOUNT_NAME#billingAccounts/}"
    if EXISTING_BUDGETS="$(gcloud billing budgets list --billing-account="${BILLING_ACCOUNT_ID}" --limit=50 --format="value(displayName)" --quiet 2>/dev/null)"; then
      if ! echo "${EXISTING_BUDGETS}" | grep -Fxq "${BUDGET_DISPLAY_NAME}"; then
        # Attempt to create the monthly budget on the linked billing account; warn gracefully if lab account lacks Billing Admin.
        if ! gcloud billing budgets create \
          --billing-account="${BILLING_ACCOUNT_ID}" \
          --display-name="${BUDGET_DISPLAY_NAME}" \
          --budget-amount="${BUDGET_AMOUNT}" \
          --calendar-period=month \
          --filter-projects="projects/${PROJECT_ID}" \
          --threshold-rule=percent=0.50,basis=current-spend \
          --threshold-rule=percent=0.90,basis=current-spend \
          --threshold-rule=percent=1.00,basis=current-spend \
          --threshold-rule=percent=1.00,basis=forecasted-spend \
          --quiet; then
          echo "WARNING (LAB_SANDBOX_MODE): Permission denied creating budget on shared lab billing account ${BILLING_ACCOUNT_ID}; monitor spend in Cloud Console -> Billing."
          BUDGET_STATUS="Skipped (Billing Admin restricted on ${BILLING_ACCOUNT_ID} — monitor spend in Cloud Console -> Billing)"
        fi
      else
        echo "Billing budget already exists: ${BUDGET_DISPLAY_NAME}"
      fi
    else
      echo "WARNING (LAB_SANDBOX_MODE): Permission denied listing/creating budgets on shared lab billing account ${BILLING_ACCOUNT_ID}; monitor spend in Cloud Console -> Billing."
      BUDGET_STATUS="Skipped (Billing Admin restricted on ${BILLING_ACCOUNT_ID} — monitor spend in Cloud Console -> Billing)"
    fi
  fi
else
  if [[ -z "${BILLING_ACCOUNT_NAME}" ]]; then
    echo "ERROR: Project ${PROJECT_ID} does not have an active linked billing account." >&2
    exit 1
  fi
  BILLING_ACCOUNT_ID="${BILLING_ACCOUNT_NAME#billingAccounts/}"

  # Check whether the Relay Monthly Budget Cap already exists to avoid duplicate budgets.
  if ! gcloud billing budgets list --billing-account="${BILLING_ACCOUNT_ID}" --limit=50 --format="value(displayName)" --quiet | grep -Fxq "${BUDGET_DISPLAY_NAME}"; then
    # Create the monthly budget with alerts at 50%, 90%, and 100% current spend plus 100% forecasted spend.
    gcloud billing budgets create \
      --billing-account="${BILLING_ACCOUNT_ID}" \
      --display-name="${BUDGET_DISPLAY_NAME}" \
      --budget-amount="${BUDGET_AMOUNT}" \
      --calendar-period=month \
      --filter-projects="projects/${PROJECT_ID}" \
      --threshold-rule=percent=0.50,basis=current-spend \
      --threshold-rule=percent=0.90,basis=current-spend \
      --threshold-rule=percent=1.00,basis=current-spend \
      --threshold-rule=percent=1.00,basis=forecasted-spend \
      --quiet
  else
    echo "Billing budget already exists: ${BUDGET_DISPLAY_NAME}"
  fi
fi

NEXT_DEPLOY_CMD="./infra/deploy.sh"
if [[ "${LAB_SANDBOX_MODE}" == "true" ]]; then
  NEXT_DEPLOY_CMD="LAB_SANDBOX_MODE=true ./infra/deploy.sh"
fi

log "Bootstrap complete!"
cat <<EOF

Provisioned resources for project ${PROJECT_ID} (${REGION}):
  - Mode:               LAB_SANDBOX_MODE=${LAB_SANDBOX_MODE}
  - Runtime SA:         ${RUN_SA_EMAIL}
  - Build/Deploy SA:    ${BUILD_SA_EMAIL}
  - Staging Bucket:     gs://${BUILD_BUCKET} (7-day lifecycle, 0s soft-delete)
  - Firestore DB:       (default) [firestore-native, ${REGION}]
  - Artifact Registry:  ${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO} (keep latest 2)
  - Secret Manager:     ${SECRET_SESSION} [${REGION}]
  - Billing Budget:     ${BUDGET_STATUS}

Next step to deploy Relay:
  ${NEXT_DEPLOY_CMD}

Next manual step before Phase 3/5 end-user login:
  - In Google Cloud Console -> Identity Platform / Firebase Auth, enable the Google Sign-In provider for project ${PROJECT_ID}.
EOF
