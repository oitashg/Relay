import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const EXT_DIR = path.join(process.cwd(), "extension");

function readExtFile(relPath: string): string {
  return readFileSync(path.join(EXT_DIR, relPath), "utf8");
}

interface MockNodeOptions {
  tag?: string;
  class?: string;
  attrs?: Record<string, string>;
  text?: string;
  scrollHeight?: number;
  clientHeight?: number;
  clientWidth?: number;
  overflowY?: string;
  display?: string;
  visibility?: string;
}

class MockElement {
  tagName: string;
  attrs: Record<string, string>;
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  _text: string;
  scrollHeight: number;
  clientHeight: number;
  clientWidth: number;
  scrollTop = 0;
  overflowY: string;
  display: string;
  visibility: string;
  classList: { contains: (cls: string) => boolean };

  constructor(opts: MockNodeOptions = {}) {
    this.tagName = (opts.tag || "div").toUpperCase();
    this.attrs = { ...(opts.attrs || {}) };
    if (opts.class) {
      this.attrs.class = opts.class;
    }
    this._text = opts.text || "";
    this.scrollHeight = opts.scrollHeight ?? 100;
    this.clientHeight = opts.clientHeight ?? 100;
    this.clientWidth = opts.clientWidth ?? 800;
    this.overflowY = opts.overflowY ?? "";
    this.display = opts.display ?? "";
    this.visibility = opts.visibility ?? "";
    this.classList = {
      contains: (cls: string) => {
        const classes = (this.attrs.class || "").split(/\s+/).filter(Boolean);
        return classes.includes(cls);
      },
    };
  }

  append(...nodes: MockElement[]): this {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
    return this;
  }

  hasAttribute(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  getAttribute(name: string): string | null {
    return this.hasAttribute(name) ? this.attrs[name] : null;
  }

  get innerText(): string {
    if (this._text) return this._text;
    return this.children.map((c) => c.innerText).filter(Boolean).join("\n");
  }

  get textContent(): string {
    return this.innerText;
  }

  getBoundingClientRect() {
    return { width: 0, height: 0 };
  }

  contains(other: MockElement): boolean {
    if (this === other) return true;
    return this.children.some((c) => c.contains(other));
  }

  matches(selectorGroup: string): boolean {
    return selectorGroup
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .some((sel) => this.matchesSingleSelector(sel));
  }

  private matchesSingleSelector(sel: string): boolean {
    const parts = sel.trim().split(/\s+/);
    const leaf = parts[parts.length - 1];
    if (!this.matchesCompound(leaf)) return false;
    if (parts.length === 1) return true;

    let ancestor: MockElement | null = this.parentElement;
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      while (ancestor && !ancestor.matchesCompound(parts[i])) {
        ancestor = ancestor.parentElement;
      }
      if (!ancestor) return false;
      ancestor = ancestor.parentElement;
    }
    return true;
  }

  private matchesCompound(compound: string): boolean {
    let rest = compound.trim();
    if (!rest) return false;

    const attrMatches: string[] = [];
    rest = rest.replace(/\[([^\]]+)\]/g, (_full, inner: string) => {
      attrMatches.push(inner);
      return "";
    });

    const classMatches: string[] = [];
    rest = rest.replace(/\.([A-Za-z0-9_-]+)/g, (_full, cls: string) => {
      classMatches.push(cls);
      return "";
    });

