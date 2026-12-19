"use strict";

const DEFAULT_SERVER_URL = "https://relay-web-515971250970.asia-south1.run.app";

function normalizeServerUrl(raw) {
  const trimmed = String(raw || DEFAULT_SERVER_URL).trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid Relay server URL.");
  }

  const isLocal =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  const isHttps = parsed.protocol === "https:";

  if (!isLocal && !isHttps) {
    throw new Error("Server URL must use https:// (or http://localhost for local dev).");
  }

  return `${parsed.protocol}//${parsed.host}`;
}

async function getConfig() {
  const stored = await chrome.storage.local.get(["serverUrl", "extensionToken"]);
  return {
    serverUrl: normalizeServerUrl(stored.serverUrl || DEFAULT_SERVER_URL),
    extensionToken: String(stored.extensionToken || "").trim(),
  };
}

async function callRelayApi(action, payload) {
  const { serverUrl, extensionToken } = await getConfig();

  if (action === "healthCheck") {
    const res = await fetch(`${serverUrl}/api/health`, { method: "GET" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Health check failed (${res.status}).`);
    }
    if (extensionToken) {
      const authRes = await fetch(`${serverUrl}/api/briefs?limit=1`, {
        method: "GET",
        headers: { Authorization: `Bearer ${extensionToken}` },
      });
      if (!authRes.ok) {
        throw new Error(
          authRes.status === 401
            ? "Server is reachable, but your extension token is invalid or revoked."
            : `Auth check failed (${authRes.status}).`
        );
      }
    }
    return { ok: true, serverUrl, authenticated: Boolean(extensionToken), health: data };
  }

  if (!extensionToken) {
    throw new Error("No extension token saved. Open Connection Settings to pair with Relay.");
  }

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${extensionToken}`,
  };

  let url = `${serverUrl}/api/briefs`;
  let method = "GET";
  let body;

  if (action === "listBriefs") {
    const limit = payload && payload.limit ? Number(payload.limit) : 25;
    const params = new URLSearchParams({ limit: String(limit) });
    if (payload && payload.q) params.set("q", String(payload.q));
    url = `${serverUrl}/api/briefs?${params.toString()}`;
  } else if (action === "createBrief") {
    method = "POST";
    body = JSON.stringify(payload);
  } else if (action === "getBrief") {
    if (!payload || !payload.id) throw new Error("Brief ID is required.");
    url = `${serverUrl}/api/briefs/${encodeURIComponent(String(payload.id))}`;
  } else {
    throw new Error(`Unsupported action: ${action}`);
  }

  const res = await fetch(url, { method, headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Relay API error (${res.status}).`);
  }
  return data;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "RELAY_API_REQUEST") {
    return false;
  }

  callRelayApi(message.action, message.payload)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) =>
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : "Network request failed.",
      })
    );

  return true;
});
