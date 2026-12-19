"use strict";

const DEFAULT_SERVER_URL = "https://relay-web-515971250970.asia-south1.run.app";

const SOURCE_LABELS = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  other: "Other AI",
  manual: "Manual Paste",
};

const KNOWN_AI_APPS = [
  { match: (h) => h === "chatgpt.com" || h === "chat.openai.com", sourceApp: "chatgpt", label: "ChatGPT" },
  { match: (h) => h === "claude.ai", sourceApp: "claude", label: "Claude" },
  { match: (h) => h === "gemini.google.com", sourceApp: "gemini", label: "Gemini" },
  { match: (h) => h === "perplexity.ai", sourceApp: "other", label: "Perplexity" },
  { match: (h) => h === "chat.deepseek.com", sourceApp: "other", label: "DeepSeek" },
  { match: (h, p) => h === "grok.com" || ((h === "x.com" || h === "twitter.com") && p.startsWith("/i/grok")), sourceApp: "other", label: "Grok" },
  { match: (h) => h === "chat.mistral.ai", sourceApp: "other", label: "Mistral" },
  { match: (h) => h === "poe.com", sourceApp: "other", label: "Poe" },
  { match: (h) => h === "copilot.microsoft.com", sourceApp: "other", label: "Copilot" },
  { match: (h) => h === "meta.ai", sourceApp: "other", label: "Meta AI" },
  { match: (h) => h === "kimi.moonshot.cn" || h === "kimi.ai" || h === "kimi.com", sourceApp: "other", label: "Kimi" },
  { match: (h) => h === "openrouter.ai", sourceApp: "other", label: "OpenRouter" },
  { match: (h) => h === "huggingface.co", sourceApp: "other", label: "HuggingChat" },
];

let activeTab = null;
let activeSite = null;
let isOnRelayApp = false;
let allBriefs = [];
let lastSavedBriefId = null;
let savedInSession = false;
let fallbackText = "";

const el = {
  siteDot: document.getElementById("site-dot"),
  sitePill: document.getElementById("site-pill"),
  toggleSettingsBtn: document.getElementById("toggle-settings-btn"),
  connectCard: document.getElementById("connect-card"),
  connectTitle: document.getElementById("connect-title"),
  connectHint: document.getElementById("connect-hint"),
  oneClickConnectBtn: document.getElementById("one-click-connect-btn"),
  startSigninBtn: document.getElementById("start-signin-btn"),
  settingsPanel: document.getElementById("settings-panel"),
  serverUrlInput: document.getElementById("server-url-input"),
  saveSettingsBtn: document.getElementById("save-settings-btn"),
  openConnectBtn: document.getElementById("open-connect-btn"),
  signoutExtBtn: document.getElementById("signout-ext-btn"),
  statusBanner: document.getElementById("status-banner"),
  saveChatBtn: document.getElementById("save-chat-btn"),
  postSaveActions: document.getElementById("post-save-actions"),
  reviewBriefBtn: document.getElementById("review-brief-btn"),
  refreshBtn: document.getElementById("refresh-btn"),
  searchInput: document.getElementById("search-input"),
  briefsList: document.getElementById("briefs-list"),
  clipboardFallback: document.getElementById("clipboard-fallback"),
  copyFallbackBtn: document.getElementById("copy-fallback-btn"),
};

function detectTabInfo(rawUrl, configuredServerUrl) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (isRelayOrigin(rawUrl, configuredServerUrl)) {
      return null;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname.toLowerCase();
    for (const entry of KNOWN_AI_APPS) {
      if (entry.match(host, path)) {
        return { sourceApp: entry.sourceApp, label: entry.label, isKnownAi: true };
      }
    }
    return {
      sourceApp: "other",
      label: host.slice(0, 40) || "Web Page",
      isKnownAi: false,
    };
  } catch {
    return null;
  }
}

function getSafeConfiguredOrigin(configuredServerUrl) {
  try {
    const parsed = new URL(String(configuredServerUrl || DEFAULT_SERVER_URL).trim());
    const isLocalDev =
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
      parsed.port === "3000";
    if (parsed.protocol === "https:" || isLocalDev) {
      return parsed.origin;
    }
    return DEFAULT_SERVER_URL;
  } catch {
    return DEFAULT_SERVER_URL;
  }
}

