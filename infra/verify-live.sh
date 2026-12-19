#!/usr/bin/env bash
# Live smoke verification for the deployed Relay Cloud Run service.

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-geminisprint26del-4654}"
REGION="${REGION:-asia-south1}"
SERVICE_NAME="${SERVICE_NAME:-relay-web}"

# Retrieve the live HTTPS URL for the deployed Cloud Run service.
SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --region="${REGION}" --project="${PROJECT_ID}" --format="value(status.url)" --quiet)"

if [[ -z "${SERVICE_URL}" ]]; then
  echo "ERROR: Could not resolve Cloud Run URL for ${SERVICE_NAME} in ${REGION}." >&2
  exit 1
fi

echo "Verifying live service at: ${SERVICE_URL}"

# 1. /api/health must return 200 with mode=production
HEALTH_BODY="$(curl -sf "${SERVICE_URL}/api/health")"
echo "1. GET /api/health -> ${HEALTH_BODY}"
echo "${HEALTH_BODY}" | grep -q '"status":"ok"'
echo "${HEALTH_BODY}" | grep -q '"mode":"production"'

# 2. Unauthenticated GET /api/briefs must return 401
UNAUTH_CODE="$(curl -s -o /dev/null -w "%{http_code}" "${SERVICE_URL}/api/briefs")"
echo "2. Unauthenticated GET /api/briefs -> HTTP ${UNAUTH_CODE}"
if [[ "${UNAUTH_CODE}" != "401" ]]; then
  echo "ERROR: Expected 401 on unauthenticated /api/briefs, got ${UNAUTH_CODE}" >&2
  exit 1
fi

# 3. Dev sign-in must be rejected with 403 in production
DEV_LOGIN_CODE="$(curl -s -o /dev/null -w "%{http_code}" -X POST "${SERVICE_URL}/api/auth/session" -H "Content-Type: application/json" -d '{"mode":"dev"}')"
echo "3. POST /api/auth/session (mode=dev) -> HTTP ${DEV_LOGIN_CODE}"
if [[ "${DEV_LOGIN_CODE}" != "403" ]]; then
  echo "ERROR: Expected 403 for dev login in production, got ${DEV_LOGIN_CODE}" >&2
  exit 1
fi

# 4. Dashboard / must return 200
HOME_CODE="$(curl -s -o /dev/null -w "%{http_code}" "${SERVICE_URL}/")"
echo "4. GET / -> HTTP ${HOME_CODE}"
if [[ "${HOME_CODE}" != "200" ]]; then
  echo "ERROR: Expected 200 on /, got ${HOME_CODE}" >&2
  exit 1
fi

# 5. Connect Extension /connect must return 200
CONNECT_CODE="$(curl -s -o /dev/null -w "%{http_code}" "${SERVICE_URL}/connect")"
echo "5. GET /connect -> HTTP ${CONNECT_CODE}"
if [[ "${CONNECT_CODE}" != "200" ]]; then
  echo "ERROR: Expected 200 on /connect, got ${CONNECT_CODE}" >&2
  exit 1
fi

cat <<EOF

All live checks PASSED!

Public Relay URLs:
  - Web App Dashboard:  ${SERVICE_URL}/
  - Connect Extension:  ${SERVICE_URL}/connect
  - Health Check:       ${SERVICE_URL}/api/health

Next step to pair your Chrome extension:
  1. Open ${SERVICE_URL}/connect and sign in with Google.
  2. Keep that tab open, click the Relay icon in your Chrome toolbar, and click "Connect Browser".
  3. Open any AI chat app and click "Brief This Chat" to create your first handoff brief.
EOF
