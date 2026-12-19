#!/usr/bin/env bash
# Idempotent setup for Relay Cloud Logging log-based metrics and Cloud Monitoring alert policies.
# All gcloud commands below are GA. Pass NOTIFICATION_CHANNELS="projects/.../notificationChannels/..." to attach email/Slack channels.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

PROJECT_ID="${PROJECT_ID:-geminisprint26del-4654}"
SERVICE_NAME="${SERVICE_NAME:-relay-web}"
METRIC_NAME="relay_gemini_errors"
NOTIFICATION_CHANNELS="${NOTIFICATION_CHANNELS:-}"

log() {
  printf "\n[%s] %s\n" "$(date '+%H:%M:%S')" "$1"
}

log "0/3 Checking active gcloud authentication..."
# Verify an active gcloud account is configured before creating metrics or alert policies.
ACTIVE_ACCOUNT="$(gcloud auth list --filter="status:ACTIVE" --format="value(account)" --limit=1 --quiet)"
if [[ -z "${ACTIVE_ACCOUNT}" ]]; then
  echo "ERROR: No active gcloud account found. Run 'gcloud auth login' first, then re-run ./infra/setup-observability.sh." >&2
  exit 1
fi
echo "Authenticated as: ${ACTIVE_ACCOUNT}"

log "1/3 Creating log-based counter metric (${METRIC_NAME})..."
# Check whether the relay_gemini_errors logs-based metric already exists.
if ! gcloud logging metrics describe "${METRIC_NAME}" --project="${PROJECT_ID}" --format="value(name)" --quiet >/dev/null 2>&1; then
  # Create the logs-based counter metric tracking failed server-side Gemini brief generations.
  gcloud logging metrics create "${METRIC_NAME}" \
    --description="Count of failed Gemini brief generation calls on Relay Cloud Run" \
    --log-filter="resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${SERVICE_NAME}\" AND severity=\"ERROR\" AND jsonPayload.message=\"Gemini brief generation failed\"" \
    --project="${PROJECT_ID}" \
    --quiet
else
  echo "Logs-based metric already exists: ${METRIC_NAME}"
fi

log "2/3 Creating Cloud Monitoring alert policies (idempotent)..."
# List existing alert policy display names so duplicate policies are not created.
EXISTING_POLICIES="$(gcloud monitoring policies list --project="${PROJECT_ID}" --limit=100 --format="value(displayName)" --quiet)"

for POLICY_FILE in "${SCRIPT_DIR}"/alerts/*.json; do
  DISPLAY_NAME="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).displayName)" "${POLICY_FILE}")"
  if echo "${EXISTING_POLICIES}" | grep -Fxq "${DISPLAY_NAME}"; then
    echo "Alert policy already exists: ${DISPLAY_NAME}"
    continue
  fi

  if [[ -n "${NOTIFICATION_CHANNELS}" ]]; then
    # Create the Cloud Monitoring alert policy from JSON with attached notification channels.
    gcloud monitoring policies create \
      --policy-from-file="${POLICY_FILE}" \
      --notification-channels="${NOTIFICATION_CHANNELS}" \
      --project="${PROJECT_ID}" \
      --quiet
  else
    # Create the Cloud Monitoring alert policy from JSON without notification channels (viewable in Cloud Console).
    gcloud monitoring policies create \
      --policy-from-file="${POLICY_FILE}" \
      --project="${PROJECT_ID}" \
      --quiet
  fi
done

log "3/3 Observability setup complete!"
cat <<EOF

Useful read-only Cloud Logging commands for ${SERVICE_NAME}:
  # Recent ERROR logs
  gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="${SERVICE_NAME}" AND severity>=ERROR' --project=${PROJECT_ID} --limit=20 --format="table(timestamp,severity,jsonPayload.message,jsonPayload.error)" --quiet

  # Recent created briefs (metadata only — raw transcripts are never logged)
  gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="${SERVICE_NAME}" AND jsonPayload.message="Brief created"' --project=${PROJECT_ID} --limit=20 --format="table(timestamp,jsonPayload.sourceApp,jsonPayload.turnCount,jsonPayload.modelUsed)" --quiet
EOF