function isRelayOrigin(rawUrl, configuredServerUrl) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    const configuredOrigin = getSafeConfiguredOrigin(configuredServerUrl);
    return (
      parsed.origin === DEFAULT_SERVER_URL ||
      parsed.origin === configuredOrigin ||
      parsed.origin === "http://localhost:3000" ||
      parsed.origin === "http://127.0.0.1:3000"
    );
  } catch {
    return false;
  }
}

function updateConnectUi(hasToken) {
  if (hasToken) {
    el.connectCard.classList.add("hidden");
    return;
  }

  el.connectCard.classList.remove("hidden");
  if (isOnRelayApp) {
    el.connectTitle.textContent = "Ready to pair this browser";
    el.connectHint.textContent =
      "Signed in with Google on this page? Click below to connect Relay automatically — no copy-pasting needed.";
    el.oneClickConnectBtn.classList.remove("hidden");
    el.startSigninBtn.classList.add("hidden");
  } else {
    el.connectTitle.textContent = "Connect your Relay account";
    el.connectHint.textContent =
      "1. Sign in with Google on Relay. 2. Click the Relay icon again and choose Connect Browser.";
    el.oneClickConnectBtn.classList.add("hidden");
    el.startSigninBtn.classList.remove("hidden");
  }
}

function showBanner(message, kind) {
  el.statusBanner.textContent = message;
  el.statusBanner.className = `banner ${kind || ""}`.trim();
  el.statusBanner.classList.remove("hidden");
}

function sendApiRequest(action, payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: "RELAY_API_REQUEST", action, payload }, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!res || !res.ok) {
        reject(new Error((res && res.error) || "Request failed."));
        return;
      }
      resolve(res.data);
    });
  });
}

function formatBriefForHandoff(brief) {
  const lines = [
    "Before we continue, please confirm in 2–3 lines what you understood from this handoff brief and flag anything that looks unclear or missing.",
    "",
    `# Relay Handoff Brief: ${brief.title}`,
    `_Source: ${brief.sourceLabel || SOURCE_LABELS[brief.sourceApp] || brief.sourceApp} (${brief.turnCount} turns)_`,
    "",
    "## 1. Goal & Current Status",
    brief.goalAndStatus,
    "",
    "## 2. Decisions Made",
  ];

  if (!brief.decisions || brief.decisions.length === 0) {
    lines.push("- None explicitly recorded in the captured chat.");
  } else {
    for (const d of brief.decisions) {
      const badge = String(d.status || "final").toUpperCase();
      const replacedNote =
        d.status === "replaced" && d.replacedBy ? ` (Replaced by: ${d.replacedBy})` : "";
      lines.push(`- **[${badge}]** ${d.decision}${replacedNote} — _Why:_ ${d.rationale}`);
    }
  }

  lines.push("", "## 3. What Was Tried & Failed");
  if (!brief.triedAndFailed || brief.triedAndFailed.length === 0) {
    lines.push("- None recorded in the captured chat.");
  } else {
    for (const f of brief.triedAndFailed) {
      lines.push(`- **Tried:** ${f.attempt} — **Outcome:** ${f.outcome}`);
    }
  }

  lines.push("", "## 4. User Preferences & Constraints");
  if (!brief.userPreferences || brief.userPreferences.length === 0) {
    lines.push("- None explicitly stated.");
  } else {
    for (const p of brief.userPreferences) {
      lines.push(`- ${p}`);
    }
  }

  lines.push("", "## 5. Key Code or Text");
  if (!brief.keySnippets || brief.keySnippets.length === 0) {
    lines.push("- No key snippets captured.");
  } else {
    for (const s of brief.keySnippets) {
      lines.push(`### ${s.label}`, `\`\`\`${s.language || ""}`, s.content, "```");
    }
  }

  lines.push("", "## 6. Next Steps");
  if (!brief.nextSteps || brief.nextSteps.length === 0) {
    lines.push("- Confirm understanding and await user direction.");
  } else {
    for (const step of brief.nextSteps) {
      lines.push(`- ${step}`);
    }
  }

  lines.push("", "## 7. What Couldn't Be Captured");
  if (!brief.notCaptured || brief.notCaptured.length === 0) {
    lines.push("- Nothing missing reported.");
  } else {
    for (const item of brief.notCaptured) {
      lines.push(`- ${item}`);
    }
  }

  return lines.join("\n");
}