    const idMatch = rest.match(/#([A-Za-z0-9_-]+)/);
    if (idMatch) {
      rest = rest.replace(/#[A-Za-z0-9_-]+/, "");
      if (this.attrs.id !== idMatch[1]) return false;
    }

    if (rest && rest !== "*" && this.tagName.toLowerCase() !== rest.toLowerCase()) {
      return false;
    }

    for (const cls of classMatches) {
      if (!this.classList.contains(cls)) return false;
    }

    for (const expr of attrMatches) {
      const m = expr.match(/^([A-Za-z0-9_-]+)(?:(\^=|\*=|=)"?([^"]*)"?)?$/);
      if (!m) return false;
      const [, attrName, op, expected] = m;
      const actual = this.getAttribute(attrName);
      if (actual === null) return false;
      if (op === "=" && actual !== expected) return false;
      if (op === "^=" && !actual.startsWith(expected)) return false;
      if (op === "*=" && !actual.includes(expected)) return false;
    }

    return true;
  }

  closest(selectorGroup: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (cur.matches(selectorGroup)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selectorGroup: string): MockElement[] {
    const out: MockElement[] = [];
    const visit = (node: MockElement) => {
      for (const child of node.children) {
        if (child.matches(selectorGroup)) {
          out.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selectorGroup: string): MockElement | null {
    return this.querySelectorAll(selectorGroup)[0] ?? null;
  }
}

async function runAdapterCapture(
  hostname: string,
  rootBody: MockElement,
  options: { fastTimers?: boolean } = {}
) {
  const html = new MockElement({ tag: "html" }).append(rootBody);
  const windowObj: Record<string, unknown> = {
    location: { hostname, origin: `https://${hostname}`, pathname: "/c/test" },
    getComputedStyle: (el: MockElement) => ({
      overflowY: el.overflowY,
      display: el.display,
      visibility: el.visibility,
    }),
    HTMLTextAreaElement: { prototype: {} },
  };
  const documentObj = {
    body: rootBody,
    documentElement: html,
    scrollingElement: rootBody,
    querySelectorAll: (sel: string) => html.querySelectorAll(sel),
    querySelector: (sel: string) => html.querySelector(sel),
  };

  const sandbox = {
    window: windowObj,
    document: documentObj,
    setTimeout: options.fastTimers
      ? (fn: () => void) => setTimeout(fn, 0)
      : setTimeout,
    Event: class {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
    InputEvent: class {},
  };

  vm.createContext(sandbox);
  vm.runInContext(readExtFile("adapters/sites.js"), sandbox);
  vm.runInContext(readExtFile("adapters/engine.js"), sandbox);

  const engine = (windowObj.__RELAY_ENGINE__ as {
    captureConversation: () => Promise<{
      ok: boolean;
      error?: string;
      sourceApp?: string;
      sourceLabel?: string;
      turns?: Array<{ role: string; text: string }>;
      debug?: { reachedBottom?: boolean; stepsRun?: number };
    }>;
  });
  return engine.captureConversation();
}

describe("Chrome MV3 extension safety guardrails", () => {
  it("manifest declares MV3, minimal permissions, and zero background content_scripts", () => {
    const manifest = JSON.parse(readExtFile("manifest.json")) as {
      manifest_version: number;
      permissions: string[];
      host_permissions: string[];
      content_scripts?: unknown;
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.permissions.slice().sort()).toEqual(["activeTab", "scripting", "storage"]);
    for (const host of manifest.host_permissions) {
      expect(host).not.toContain("<all_urls>");
      expect(host).not.toContain("file://");
    }
  });

  it("never embeds API keys, never reads local files, and never presses Send", () => {
    const files = ["background.js", "popup.js", "adapters/sites.js", "adapters/engine.js"];
    for (const file of files) {
      const code = readExtFile(file);
      expect(code).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
      expect(code).not.toContain("GEMINI_API_KEY");
      expect(code).not.toContain("generativelanguage.googleapis.com");
      expect(code).not.toContain("file://");
      expect(code).not.toContain("showOpenFilePicker");
    }

    const engine = readExtFile("adapters/engine.js");
    expect(engine).not.toMatch(/\.submit\s*\(/);
    expect(engine).not.toMatch(/key\s*:\s*['"]Enter['"]/);
    expect(engine).not.toMatch(/data-testid=["']send-button["']/);

    const popup = readExtFile("popup.js");
    expect(popup).toContain(
      "Before we continue, please confirm in 2–3 lines what you understood from this handoff brief"
    );
  });

  it("captures turns across ChatGPT, Claude, and Gemini DOM variants without dropping turns", async () => {
    // 1. ChatGPT newer <section data-testid="conversation-turn-N" data-turn="..."> layout
    const gptNewMain = new MockElement({ tag: "main" }).append(
      new MockElement({ class: "overflow-y-auto", scrollHeight: 500, clientHeight: 500, overflowY: "auto" }).append(
        new MockElement({ tag: "section", attrs: { "data-testid": "conversation-turn-1", "data-turn": "user" } }).append(
          new MockElement({ class: "whitespace-pre-wrap", text: "List final recall concepts" })
        ),
        new MockElement({ tag: "section", attrs: { "data-testid": "conversation-turn-2", "data-turn": "assistant" } }).append(
          new MockElement({ class: "markdown", text: "1. JavaScript closures and event loop." })
        )
      )
    );
    const res1 = await runAdapterCapture("chatgpt.com", new MockElement({ tag: "body" }).append(gptNewMain));
    expect(res1.ok).toBe(true);
    expect(res1.turns).toEqual([
      { role: "user", text: "List final recall concepts" },
      { role: "assistant", text: "1. JavaScript closures and event loop." },
    ]);

    // 2. ChatGPT [data-message-author-role] with empty first .markdown node + real second .markdown node, plus system turn
    const gptEmptyFirst = new MockElement({ tag: "main" }).append(
      new MockElement({ attrs: { "data-message-author-role": "system", "data-message-id": "sys-1" } }).append(
        new MockElement({ class: "markdown", text: "Internal system prompt" })
      ),
      new MockElement({ attrs: { "data-message-author-role": "user", "data-message-id": "m-1" } }).append(
        new MockElement({ class: "whitespace-pre-wrap", text: "Give me final 60-second recall" })
      ),
      new MockElement({ attrs: { "data-message-author-role": "assistant", "data-message-id": "m-2" } }).append(
        new MockElement({ class: "markdown", text: "" }),
        new MockElement({ class: "markdown", text: "These are the 15 concepts to prioritize." })
      )
    );
    const res2 = await runAdapterCapture("chatgpt.com", new MockElement({ tag: "body" }).append(gptEmptyFirst));
    expect(res2.ok).toBe(true);
    expect(res2.turns).toEqual([
      { role: "user", text: "Give me final 60-second recall" },
      { role: "assistant", text: "These are the 15 concepts to prioritize." },
    ]);

    // 3. ChatGPT stripped-attributes fallback (main .whitespace-pre-wrap + main .markdown, with nested .whitespace-pre-wrap inside .markdown)
    const gptFallback = new MockElement({ tag: "main" }).append(
      new MockElement({ class: "whitespace-pre-wrap", text: "Explain Node event loop" }),
      new MockElement({ class: "markdown" }).append(
        new MockElement({ class: "whitespace-pre-wrap", text: "Node uses libuv for async I/O." })
      )
    );
    const res3 = await runAdapterCapture("chatgpt.com", new MockElement({ tag: "body" }).append(gptFallback));
    expect(res3.ok).toBe(true);
    expect(res3.turns).toEqual([
      { role: "user", text: "Explain Node event loop" },
      { role: "assistant", text: "Node uses libuv for async I/O." },
    ]);

    // 4. Claude with 2 [data-testid="user-message"] turns + 2 .font-claude-response turns (no dedup drop, no selector break)
    const claudeMain = new MockElement({ tag: "main" }).append(
      new MockElement({ attrs: { "data-testid": "user-message" }, text: "First question" }),
      new MockElement({ class: "font-claude-response", text: "First Claude answer" }),
      new MockElement({ attrs: { "data-testid": "user-message" }, text: "Second question" }),
      new MockElement({ class: "font-claude-response", text: "Second Claude answer" })
    );
    const res4 = await runAdapterCapture("claude.ai", new MockElement({ tag: "body" }).append(claudeMain));
    expect(res4.ok).toBe(true);
    expect(res4.turns).toEqual([
      { role: "user", text: "First question" },
      { role: "assistant", text: "First Claude answer" },
      { role: "user", text: "Second question" },
      { role: "assistant", text: "Second Claude answer" },
    ]);

    // 5. Gemini with user-query + model-response (no selector break after user-query)
    const geminiMain = new MockElement({ tag: "main" }).append(
      new MockElement({ tag: "user-query" }).append(
        new MockElement({ class: "query-text", text: "Summarize GCP Cloud Run limits" })
      ),
      new MockElement({ tag: "model-response" }).append(
        new MockElement({ class: "markdown", text: "Cloud Run scales to zero with min-instances=0." })
      )
    );
    const res5 = await runAdapterCapture("gemini.google.com", new MockElement({ tag: "body" }).append(geminiMain));
    expect(res5.ok).toBe(true);
    expect(res5.turns).toEqual([
      { role: "user", text: "Summarize GCP Cloud Run limits" },
      { role: "assistant", text: "Cloud Run scales to zero with min-instances=0." },
    ]);

    // 6. Perplexity adapter
    const perplexityMain = new MockElement({ tag: "main" }).append(
      new MockElement({ attrs: { "data-testid": "user-query" }, text: "Compare Vite vs Turbopack" }),
      new MockElement({ class: "prose", text: "Turbopack is Rust-based and built into Next.js." })
    );
    const res6 = await runAdapterCapture("www.perplexity.ai", new MockElement({ tag: "body" }).append(perplexityMain));
    expect(res6.ok).toBe(true);
    expect(res6.sourceApp).toBe("other");
    expect(res6.sourceLabel).toBe("Perplexity");
    expect(res6.turns).toEqual([
      { role: "user", text: "Compare Vite vs Turbopack" },
      { role: "assistant", text: "Turbopack is Rust-based and built into Next.js." },
    ]);

    // 7. DeepSeek adapter
    const deepseekMain = new MockElement({ tag: "main" }).append(
      new MockElement({ class: "ds-message", text: "Write a SQL window function" }),
      new MockElement({ class: "ds-markdown", text: "SELECT id, ROW_NUMBER() OVER () FROM t;" })
    );
    const res7 = await runAdapterCapture("chat.deepseek.com", new MockElement({ tag: "body" }).append(deepseekMain));
    expect(res7.ok).toBe(true);
    expect(res7.sourceApp).toBe("other");
    expect(res7.sourceLabel).toBe("DeepSeek");
    expect(res7.turns).toEqual([
      { role: "user", text: "Write a SQL window function" },
      { role: "assistant", text: "SELECT id, ROW_NUMBER() OVER () FROM t;" },
    ]);

    // 8. Unknown custom AI web app via universal generic adapter
    const genericMain = new MockElement({ tag: "main" }).append(
      new MockElement({ attrs: { "data-role": "user" }, text: "Help debug CORS headers" }),
      new MockElement({ attrs: { "data-role": "assistant" }, text: "Return Access-Control-Allow-Origin for valid origins." })
    );
    const res8 = await runAdapterCapture("my-ai.example.com", new MockElement({ tag: "body" }).append(genericMain));
    expect(res8.ok).toBe(true);
    expect(res8.sourceApp).toBe("other");
    expect(res8.sourceLabel).toBe("my-ai.example.com");
    expect(res8.turns).toEqual([
      { role: "user", text: "Help debug CORS headers" },
      { role: "assistant", text: "Return Access-Control-Allow-Origin for valid origins." },
    ]);
  });

  it("supports safe 1-click pairing against the live Relay URL without reading cookies", () => {
    const background = readExtFile("background.js");
    const popup = readExtFile("popup.js");
    const expectedDefault =
      'const DEFAULT_SERVER_URL = "https://relay-web-515971250970.asia-south1.run.app";';

    expect(background).toContain(expectedDefault);
    expect(popup).toContain(expectedDefault);
    expect(popup).toContain("isRelayOrigin");
    expect(popup).toContain("/api/auth/extension-token");
    expect(popup).toContain('credentials: "include"');
    expect(popup).not.toContain("document.cookie");
    expect(popup).not.toContain("chrome.cookies");
  });

  it("captures entire long conversations including upward lazy-loaded history and >60 scroll screens", async () => {
    const TOTAL_TURNS = 80;
    const allTurns = Array.from({ length: TOTAL_TURNS }, (_, idx) => {
      const n = idx + 1;
      const role = n % 2 === 1 ? "user" : "assistant";
      const text = role === "user" ? `User message ${n}` : `Assistant message ${n}`;
      return { n, role, text };
    });

    // Start with only the newest 40 turns loaded (batches 21..40 and 1..20 load upward on scrollTop === 0)
    let loadedStart = 40;
    let internalScrollTop = 20000;
    let currentScrollHeight = 20500;
    const clientHeight = 500;

    const scroller = new MockElement({
      class: "overflow-y-auto",
      scrollHeight: currentScrollHeight,
      clientHeight,
      overflowY: "auto",
    });

    const renderWindow = () => {
      scroller.children = [];
      const loadedCount = TOTAL_TURNS - loadedStart;
      const pxPerTurn = currentScrollHeight / loadedCount;
      const winTop = internalScrollTop - 500;
      const winBottom = internalScrollTop + clientHeight + 500;

      for (let i = 0; i < loadedCount; i += 1) {
        const yStart = i * pxPerTurn;
        const yEnd = yStart + pxPerTurn;
        if (yEnd < winTop || yStart > winBottom) continue;

        const turn = allTurns[loadedStart + i];
        const node = new MockElement({
          tag: "section",
          attrs: {
            "data-testid": `conversation-turn-${turn.n}`,
            "data-turn": turn.role,
          },
        }).append(
          new MockElement({
            class: turn.role === "user" ? "whitespace-pre-wrap" : "markdown",
            text: turn.text,
          })
        );
        scroller.append(node);
      }
    };

    Object.defineProperty(scroller, "scrollHeight", {
      get: () => currentScrollHeight,
      set: (val: number) => {
        currentScrollHeight = val;
      },
      configurable: true,
    });

    Object.defineProperty(scroller, "scrollTop", {
      get: () => internalScrollTop,
      set: (next: number) => {
        const clamped = Math.max(0, Math.min(currentScrollHeight - clientHeight, next));
        internalScrollTop = clamped;

        // Simulate 2 upward lazy-load batches with browser scroll-anchoring shifting scrollTop down.
        if (clamped === 0 && loadedStart === 40) {
          loadedStart = 20;
          currentScrollHeight = 31250;
          internalScrollTop = 10750;
        } else if (clamped === 0 && loadedStart === 20) {
          loadedStart = 0;
          currentScrollHeight = 42000;
          internalScrollTop = 10750;
        }

        renderWindow();
      },
      configurable: true,
    });

    renderWindow();

    const main = new MockElement({ tag: "main" }).append(scroller);
    const body = new MockElement({ tag: "body" }).append(main);

    const res = await runAdapterCapture("chatgpt.com", body, { fastTimers: true });
    expect(res.ok).toBe(true);
    expect(res.turns).toHaveLength(80);
    expect(res.turns?.[0]).toEqual({ role: "user", text: "User message 1" });
    expect(res.turns?.[79]).toEqual({ role: "assistant", text: "Assistant message 80" });
  });

  it("prefers richer ChatGPT turn selectors over decoy 2-turn / 13-char [data-message-author-role] nodes", async () => {
    const main = new MockElement({ tag: "main" }).append(
      // Decoy legacy nodes totaling 13 chars
      new MockElement({ attrs: { "data-message-author-role": "user" }, text: "Hello!" }),
      new MockElement({ attrs: { "data-message-author-role": "assistant" }, text: "Hi there" }),
      // Actual modern Interview Preparation thread (>400 chars)
      new MockElement({ tag: "section", attrs: { "data-turn-key": "turn-1:u" } }).append(
        new MockElement({ tag: "h4", class: "sr-only", text: "You said:" }),
        new MockElement({ text: "I am preparing for a senior backend engineering interview focusing on distributed systems, SQL indexing, and Node.js internals." })
      ),
      new MockElement({ tag: "section", attrs: { "data-turn-key": "turn-2:a" } }).append(
        new MockElement({ tag: "h4", class: "sr-only", text: "ChatGPT said:" }),
        new MockElement({ text: "Let us cover B-Tree vs hash indexes, WAL durability, read replicas, and replication lag mitigation strategies first." })
      ),
      new MockElement({ tag: "section", attrs: { "data-turn-key": "turn-3:u" } }).append(
        new MockElement({ tag: "h4", class: "sr-only", text: "You said:" }),
        new MockElement({ text: "How should I explain event loop phases clearly in 60 seconds during a live interview?" })
      ),
      new MockElement({ tag: "section", attrs: { "data-turn-key": "turn-4:a" } }).append(
        new MockElement({ tag: "h4", class: "sr-only", text: "ChatGPT said:" }),
        new MockElement({ text: "Structure your explanation around timers, pending callbacks, poll phase, check phase (setImmediate), and close callbacks." })
      ),
      new MockElement({ tag: "section", attrs: { "data-turn-key": "turn-5:u" } }).append(
        new MockElement({ tag: "h4", class: "sr-only", text: "You said:" }),
        new MockElement({ text: "Give me two concise SQL window function practice questions with expected edge cases." })
      ),
      new MockElement({ tag: "section", attrs: { "data-turn-key": "turn-6:a" } }).append(
        new MockElement({ tag: "h4", class: "sr-only", text: "ChatGPT said:" }),
        new MockElement({ text: "1) Find the second highest salary per department using DENSE_RANK(). 2) Compute a 7-day rolling active user count handling missing dates." })
      )
    );

    const res = await runAdapterCapture("chatgpt.com", new MockElement({ tag: "body" }).append(main), {
      fastTimers: true,
    });
    expect(res.ok).toBe(true);
    expect(res.turns).toHaveLength(6);
    expect(res.turns?.[0].role).toBe("user");
    expect(res.turns?.[0].text).toContain("distributed systems");
    expect(res.turns?.[5].role).toBe("assistant");
    expect(res.turns?.[5].text).toContain("DENSE_RANK()");
  });

  it("scopes capture to the active ChatGPT SPA shell and ignores inactive cached shells", async () => {
    const inactiveShell = new MockElement({
      attrs: { "data-app-shell-active-page": "false" },
      display: "none",
    }).append(
      new MockElement({ tag: "main" }).append(
        new MockElement({ attrs: { "data-testid": "conversation-turn-1", "data-turn": "user" }, text: "Hello!" }),
        new MockElement({ attrs: { "data-testid": "conversation-turn-2", "data-turn": "assistant" }, text: "Hi there" })
      )
    );

    const activeShell = new MockElement({
      attrs: { "data-app-shell-active-page": "true" },
    }).append(
      new MockElement({ tag: "main" }).append(
        new MockElement({
          tag: "section",
          attrs: { "data-testid": "conversation-turn-1", "data-turn": "user" },
          text: "Interview Prep: walk me through database isolation levels.",
        }),
        new MockElement({
          tag: "section",
          attrs: { "data-testid": "conversation-turn-2", "data-turn": "assistant" },
          text: "The four ANSI SQL levels are Read Uncommitted, Read Committed, Repeatable Read, and Serializable.",
        }),
        new MockElement({
          tag: "section",
          attrs: { "data-testid": "conversation-turn-3", "data-turn": "user" },
          text: "Which anomalies does Repeatable Read prevent in PostgreSQL?",
        }),
        new MockElement({
          tag: "section",
          attrs: { "data-testid": "conversation-turn-4", "data-turn": "assistant" },
          text: "In PostgreSQL MVCC, Repeatable Read prevents dirty reads, non-repeatable reads, and phantom reads.",
        })
      )
    );

    const body = new MockElement({ tag: "body" }).append(inactiveShell, activeShell);
    const res = await runAdapterCapture("chatgpt.com", body, { fastTimers: true });
    expect(res.ok).toBe(true);
    expect(res.turns).toHaveLength(4);
    expect(res.turns?.[0].text).toContain("database isolation levels");
    expect(res.turns?.[3].text).toContain("PostgreSQL MVCC");
  });

  it("keeps assistant turns containing tool inner nodes and avoids tiny .whitespace-pre-wrap truncation", async () => {
    const fullExplanation =
      "To prepare effectively for system design rounds, start with clarifying functional requirements, estimate read/write QPS and storage growth, sketch the core API contract, then design data partitioning and failure recovery.";

    const main = new MockElement({ tag: "main" }).append(
      new MockElement({
        tag: "section",
        attrs: { "data-testid": "conversation-turn-1", "data-turn": "user" },
        text: "How should I structure a system design interview answer?",
      }),
      new MockElement({
        tag: "section",
        attrs: { "data-testid": "conversation-turn-2" },
      }).append(
        new MockElement({ attrs: { "data-message-author-role": "tool" }, text: "search" }),
        new MockElement({ attrs: { "data-message-author-role": "assistant" } }).append(
          new MockElement({ class: "whitespace-pre-wrap", text: "Plain text" }),
          new MockElement({ text: fullExplanation })
        )
      )
    );

    const res = await runAdapterCapture("chatgpt.com", new MockElement({ tag: "body" }).append(main), {
      fastTimers: true,
    });
    expect(res.ok).toBe(true);
    expect(res.turns).toHaveLength(2);
    expect(res.turns?.[1].role).toBe("assistant");
    expect(res.turns?.[1].text).toContain(fullExplanation);
  });

  it("reaches the true bottom of a 250,000px mega-thread via adaptive step sizing", async () => {
    const TOTAL_TURNS = 40;
    const TURN_HEIGHT = 6250; // 40 * 6250 = 250,000px
    const TOTAL_HEIGHT = TOTAL_TURNS * TURN_HEIGHT;
    const clientHeight = 700;
    let internalScrollTop = TOTAL_HEIGHT - clientHeight; // 249,300 (starts at bottom)

    const allTurns = Array.from({ length: TOTAL_TURNS }, (_, idx) => {
      const n = idx + 1;
      const role = n % 2 === 1 ? "user" : "assistant";
      return {
        n,
        role,
        text: `${role === "user" ? "Mega user" : "Mega assistant"} turn ${n}: ${"Interview prep detail ".repeat(8)}`,
      };
    });

    const scroller = new MockElement({
      class: "overflow-y-auto",
      scrollHeight: TOTAL_HEIGHT,
      clientHeight,
      overflowY: "auto",
    });

    const renderWindow = () => {
      scroller.children = [];
      const winTop = internalScrollTop - 1500;
      const winBottom = internalScrollTop + clientHeight + 1500;

      for (let i = 0; i < TOTAL_TURNS; i += 1) {
        const yStart = i * TURN_HEIGHT;
        const yEnd = yStart + TURN_HEIGHT;
        if (yEnd < winTop || yStart > winBottom) continue;

        const turn = allTurns[i];
        scroller.append(
          new MockElement({
            tag: "section",
            attrs: {
              "data-testid": `conversation-turn-${turn.n}`,
              "data-turn": turn.role,
            },
          }).append(
            new MockElement({
              class: turn.role === "user" ? "whitespace-pre-wrap" : "markdown",
              text: turn.text,
            })
          )
        );
      }
    };

    Object.defineProperty(scroller, "scrollHeight", {
      get: () => TOTAL_HEIGHT,
      configurable: true,
    });

    Object.defineProperty(scroller, "scrollTop", {
      get: () => internalScrollTop,
      set: (next: number) => {
        internalScrollTop = Math.max(0, Math.min(TOTAL_HEIGHT - clientHeight, next));
        renderWindow();
      },
      configurable: true,
    });

    renderWindow();

    const body = new MockElement({ tag: "body" }).append(
      new MockElement({ tag: "main" }).append(scroller)
    );

    const res = await runAdapterCapture("chatgpt.com", body, { fastTimers: true });
    expect(res.ok).toBe(true);
    expect(res.turns).toHaveLength(40);
    expect(res.turns?.[0].text).toContain("Mega user turn 1:");
    expect(res.turns?.[39].text).toContain("Mega assistant turn 40:");
    expect(res.debug?.reachedBottom).toBe(true);
  });
});
