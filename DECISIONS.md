# Architecture & Engineering Decisions (`DECISIONS.md`)

This log records Relay's architectural choices, alternatives considered, and trade-offs across phases.

---

## ADR-001: Build Type — Web App with Gemini Features (vs. ADK Agentic App)

- **Decision:** Build Relay as a Next.js (TypeScript) web app + API with single-pass Gemini structured extraction, paired with a Chrome Extension (Manifest V3, plain JS).
- **Alternatives Considered:** Multi-step agentic workflow using Agent Development Kit (ADK) / Agent Runtime.
- **Trade-offs & Rationale:** Relay's AI job is deterministic, single-pass structured extraction from a captured transcript into 7 fixed handoff fields. It must never take autonomous actions, call external tools, or auto-send messages. Avoiding ADK keeps latency lower, eliminates extra runtime costs, and strictly respects the \$5/mo budget.

## ADR-002: Gemini Backend — Vertex AI (`global` endpoint) via IAM (vs. Gemini Developer API Key)

- **Decision:** Call `gemini-3.5-flash-lite` on Vertex AI (`location="global"`) from Cloud Run using the runtime service account's IAM role (`roles/aiplatform.user`).
- **Alternatives Considered:**
  1. Gemini Developer API with a static `GEMINI_API_KEY` stored in Secret Manager.
  2. Regional Vertex AI endpoint pinned strictly to `asia-south1`.
- **Trade-offs & Rationale:**
  - Using Vertex AI via IAM eliminates static API keys from Secret Manager, ensures prompt data is never used to train Google models, and consolidates all spend under project `geminisprint26del-4654`'s \$5 budget alert.
  - Using the `global` endpoint maximizes model availability for `gemini-3.5-flash-lite` (priced at \$0.30/1M input tokens and \$2.50/1M output tokens) with the trade-off that ML inference is routed globally rather than pinned strictly to Mumbai. Data at rest (Firestore, Secret Manager, Artifact Registry) remains in `asia-south1`.

## ADR-003: Persistence & Privacy — Discard Raw Transcripts Immediately

- **Decision:** Persist only the generated structured handoff brief and lightweight metadata (`sourceApp`, `turnCount`, `approxCharCount`, timestamps) in Firestore Native (`asia-south1`). Discard the raw transcript right after Gemini completes generation.
- **Alternatives Considered:** Storing full raw chat transcripts in Firestore or Cloud Storage.
- **Trade-offs & Rationale:** AI chats often contain sensitive code or private context; discarding raw transcripts minimizes data exposure, avoids Firestore's 1 MiB document size limit on huge chats, and eliminates Cloud Storage costs. Trade-off: users cannot re-generate a brief from an old chat without re-capturing it from the browser tab.

## ADR-004: Authentication — Firebase Auth / Identity Platform + Signed Extension Token

- **Decision:** Authenticate web app users via Firebase Auth / Identity Platform (Google Sign-In) and issue an HMAC-signed, revocable extension session token (`relay-session-secret` in Secret Manager) from `/api/auth/extension-token`.
- **Alternatives Considered:** Unauthenticated public API or a single shared passphrase.
- **Trade-offs & Rationale:** An unauthenticated Cloud Run endpoint exposes private briefs and allows public bots to drain the \$5 Gemini budget. Google Sign-In is free up to 50,000 MAU and provides clean per-user Firestore data isolation (`users/{uid}/briefs/{briefId}`). Trade-off: requires enabling the Google Sign-In provider in Cloud Console once before end-user login.

## ADR-005: Least-Privilege IAM — Dedicated Service Accounts & Resource-Scoped Bindings

- **Decision:** Create two dedicated service accounts (`relay-run-sa` for Cloud Run, `relay-build-sa` for Cloud Build) and scope sensitive permissions directly to individual resources.
- **Alternatives Considered:** Using the default Compute Engine service account (`<project-number>-compute@developer.gserviceaccount.com`) or project-wide `roles/editor` / `roles/owner`.
- **Trade-offs & Rationale:**
  - `relay-run-sa` receives only `roles/aiplatform.user`, `roles/datastore.user`, `roles/logging.logWriter`, `roles/monitoring.metricWriter` on the project, `roles/secretmanager.secretAccessor` only on `relay-session-secret`, and `roles/artifactregistry.reader` only on the `relay` AR repository.
  - `relay-build-sa` receives only `roles/run.developer`, `roles/logging.logWriter`, `roles/artifactregistry.writer` on `relay`, `roles/storage.objectAdmin` on the dedicated staging bucket, and `roles/iam.serviceAccountUser` strictly on `relay-run-sa`.
  - Reduces blast radius in case of container or CI compromise at zero additional cost.

## ADR-006: Cost Guardrails for \$5/Month Hard Cap