async function ensureAdaptersInjected(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["adapters/sites.js", "adapters/engine.js"],
  });
}

function renderBriefs(list) {
  const q = el.searchInput.value.trim().toLowerCase();
  const filtered = list.filter((b) => {
    if (!q) return true;
    return `${b.title} ${b.goalAndStatus}`.toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    el.briefsList.innerHTML = '<p class="hint">No saved briefs match.</p>';
    return;
  }

  el.briefsList.innerHTML = "";
  for (const brief of filtered) {
    const row = document.createElement("div");
    row.className = "brief-item";

    const info = document.createElement("div");
    info.style.minWidth = "0";
    const title = document.createElement("div");
    title.className = "brief-title";
    title.textContent = brief.title;

    const meta = document.createElement("div");
    meta.className = "brief-meta";

    const sourcePill = document.createElement("span");
    const safeSource = SOURCE_LABELS[brief.sourceApp] ? brief.sourceApp : "other";
    sourcePill.className = `source-pill ${safeSource}`;
    sourcePill.textContent = brief.sourceLabel || SOURCE_LABELS[safeSource] || brief.sourceApp;

    const turnSpan = document.createElement("span");
    turnSpan.textContent = `· ${brief.turnCount} turns`;

    meta.appendChild(sourcePill);
    meta.appendChild(turnSpan);
    info.appendChild(title);
    info.appendChild(meta);

    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "btn btn-load btn-sm";
    loadBtn.textContent = "Load";
    loadBtn.disabled = !activeSite;
    loadBtn.addEventListener("click", () => handleLoadBrief(brief));

    row.appendChild(info);
    row.appendChild(loadBtn);
    el.briefsList.appendChild(row);
  }
}

async function loadSavedBriefs() {
  try {
    const data = await sendApiRequest("listBriefs", { limit: 25 });
    allBriefs = data.briefs || [];
    renderBriefs(allBriefs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load briefs.";
    el.briefsList.innerHTML = `<p class="hint">${msg}</p>`;
    if (/401|unauthorized|invalid or revoked/i.test(msg)) {
      updateConnectUi(false);
      el.saveChatBtn.disabled = true;
    }
  }
}

async function handleOneClickConnect() {
  if (!activeTab || !activeTab.id || !activeTab.url || !isRelayOrigin(activeTab.url, el.serverUrlInput.value)) {
    showBanner("Open your Relay web app tab and sign in with Google first.", "error");
    return;
  }

  el.oneClickConnectBtn.disabled = true;
  showBanner("Connecting your Relay account...", "");

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: async () => {
        try {
          const res = await fetch("/api/auth/extension-token", {
            method: "POST",
            credentials: "include",
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.token) {
            return {
              ok: false,
              status: res.status,
              error:
                res.status === 401
                  ? "Sign in with Google on this Relay page first, then click Connect again."
                  : data.error || `Pairing failed (${res.status}).`,
            };
          }
          return {
            ok: true,
            token: data.token,
            serverUrl: window.location.origin,
          };
        } catch (err) {
          return {
            ok: false,
            status: 0,
            error: err instanceof Error ? err.message : "Could not reach Relay server.",
          };
        }
      },
    });

    if (!result || !result.ok) {
      throw new Error((result && result.error) || "Browser pairing failed.");
    }
    if (!isRelayOrigin(result.serverUrl, el.serverUrlInput.value)) {
      throw new Error("Refused pairing from an untrusted origin.");
    }
    if (typeof result.token !== "string" || result.token.length < 20) {
      throw new Error("Received an invalid pairing token.");
    }

    await chrome.storage.local.set({
      serverUrl: result.serverUrl,
      extensionToken: result.token,
    });
    el.serverUrlInput.value = result.serverUrl;

    await sendApiRequest("healthCheck");
    updateConnectUi(true);
    el.settingsPanel.classList.add("hidden");
    el.saveChatBtn.disabled = !activeSite;
    showBanner(
      "Connected! Open any AI chat app to save or load briefs.",
      "success"
    );
    await loadSavedBriefs();
  } catch (err) {
    showBanner(err instanceof Error ? err.message : "Browser pairing failed.", "error");
  } finally {
    el.oneClickConnectBtn.disabled = false;
  }
}

