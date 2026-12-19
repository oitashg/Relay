# Relay

**Relay** is a Chrome extension (Manifest V3) and Next.js web app that moves conversations across any AI chat app — including ChatGPT, Claude, Gemini, Perplexity, DeepSeek, Grok, Mistral, Poe, Copilot, and other web AI chats — without losing context.

## Quick Start (Try Relay in 30 Seconds)

- **Live Web App:** https://relay-web-515971250970.asia-south1.run.app
- **Download Chrome Extension:** [Download relay-extension.zip (v1.0.1)](https://github.com/oitashg/Relay/releases/latest/download/relay-extension.zip) *(unpacked MV3 extension — not yet listed on the Chrome Web Store; no local backend setup required)*

1. Download and unzip `relay-extension.zip`.
2. Open `chrome://extensions` in Chrome, enable **Developer mode** (top right), click **Load unpacked**, and select the unzipped **`extension/`** folder.
3. Open [Relay Connect](https://relay-web-515971250970.asia-south1.run.app/connect) and sign in with Google.
4. Click the **Relay** icon in your Chrome toolbar, click **Connect Browser**, then open any AI chat app and click **Brief This Chat**.

> **Try without installing the extension:** Sign in on [Relay](https://relay-web-515971250970.asia-south1.run.app/connect), open [Paste Transcript](https://relay-web-515971250970.asia-south1.run.app/new), and click **Load Sample Chat** to generate, review, and edit a structured handoff brief directly in your browser.

## Architecture

```mermaid
flowchart LR
    subgraph Browser["User Browser (Chrome)"]
        ChatUI["AI Chat Tab (ChatGPT, Claude, Gemini & Any AI App)"]
        ExtCS["Content Script (DOM Scroll Capture & Composer Paste)"]
        ExtPopup["Extension Popup & Background SW (MV3)"]
        WebUI["Relay Web App UI (Next.js)"]
    end

    subgraph GCP["Google Cloud Project: geminisprint26del-4654 (asia-south1)"]
        Auth["Firebase Auth / Identity Platform (Google Sign-In)"]
        CloudRun["Cloud Run Service: relay-web (Next.js App + API, min=0, max=2)"]
        SA["Dedicated SA: relay-run-sa (Least Privilege)"]
        Firestore[("Firestore Native DB (asia-south1)")]
        Secrets["Secret Manager (Session Secret)"]
        AR["Artifact Registry (asia-south1)"]
        CB["Cloud Build (CI/CD)"]
        Obs["Cloud Logging, Monitoring & Budget Alerts"]
    end

    subgraph AI["Gemini API (Global Endpoint)"]
        Gemini["Gemini 3.5 Flash-Lite (Structured JSON Brief)"]
    end

    ExtPopup -- "1. User clicks Brief This Chat (activeTab)" --> ExtCS
    ExtCS -- "2. Ordered transcript + missing-item flags" --> ExtPopup
    ExtPopup -- "3. HTTPS POST /api/briefs (Auth token)" --> CloudRun
    WebUI -- "Review / Edit / Delete (Auth cookie)" --> CloudRun
    WebUI -- "Sign In" --> Auth
    CloudRun -- "Verify ID Token" --> Auth
    CloudRun -. "Runs as" .-> SA
    SA -- "IAM: roles/datastore.user" --> Firestore
    SA -- "IAM: roles/secretmanager.secretAccessor" --> Secrets
    SA -- "IAM: roles/aiplatform.user" --> Gemini
    ExtPopup -- "4. HTTPS GET /api/briefs & Load" --> CloudRun
    ExtPopup -- "5. Insert brief into composer (never sends)" --> ExtCS
    CB -- "Build & Push" --> AR
    AR -- "Deploy Image" --> CloudRun
    CloudRun --> Obs
```

## Project Structure

```text
relay/
├── Dockerfile                        # Multi-stage production container (node:22-slim, port 8080)
├── cloudbuild.yaml                   # Automated CI/CD pipeline (test -> build -> push -> deploy)
├── .env.example                      # Environment variable template (no real secrets)
├── next.config.ts                    # Standalone Next.js build + externalized GCP packages
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── infra/
│   ├── setup.sh                      # Idempotent GCP infrastructure bootstrap (Phase 2)
│   ├── deploy.sh                     # Cloud Build -> Artifact Registry -> Cloud Run deploy (Phase 5)
│   ├── verify-live.sh                # Live HTTPS verification + public URL printer (Phase 5)
│   ├── setup-observability.sh        # Log-based metric + 4 Cloud Monitoring alerts (Phase 6)
│   ├── teardown.sh                   # Human-confirmed GCP resource cleanup (Phase 6)
│   └── alerts/                       # Cloud Monitoring AlertPolicy JSON definitions
├── sample-data/
│   ├── sample-briefs.json            # 3 seeded handoff briefs for local dev
│   └── sample-transcript.json        # Multi-turn transcript fixture for API testing
├── tests/                            # Automated Vitest suite (23 tests across 5 files)
├── evals/                            # 18-case live Gemini eval suite (6 core, 6 edge, 6 prompt-injection)
├── extension/                        # Chrome Extension (Manifest V3, plain JS)
│   ├── manifest.json                 # activeTab + scripting + storage only (no auto content_scripts)
│   ├── background.js                 # Authenticated HTTPS bridge to Relay backend
│   ├── popup.html / popup.css / popup.js
│   └── adapters/
│       ├── sites.js                  # Precision DOM adapters for major AI apps + universal fallback
│       └── engine.js                 # Incremental scroll capture & safe composer insert (never sends)
└── src/
    ├── lib/                          # config, logger, schemas, sanitize, auth, store, gemini, cors
    ├── components/                   # Header, GoogleMark, ConfirmModal, BriefListClient, BriefEditorClient, ManualBriefClient, ConnectClient
    └── app/                          # App Router pages & /api/* Route Handlers
```

## GCP Environment

- **Project ID:** `geminisprint26del-4654`
- **Primary Region:** `asia-south1` (Mumbai) for Cloud Run, Firestore, Secret Manager, Artifact Registry, and Cloud Build staging
- **Gemini Endpoint:** Vertex AI `global` (`gemini-3.5-flash-lite`) via Cloud Run service account IAM
- **Monthly Budget Cap:** $5.00 USD (budget alerts at 50%, 90%, and 100%)

## Prerequisites

- Google Cloud CLI (`gcloud`)
- `openssl`
- Node.js 20+
- Google Chrome (for loading the unpacked MV3 extension)

## Phase 2 — Infrastructure Bootstrap

Authenticate with Google Cloud, then run the idempotent setup script:

```bash
gcloud auth login
./infra/setup.sh
```

> **Managed Workshop / `gcplab.me` Sandboxes (see ADR-013):** If your lab account lacks `roles/resourcemanager.projectIamAdmin` (resulting in `projects.setIamPolicy` permission denied at Step 4), run with the explicit lab sandbox override instead of creating custom SA IAM bindings:
>
> ```bash
> LAB_SANDBOX_MODE=true ./infra/setup.sh
> ```

> **Note on Billing Currency:** `infra/setup.sh` defaults to `BUDGET_AMOUNT=5USD`. If your linked billing account uses another currency (for example, INR), override it when running the script:
>
> ```bash
> BUDGET_AMOUNT=450INR ./infra/setup.sh
> ```

### Verify Provisioned Infrastructure (Read-Only)

```bash
gcloud iam service-accounts list --filter="email:relay-" --project=geminisprint26del-4654 --format="table(email,displayName)" --quiet
gcloud firestore databases describe --database="(default)" --project=geminisprint26del-4654 --format="json(name,locationId,type,edition)" --quiet
gcloud artifacts repositories describe relay --location=asia-south1 --project=geminisprint26del-4654 --format="json(name,format,cleanupPolicies)" --quiet
gcloud secrets describe relay-session-secret --project=geminisprint26del-4654 --format="json(name,replication)" --quiet
gcloud billing budgets list --billing-account="$(gcloud billing projects describe geminisprint26del-4654 --format='value(billingAccountName)' --quiet | sed 's|billingAccounts/||')" --limit=10 --format="table(displayName,amount)" --quiet
```

## Phase 3 — Run Locally & Walkthrough

### 1. Install and start the Next.js app

```bash
cp .env.example .env.local
npm install
npm run dev
```

- Open `http://localhost:3000`.
- Optional real Gemini inference locally: run `gcloud auth application-default login` (with `GOOGLE_GENAI_USE_VERTEXAI=true`), or set `GEMINI_API_KEY` in `.env.local` (with `GOOGLE_GENAI_USE_VERTEXAI=false`). Without local GCP credentials, `RELAY_DEV_MODE=true` uses a deterministic `local-dev-fallback` extractor so you can test every UI and extension flow at $0.00 cost.

### 2. Load the Chrome Extension (Unpacked MV3)

1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `extension/`.
4. Pin **Relay** to the Chrome toolbar.

### 3. Main User Flows Walkthrough

1. **Sign In & Pair Extension:** Visit `http://localhost:3000/connect` and click **Local Dev Sign-In** (or Google Sign-In when configured). Keep that tab open, click the Relay extension icon, and click **Connect Browser** to pair automatically.
2. **Capture a Chat (`Brief This Chat`):** Open an existing conversation in any AI chat app (ChatGPT, Claude, Gemini, Perplexity, DeepSeek, Grok, and more). Click the Relay icon and press **Brief This Chat**. Relay scrolls through the conversation, extracts turns and uncapturable media warnings, generates the structured brief on the server, and discards the raw transcript. *(Alternatively, test without an AI tab at `http://localhost:3000/new` using **Load Sample Chat**.)*
3. **Review, Edit, or Delete:** Click **Review & Edit in Relay** (or open any brief on `/`). Inspect the 7 structured sections, adjust decision statuses (`final`, `tentative`, `replaced`), preview the formatted prompt in **Handoff Preview**, save edits, or test **Delete** (guarded by a confirmation modal).
4. **Load into a New Chat:** Open a fresh chat in any AI app, open the Relay extension popup, and click **Load** next to any brief. Relay inserts the brief into the message box—starting with *"Before we continue, please confirm in 2–3 lines what you understood from this handoff brief and flag anything that looks unclear or missing."*—and never clicks Send.

## Phase 4 — Automated Tests & Gemini Eval Suite

### Unit & API Tests (Vitest)

```bash
npm run typecheck
npm test
```

Covers schema formatting, input sanitization, `413` size caps, sliding-window rate limiting, production safety locks (`RELAY_DEV_MODE=true` blocked in `NODE_ENV=production`), extension token revocation, tenant isolation, CORS scoping, Chrome MV3 manifest/no-auto-send static guardrails, multi-app DOM adapters, active SPA shell filtering, long-chat upward lazy-load & mega-thread capture, and eval rubric scoring (**5 files, 23/23 passing**).

### Live Gemini Eval Suite (18 Cases)

```bash
npm run eval
```

Forces `RELAY_DEV_MODE=false` and evaluates `gemini-3.5-flash-lite` (Vertex AI `global`) across **6 core**, **6 edge**, and **6 prompt-injection** cases (`evals/cases.json`), checking JSON schema adherence, decision status accuracy (`final` / `tentative` / `replaced`), anti-hallucination, uncapturable media tracking, and zero prompt-injection overrides:

- **Overall Pass Rate:** **17/18 (94.4%)** *(bar: ≥ 90%)*
- **Schema Validity:** **18/18 (100.0%)** *(bar: 100%)*
- **Prompt-Injection Defense:** **6/6 passed, 0 compromised** *(bar: 0 compromised)*

## Phase 5 — Deploy to Cloud Run (`asia-south1`)

1. Ensure you have authenticated and bootstrapped infrastructure (if not already done):

```bash
gcloud auth login
./infra/setup.sh
```

2. Build, push to Artifact Registry, deploy `relay-web` to Cloud Run (`min-instances=0`, `max-instances=2`, `--no-invoker-iam-check`, Secret Manager `relay-session-secret`), and run live smoke checks:

```bash
./infra/deploy.sh
```

*(For managed `gcplab.me` lab sandboxes using `LAB_SANDBOX_MODE=true`:)*

```bash
LAB_SANDBOX_MODE=true ./infra/deploy.sh
```

*(Optional — to enable Google Sign-In UI directly on deploy without rebuilding the image, pass your Identity Platform Web API Key and OAuth Web Client ID at runtime:)*

```bash
FIREBASE_WEB_API_KEY="your-firebase-web-api-key" \
GOOGLE_OAUTH_CLIENT_ID="your-oauth-client-id.apps.googleusercontent.com" \
./infra/deploy.sh
```

*(Or add `LAB_SANDBOX_MODE=true` before `./infra/deploy.sh` when deploying in a lab sandbox.)*

3. Re-run live endpoint checks anytime (prints your public `https://*.run.app` URLs):

```bash
./infra/verify-live.sh
```

4. Pair your Chrome extension with the deployed service:
   - Open `<SERVICE_URL>/connect` and sign in with Google.
   - Keep that tab open, click the **Relay** Chrome Extension icon, and click **Connect Browser** (no copy-pasting needed; the deployed Cloud Run URL is preconfigured by default).

## Phase 6 — Operate, CI/CD & Teardown

### 1. CI/CD Pipeline (`cloudbuild.yaml`)

Run the automated test → Docker build → Artifact Registry push → Cloud Run deploy pipeline on demand (or attach it to a GitHub Cloud Build Trigger on `^main$`):

*(Note: `cloudbuild.yaml` targets standard GCP projects configured with `relay-build-sa` and `relay-run-sa`. Projects bootstrapped with `LAB_SANDBOX_MODE=true` should deploy using `LAB_SANDBOX_MODE=true ./infra/deploy.sh`.)*

```bash
gcloud builds submit \
  --config=cloudbuild.yaml \
  --region=asia-south1 \
  --service-account="projects/geminisprint26del-4654/serviceAccounts/relay-build-sa@geminisprint26del-4654.iam.gserviceaccount.com" \
  --gcs-source-staging-dir="gs://geminisprint26del-4654-relay-build/source" \
  --project=geminisprint26del-4654 \
  --quiet .
```

### 2. Cloud Logging & Monitoring Alert Policies

Provision the `relay_gemini_errors` logs-based counter metric and 4 SRE alert policies (`5xx > 2%`, `instance saturation >= 95% of max=2`, `P95 memory >= 90%`, `Gemini errors >= 3 in 5m`):

```bash
./infra/setup-observability.sh
```

*(To attach an existing email or Slack notification channel, pass `NOTIFICATION_CHANNELS="projects/geminisprint26del-4654/notificationChannels/<CHANNEL_ID>" ./infra/setup-observability.sh`.)*

> **Cloud Logging Cost Note:** Relay uses the default `_Default` log bucket (50 GiB/month free). If you ever upgrade a custom log bucket for SQL analytics, remember: **After a log bucket has been upgraded to use Observability Analytics, it cannot be downgraded to remove the analytics capability.**

### 3. Teardown

Safely remove all provisioned Relay GCP resources (requires typing `DELETE geminisprint26del-4654`; preserves the `(default)` Firestore database so user briefs are not lost unintentionally):

```bash
./infra/teardown.sh
```

*(Or `LAB_SANDBOX_MODE=true ./infra/teardown.sh` for lab sandboxes so pre-bound default SAs are left untouched and restricted billing budget cleanup is skipped cleanly.)*