- **Decision:** Enforce automated retention limits and spend alerts during Phase 2 bootstrap:
  - Artifact Registry cleanup policy keeping only the 2 most recent image versions and deleting images older than 7 days (stays under the 500 MB free tier).
  - Regional Cloud Build staging bucket (`${PROJECT_ID}-relay-build`) with 7-day auto-delete lifecycle and `--soft-delete-duration=0`.
  - Cloud Run configured with `min-instances=0` and `max-instances=2` (in Phase 5).
  - GCP Billing Budget of \$5.00/month with alerts at 50%, 90%, and 100% current spend plus 100% forecasted spend.
- **Trade-offs & Rationale:** Keeps idle monthly infrastructure cost near \$0.00 and ensures the user receives early warnings before any unexpected usage approaches \$5.00.

## ADR-007: `@google/genai` `models.generateContent` + Strict Schema & Nonce Delimiters

- **Decision:** Call `ai.models.generateContent` with `responseMimeType: "application/json"`, explicit `responseJsonSchema`, Zod output validation, and randomized XML delimiter tags (`<untrusted_chat_transcript_NONCE>`) around untrusted chat turns (omitting deprecated `temperature`/`topP`/`topK` parameters).
- **Alternatives Considered:** Gemini Interactions API (`ai.interactions.create`) or unvalidated Markdown text generation.
- **Trade-offs & Rationale:** The Interactions API is not yet supported on Vertex AI (`GOOGLE_GENAI_USE_VERTEXAI=true`), whereas `ai.models.generateContent` works identically across Vertex AI and MLDev. Randomized delimiters plus strict JSON schema prevent prompt injections inside scraped chats from hijacking output structure.

## ADR-008: Zero-Background-Scraping Chrome MV3 Extension (`activeTab` + On-Demand Injection)

- **Decision:** Omit `content_scripts` from `extension/manifest.json`, request only `["activeTab", "scripting", "storage"]`, and inject `adapters/sites.js` + `adapters/engine.js` via `chrome.scripting.executeScript` strictly when the user clicks **Save & brief this chat** or **Load**.
- **Alternatives Considered:** Always-on content scripts across `chatgpt.com`, `claude.ai`, and `gemini.google.com`.
- **Trade-offs & Rationale:** Guarantees Relay physically cannot read or touch any AI chat until the user explicitly clicks a button, minimizes browser memory overhead, and keeps permissions minimal for Chrome Web Store review.

## ADR-009: Production-Locked Local Dev Mode (`RELAY_DEV_MODE`)

- **Decision:** Provide `RELAY_DEV_MODE=true` (local JSON store seeded with `sample-data/sample-briefs.json`, local dev sign-in, and offline heuristic brief fallback when ADC is absent), while throwing an explicit startup error if `RELAY_DEV_MODE=true` is ever set alongside `NODE_ENV=production`.
- **Alternatives Considered:** Requiring live GCP credentials and Firestore emulator for every local UI check.
- **Trade-offs & Rationale:** Enables fast, zero-cost local development and verification while making accidental production auth bypass impossible (`Dockerfile` also hardcodes `ENV RELAY_DEV_MODE=false`).

## ADR-010: Deterministic Rubric Eval Harness + Mocked Unit/API Tests

- **Decision:** Split verification into two layers:
  1. Fast deterministic **Vitest** tests (`npm test`, mocked Gemini) covering sanitization, auth/revocation, tenant isolation, production locks, HTTP error codes, and Chrome MV3 static safety guardrails.
  2. Live **18-case Gemini eval runner** (`npm run eval`) forcing `RELAY_DEV_MODE=false` and scoring `gemini-3.5-flash-lite` against `GeneratedBriefSchema`, decision-status rules, anti-hallucination checks, and 6 adversarial prompt-injection traps.
- **Alternatives Considered:** Relying solely on LLM-as-a-judge evals or skipping live model evals until deployment.
- **Trade-offs & Rationale:** Deterministic regex/schema assertions run in milliseconds at \$0.00 extra judge-token cost while catching prompt-injection leaks and schema drift directly against the live Vertex AI model. Trade-off: phrasing-agnostic checks require carefully scoped patterns (for example, `eval-08` highlighted that when no options are settled, Gemini legitimately leaves `decisions` empty and records open options under `goalAndStatus` / `nextSteps`).

## ADR-011: Cloud Run Deployment Posture (`--no-invoker-iam-check`, Runtime Config, Regional Cloud Build)