function setSaveButtonState(state) {
  if (state === "saved") {
    el.saveChatBtn.className = "btn btn-saved btn-full";
    el.saveChatBtn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg><span>Brief saved</span>';
    return;
  }

  el.saveChatBtn.className = "btn btn-primary btn-full";
  if (state === "saving") {
    el.saveChatBtn.innerHTML = "<span>Briefing chat...</span>";
    return;
  }

  el.saveChatBtn.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"></path></svg><span id="save-chat-label">Brief This Chat</span>';
}

async function handleSaveChat() {
  if (!activeTab || !activeSite || savedInSession) return;
  el.saveChatBtn.disabled = true;
  setSaveButtonState("saving");
  el.postSaveActions.classList.add("hidden");
  el.clipboardFallback.classList.add("hidden");
  showBanner("Scrolling & capturing chat...", "");

  try {
    await ensureAdaptersInjected(activeTab.id);
    const [{ result: captureResult }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: () => window.__RELAY_ENGINE__.captureConversation(),
    });

    if (!captureResult || !captureResult.ok) {
      throw new Error((captureResult && captureResult.error) || "Capture failed.");
    }

    if (captureResult.debug) {
      console.info("[Relay] Capture diagnostics:", captureResult.debug);
    }

    const approxChars = captureResult.turns.reduce(
      (sum, t) => sum + (t.text ? t.text.length : 0),
      0
    );
    showBanner(
      `Captured ${captureResult.turns.length} turns (~${approxChars.toLocaleString()} chars). Writing handoff brief with Gemini...`,
      ""
    );

    const apiRes = await sendApiRequest("createBrief", {
      sourceApp: captureResult.sourceApp,
      ...(captureResult.sourceLabel ? { sourceLabel: captureResult.sourceLabel } : {}),
      sourceUrl: captureResult.sourceUrl,
      turns: captureResult.turns,
      uncapturableItems: captureResult.uncapturableItems,
    });

    const created = apiRes.brief;
    lastSavedBriefId = created.id;
    savedInSession = true;
    setSaveButtonState("saved");
    el.postSaveActions.classList.remove("hidden");
    showBanner(`Brief saved: "${created.title}"`, "success");
    await loadSavedBriefs();
  } catch (err) {
    setSaveButtonState("idle");
    showBanner(err instanceof Error ? err.message : "Failed to save brief.", "error");
  } finally {
    el.saveChatBtn.disabled = !activeSite || savedInSession;
  }
}

async function handleLoadBrief(brief) {
  if (!activeTab || !activeSite) return;
  el.clipboardFallback.classList.add("hidden");
  const formatted = formatBriefForHandoff(brief);

  try {
    await ensureAdaptersInjected(activeTab.id);
    const [{ result: insertResult }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      args: [formatted],
      func: (text) => window.__RELAY_ENGINE__.insertBriefIntoComposer(text),
    });

    if (!insertResult || !insertResult.ok) {
      fallbackText = formatted;
      el.clipboardFallback.classList.remove("hidden");
      throw new Error(
        (insertResult && insertResult.error) || "Could not insert into message box."
      );
    }

    showBanner(
      "Brief placed in message box — review it and press Send yourself.",
      "success"
    );
  } catch (err) {
    showBanner(err instanceof Error ? err.message : "Load failed.", "error");
  }
}

async function init() {
  const stored = await chrome.storage.local.get(["serverUrl", "extensionToken"]);
  el.serverUrlInput.value = stored.serverUrl || DEFAULT_SERVER_URL;

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tabs[0] || null;
  isOnRelayApp = Boolean(
    activeTab && activeTab.url && isRelayOrigin(activeTab.url, el.serverUrlInput.value)
  );
  const tabInfo =
    activeTab && activeTab.url ? detectTabInfo(activeTab.url, el.serverUrlInput.value) : null;
  activeSite = tabInfo ? tabInfo.sourceApp : null;

  if (tabInfo) {
    el.siteDot.className = "site-dot online";
    el.sitePill.textContent = tabInfo.isKnownAi
      ? `Active: ${tabInfo.label}`
      : `Ready: ${tabInfo.label}`;
  } else if (isOnRelayApp) {
    el.siteDot.className = "site-dot app";
    el.sitePill.textContent = "Relay Web App";
  } else {
    el.siteDot.className = "site-dot";
    el.sitePill.textContent = "Open any AI chat tab";
  }

  el.saveChatBtn.disabled = !activeSite || !stored.extensionToken;
  updateConnectUi(Boolean(stored.extensionToken));

  if (stored.extensionToken) {
    await loadSavedBriefs();
  }
}

el.toggleSettingsBtn.addEventListener("click", () => {
  el.settingsPanel.classList.toggle("hidden");
});

el.oneClickConnectBtn.addEventListener("click", handleOneClickConnect);

el.startSigninBtn.addEventListener("click", () => {
  const serverUrl = (el.serverUrlInput.value.trim() || DEFAULT_SERVER_URL).replace(/\/+$/, "");
  chrome.tabs.create({ url: `${serverUrl}/connect` });
});

el.signoutExtBtn.addEventListener("click", async () => {
  await chrome.storage.local.remove("extensionToken");
  allBriefs = [];
  el.briefsList.innerHTML =
    '<p class="hint">Sign in and connect Relay above to view your briefs.</p>';
  el.saveChatBtn.disabled = true;
  savedInSession = false;
  setSaveButtonState("idle");
  el.postSaveActions.classList.add("hidden");
  el.settingsPanel.classList.add("hidden");
  updateConnectUi(false);
  showBanner("Extension disconnected from this browser.", "");
});

el.saveSettingsBtn.addEventListener("click", async () => {
  const serverUrl = el.serverUrlInput.value.trim() || DEFAULT_SERVER_URL;
  await chrome.storage.local.set({ serverUrl });
  try {
    const res = await sendApiRequest("healthCheck");
    showBanner(
      res.authenticated
        ? `Connected to ${res.serverUrl}`
        : `Server reachable (${res.serverUrl}). Sign in and click Connect Browser to enable Brief/Load.`,
      "success"
    );
    el.saveChatBtn.disabled = !activeSite || !res.authenticated;
    if (res.authenticated) {
      updateConnectUi(true);
      el.settingsPanel.classList.add("hidden");
      await loadSavedBriefs();
    }
  } catch (err) {
    showBanner(err instanceof Error ? err.message : "Connection failed.", "error");
  }
});

el.openConnectBtn.addEventListener("click", () => {
  const serverUrl = (el.serverUrlInput.value.trim() || DEFAULT_SERVER_URL).replace(/\/+$/, "");
  chrome.tabs.create({ url: `${serverUrl}/connect` });
});

el.saveChatBtn.addEventListener("click", handleSaveChat);

el.reviewBriefBtn.addEventListener("click", () => {
  if (!lastSavedBriefId) return;
  const serverUrl = (el.serverUrlInput.value.trim() || DEFAULT_SERVER_URL).replace(/\/+$/, "");
  chrome.tabs.create({ url: `${serverUrl}/briefs/${lastSavedBriefId}` });
});

el.refreshBtn.addEventListener("click", loadSavedBriefs);
el.searchInput.addEventListener("input", () => renderBriefs(allBriefs));

el.copyFallbackBtn.addEventListener("click", async () => {
  if (!fallbackText) return;
  await navigator.clipboard.writeText(fallbackText);
  showBanner("Brief copied to clipboard — paste it into your AI chat.", "success");
});

init();