- **Decision:** Deploy `relay-web` to Cloud Run (`asia-south1`) with `--no-invoker-iam-check`, dedicated runtime SA `relay-run-sa`, `min-instances=0`, `max-instances=2`, Secret Manager binding for `SESSION_SECRET`, dynamic server-side lookup of public Firebase/OAuth env vars (`FIREBASE_WEB_API_KEY`, `GOOGLE_OAUTH_CLIENT_ID`), and Cloud Build executed in `asia-south1` under `relay-build-sa` using the 7-day-TTL staging bucket.
- **Alternatives Considered:**
  1. Using `--allow-unauthenticated` (which adds `allUsers` to the service IAM policy).
  2. Baking `NEXT_PUBLIC_*` client IDs at `docker build` time.
  3. Letting Cloud Build fall back to the default Compute Engine service account and default global bucket.
- **Trade-offs & Rationale:**
  - `--no-invoker-iam-check` exposes the web UI and API publicly without requiring an `allUsers` IAM binding (compatible with Domain Restricted Sharing org policies), while every `/api/*` endpoint enforces authentication.
  - Reading public Identity Platform config dynamically on `/connect` (`dynamic = "force-dynamic"`) lets operators inject or rotate OAuth client IDs via `gcloud run deploy --set-env-vars` without rebuilding container images.
  - Explicitly passing `--region=asia-south1`, `--service-account=.../relay-build-sa`, `--gcs-source-staging-dir`, and `--gcs-log-dir` keeps build artifacts inside `asia-south1` under least-privilege IAM and automated 7-day cleanup.

## ADR-012: Operations, Zero-Cost Observability & Human-Gated Teardown

- **Decision:** Use `cloudbuild.yaml` on Cloud Build's default pool (`CLOUD_LOGGING_ONLY`, `relay-build-sa`) + 1 logs-based counter metric (`relay_gemini_errors`) + 4 Cloud Monitoring policies (`infra/alerts/*.json`) + interactive `infra/teardown.sh` preserving Firestore `(default)`.
- **Alternatives Considered:** Upgrading Cloud Logging buckets to Observability Analytics, using custom `e2-highcpu` Cloud Build pools, or deleting Firestore automatically during teardown.
- **Trade-offs & Rationale:**
  - Cloud Build's default pool gets 2,500 free build-minutes/month, keeping CI/CD at \$0.00.
  - Keeping logs in the standard `_Default` bucket stays inside the 50 GiB/month free tier; note that after a log bucket has been upgraded to use Observability Analytics, it **cannot be downgraded** to remove the analytics capability.
  - Preserving `(default)` Firestore during `infra/teardown.sh` protects against irreversible loss of user briefs while removing all compute, registry, secret, bucket, IAM, and monitoring resources cleanly.

## ADR-013: Managed Lab Sandbox Compatibility Override (`LAB_SANDBOX_MODE=true`)

- **Decision:** Keep strict least-privilege custom service accounts (`relay-run-sa`, `relay-build-sa`) as the default (`LAB_SANDBOX_MODE=false`), and add an explicit opt-in `LAB_SANDBOX_MODE=true` override across `infra/setup.sh`, `infra/deploy.sh`, and `infra/teardown.sh` for managed `gcplab.me` workshop sandboxes.
- **Alternatives Considered:**
  1. Staying blocked on `gcplab.me` until organizers grant `roles/resourcemanager.projectIamAdmin` and `roles/iam.serviceAccountAdmin`.
  2. Permanently switching all environments to the default Compute Engine service account.
- **Trade-offs & Rationale:**
  - On managed `gcplab.me` projects (`devstar4654@gcplab.me`), participants hold service-admin roles (`roles/editor`, `roles/run.admin`, `roles/aiplatform.admin`, `roles/datastore.owner`, `roles/secretmanager.admin`, `roles/storage.admin`) but do not hold project/SA IAM admin (`projects.setIamPolicy`, `iam.serviceAccounts.setIamPolicy`), `roles/artifactregistry.admin`, or Billing Account Admin on the shared lab billing account.
  - With explicit user approval, `LAB_SANDBOX_MODE=true` uses the project's pre-bound service accounts (`<project-number>-compute@developer.gserviceaccount.com` for Cloud Run and the default Cloud Build SA for `gcloud builds submit`), skips project-wide and Artifact Registry IAM mutations, wraps Billing Budget creation gracefully if permission is denied on the shared billing account, and never touches pre-bound lab SAs during teardown.
  - Security controls preserved even in `LAB_SANDBOX_MODE=true`: resource-scoped `roles/secretmanager.secretAccessor` strictly on `relay-session-secret`, resource-scoped `roles/storage.objectAdmin` strictly on `${PROJECT_ID}-relay-build` (7-day TTL, `0` soft-delete), `asia-south1` data residency, Artifact Registry 2-version cleanup policy, and Cloud Run `min-instances=0` / `max-instances=2`.
  - Trade-off: in lab mode only, the Cloud Run runtime inherits `roles/editor` from `<project-number>-compute@developer.gserviceaccount.com`, and automated billing budget alerts may require manual verification in Cloud Console -> Billing. Standard projects must continue using `LAB_SANDBOX_MODE=false` (the default).

