"use strict";

/**
 * Isolated site adapters for major AI chat apps plus a universal web-chat fallback.
 * Only injected into the active tab when the user clicks Save or Load.
 */
(function () {
  const BLOCK_TAGS = new Set([
    "P",
    "DIV",
    "SECTION",
    "ARTICLE",
    "LI",
    "PRE",
    "BLOCKQUOTE",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "TR",
    "BR",
    "HR",
  ]);

  function getNodeText(node) {
    if (!node) return "";
    const inner = node.innerText !== undefined ? String(node.innerText).trim() : "";
    if (inner) return inner;
    return String(node.textContent || "").trim();
  }

  const INLINE_FORMATTING_TAGS = new Set([
    "SPAN",
    "CODE",
    "STRONG",
    "EM",
    "B",
    "I",
    "A",
    "SMALL",
    "SUB",
    "SUP",
  ]);

  function extractCleanTextWithoutChrome(el) {
    if (!el) return "";
    if (!el.childNodes || el.childNodes.length === 0) {
      return stripSpeakerPrefix(getNodeText(el));
    }

    const chunks = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        const val = node.nodeValue || node.textContent || "";
        if (val) chunks.push(val);
        return;
      }
      if (node.nodeType !== 1) return;

      if (
        node.matches &&
        node.matches(
          'button, nav, aside, form, script, style, svg, [aria-hidden="true"], .sr-only, [role="toolbar"]'
        )
      ) {
        return;
      }

      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      const shouldCheckStyle =
        !INLINE_FORMATTING_TAGS.has(tag) ||
        (node.hasAttribute && (node.hasAttribute("style") || node.hasAttribute("hidden")));

      if (
        shouldCheckStyle &&
        typeof window !== "undefined" &&
        typeof window.getComputedStyle === "function"
      ) {
        try {
          const style = window.getComputedStyle(node);
          if (style && (style.display === "none" || style.visibility === "hidden")) {
            return;
          }
        } catch {
          // Ignore computed style errors on detached or mock nodes.
        }
      }

      if (tag === "BR" || tag === "HR") {
        chunks.push("\n");
        return;
      }

      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock) chunks.push("\n");

      const children = node.childNodes || [];
      for (let i = 0; i < children.length; i += 1) {
        walk(children[i]);
      }

      if (isBlock) chunks.push("\n");
    };

    walk(el);
    const cleaned = chunks
      .join("")
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    if (cleaned) {
      return stripSpeakerPrefix(cleaned);
    }
    return stripSpeakerPrefix(getNodeText(el));
  }

  function stripSpeakerPrefix(text) {
    return String(text || "")
      .replace(
        /^(You said:|ChatGPT said:|Claude said:|Gemini said:|Perplexity said:|DeepSeek said:|Grok said:|Copilot said:)\s*/i,
        ""
      )
      .trim();
  }

  function extractTopLevelContentText(el, contentSelector) {
    if (!el) return "";
    if (el.matches && el.matches(contentSelector)) {
      return stripSpeakerPrefix(getNodeText(el));
    }

    const rawMatches = Array.from(el.querySelectorAll(contentSelector));
    const visibleMatches = rawMatches.filter((n) => {
      if (n.closest && n.closest('button, nav, aside, form, [aria-hidden="true"]')) {
        return false;
      }
      return true;
    });

    const topLevelMatches = visibleMatches.filter(
      (n) => !visibleMatches.some((other) => other !== n && other.contains && other.contains(n))
    );

    const parts = topLevelMatches.map((n) => getNodeText(n)).filter(Boolean);
    const joinedParts = parts.join("\n\n").trim();

    if (joinedParts) {
      const rawFull = stripSpeakerPrefix(getNodeText(el));
      if (rawFull.length <= 40 || joinedParts.length >= rawFull.length * 0.45) {
        return joinedParts;
      }
    }

    const cleanFull = extractCleanTextWithoutChrome(el);

    if (!joinedParts) {
      return cleanFull;
    }

    if (cleanFull.length > 40 && joinedParts.length < cleanFull.length * 0.45) {
      return cleanFull;
    }

    return joinedParts;
  }

  function resolveSiteInfo(hostname, pathname) {
    const host = String(hostname || "")
      .toLowerCase()
      .replace(/^www\./, "");
    const path = String(pathname || "").toLowerCase();

    if (host === "chatgpt.com" || host === "chat.openai.com") {
      return { sourceApp: "chatgpt", adapterKey: "chatgpt", label: "ChatGPT" };
    }
    if (host === "claude.ai") {
      return { sourceApp: "claude", adapterKey: "claude", label: "Claude" };
    }
    if (host === "gemini.google.com") {
      return { sourceApp: "gemini", adapterKey: "gemini", label: "Gemini" };
    }
    if (host === "perplexity.ai") {
      return { sourceApp: "other", adapterKey: "perplexity", label: "Perplexity" };
    }
    if (host === "chat.deepseek.com") {
      return { sourceApp: "other", adapterKey: "deepseek", label: "DeepSeek" };
    }
    if (host === "grok.com" || ((host === "x.com" || host === "twitter.com") && path.startsWith("/i/grok"))) {
      return { sourceApp: "other", adapterKey: "grok", label: "Grok" };
    }
    if (host === "chat.mistral.ai") {
      return { sourceApp: "other", adapterKey: "mistral", label: "Mistral" };
    }
    if (host === "poe.com") {
      return { sourceApp: "other", adapterKey: "poe", label: "Poe" };
    }
    if (host === "copilot.microsoft.com") {
      return { sourceApp: "other", adapterKey: "copilot", label: "Copilot" };
    }
    if (host === "meta.ai") {
      return { sourceApp: "other", adapterKey: "generic", label: "Meta AI" };
    }
    if (host === "kimi.moonshot.cn" || host === "kimi.ai" || host === "kimi.com") {
      return { sourceApp: "other", adapterKey: "generic", label: "Kimi" };
    }
    if (host === "openrouter.ai") {
      return { sourceApp: "other", adapterKey: "generic", label: "OpenRouter" };
    }
    if (host === "huggingface.co") {
      return { sourceApp: "other", adapterKey: "generic", label: "HuggingChat" };
    }

    if (host) {
      return {
        sourceApp: "other",
        adapterKey: "generic",
        label: host.slice(0, 40),
      };
    }

    return null;
  }

  function genericResolveRole(el) {
    const roleAttrs = [
      "data-message-author-role",
      "data-role",
      "data-author",
      "data-sender",
      "data-turn",
    ];
    for (const attr of roleAttrs) {
      const direct = el.getAttribute && el.getAttribute(attr);
      const innerNode = el.querySelector && el.querySelector(`[${attr}]`);
      const ancestorNode = el.closest && el.closest(`[${attr}]`);
      const val = String(
        direct ||
          (innerNode && innerNode.getAttribute(attr)) ||
          (ancestorNode && ancestorNode.getAttribute(attr)) ||
          ""
      )
        .trim()
        .toLowerCase();

      if (val === "system" || val === "tool") return null;
      if (val === "user" || val === "human") return "user";
      if (val === "assistant" || val === "model" || val === "ai" || val === "bot") {
        return "assistant";
      }
    }

    const meta = [
      (el.getAttribute && el.getAttribute("data-testid")) || "",
      (el.getAttribute && el.getAttribute("data-test-id")) || "",
      (el.getAttribute && el.getAttribute("aria-label")) || "",
      (el.getAttribute && el.getAttribute("class")) || "",
    ]
      .join(" ")
      .toLowerCase();

    if (/\b(user|human|prompt|query|question|outgoing)\b/.test(meta)) {
      return "user";
    }
    if (/\b(assistant|bot|model|ai|response|answer|incoming)\b/.test(meta)) {
      return "assistant";
    }

    if (
      (el.matches && el.matches(".markdown, .prose")) ||
      (el.querySelector && el.querySelector(".markdown, .prose"))
    ) {
      return "assistant";
    }
    if (
      el.matches &&
      el.matches(".whitespace-pre-wrap") &&
      !(el.closest && el.closest(".markdown, .prose"))
    ) {
      return "user";
    }

    return "assistant";
  }

  const GENERIC_COMPOSER_SELECTORS = [
    'textarea[placeholder*="Ask"]',
    'textarea[placeholder*="ask"]',
    'textarea[placeholder*="Message"]',
    'textarea[placeholder*="message"]',
    'textarea[placeholder*="Type"]',
    'textarea[placeholder*="Send"]',
    'textarea[placeholder*="Prompt"]',
    'textarea[placeholder*="Chat"]',
    'div[contenteditable="true"][role="textbox"]',
    'div.ProseMirror[contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    "main textarea",
    "form textarea",
    'main div[contenteditable="true"]',
    'div[contenteditable="true"]',
    "textarea",
  ];

  const DEFAULT_UNCAPTURABLE = [
    "img",
    "canvas",
    "video",
    "audio",
    '[data-testid*="attachment"]',
    'a[download]',
  ];

  window.__RELAY_SITES__ = {
    resolveSiteInfo,

    detectSite(hostname) {
      const info = resolveSiteInfo(hostname, "");
      return info ? info.sourceApp : null;
    },

    chatgpt: {
      scrollContainerSelectors: [
        "[data-scroll-root]",
        "main [data-scroll-root]",
        'main div[class*="overflow-y-auto"]',
        'main div[class*="overflow-y-scroll"]',
        'div[class*="overflow-y-auto"]',
        "main",
      ],
      turnSelectorGroups: [
        '[data-testid^="conversation-turn"]',
        "[data-turn-key]",
        "[data-content-search-unit-key], [data-chatgpt-search-unit-key]",
        "[data-message-author-role]",
        '[data-turn="user"], [data-turn="assistant"]',
        "[data-turn-id]",
        "[data-message-id]",
        'main article, [role="main"] article',
        'main section[data-turn], main section[data-testid], [role="main"] section[data-turn], [role="main"] section[data-testid]',
        'main .markdown, main .prose, main .whitespace-pre-wrap, [role="main"] .markdown, [role="main"] .prose, [role="main"] .whitespace-pre-wrap',
      ],
      resolveRole(el) {
        const directAuthor = el.getAttribute && el.getAttribute("data-message-author-role");
        if (directAuthor === "user" || directAuthor === "assistant") {
          return directAuthor;
        }
        if (directAuthor === "system" || directAuthor === "tool") {
          return null;
        }

        if (el.querySelectorAll) {
          const innerAuthors = Array.from(el.querySelectorAll("[data-message-author-role]"))
            .map((node) => (node.getAttribute ? node.getAttribute("data-message-author-role") : ""))
            .filter(Boolean);
          if (innerAuthors.length > 0) {
            const validRole = innerAuthors.find((r) => r === "user" || r === "assistant");
            if (validRole) {
              return validRole;
            }
            if (innerAuthors.every((r) => r === "system" || r === "tool")) {
              return null;
            }
          }
        }

        const ancestorAuthorNode = el.closest && el.closest("[data-message-author-role]");
        const ancestorAuthor =
          ancestorAuthorNode && ancestorAuthorNode.getAttribute("data-message-author-role");
        if (ancestorAuthor === "user" || ancestorAuthor === "assistant") {
          return ancestorAuthor;
        }
        if (ancestorAuthor === "system" || ancestorAuthor === "tool") {
          return null;
        }

        const directTurn = el.getAttribute && el.getAttribute("data-turn");
        if (directTurn === "user" || directTurn === "assistant") {
          return directTurn;
        }

        if (el.querySelectorAll) {
          const innerTurns = Array.from(el.querySelectorAll("[data-turn]"))
            .map((node) => (node.getAttribute ? node.getAttribute("data-turn") : ""))
            .filter(Boolean);
          const validTurn = innerTurns.find((r) => r === "user" || r === "assistant");
          if (validTurn) {
            return validTurn;
          }
        }

        const ancestorTurnNode = el.closest && el.closest("[data-turn]");
        const ancestorTurn = ancestorTurnNode && ancestorTurnNode.getAttribute("data-turn");
        if (ancestorTurn === "user" || ancestorTurn === "assistant") {
          return ancestorTurn;
        }

        const unitAttrs = [
          "data-content-search-unit-key",
          "data-chatgpt-search-unit-key",
          "data-turn-key",
        ];
        for (const attr of unitAttrs) {
          const unitVal = String((el.getAttribute && el.getAttribute(attr)) || "").trim();
          if (/:(user|u)$/i.test(unitVal)) return "user";
          if (/:(assistant|a)$/i.test(unitVal)) return "assistant";
        }

        if (el.querySelector && el.querySelector("[data-user-message-bubble]")) {
          return "user";
        }

        const ancestorTurnTestId =
          el.closest && el.closest('[data-testid^="conversation-turn"]');
        const testId =
          (el.getAttribute && el.getAttribute("data-testid")) ||
          (ancestorTurnTestId && ancestorTurnTestId.getAttribute("data-testid")) ||
          "";
        if (testId.includes("user")) return "user";
        if (testId.includes("assistant")) return "assistant";

        const headingScope = (el.closest && el.closest("article, section")) || el;
        const headingNodes = Array.from(
          headingScope.querySelectorAll("h1, h2, h3, h4, h5, h6, .sr-only")
        );
        for (const h of headingNodes) {
          const label = getNodeText(h);
          if (/^you said\b/i.test(label)) return "user";
          if (/^(chatgpt|assistant) said\b/i.test(label)) return "assistant";
        }

        if (
          (el.matches && el.matches(".markdown, .prose")) ||
          (el.querySelector && el.querySelector(".markdown, .prose"))
        ) {
          return "assistant";
        }
        if (
          el.matches &&
          el.matches(".whitespace-pre-wrap") &&
          !(el.closest && el.closest(".markdown, .prose"))
        ) {
          return "user";
        }

        return "assistant";
      },
      extractTurnText(el) {
        return extractTopLevelContentText(
          el,
          ".markdown, .prose, .whitespace-pre-wrap, [data-message-content], .cm-content"
        );
      },
      extractBySpeakerHeadings(root) {
        const scope = root || document;
        const headings = Array.from(scope.querySelectorAll("h1, h2, h3, h4, h5, h6, .sr-only"));
        const seenContainers = new Set();
        const results = [];

        for (const h of headings) {
          const label = getNodeText(h);
          if (!/^(you|chatgpt|assistant)\s+said:?$/i.test(label)) continue;
          const container = (h.closest && h.closest("article, section")) || h.parentElement;
          if (!container || seenContainers.has(container)) continue;
          seenContainers.add(container);

          const role = /^you\s+said/i.test(label) ? "user" : "assistant";
          const text = this.extractTurnText(container);
          if (!text) continue;
          results.push({ el: container, role, text });
        }

        return results;
      },
      composerSelectors: [
        "#prompt-textarea",
        'div[contenteditable="true"][id="prompt-textarea"]',
        'div[contenteditable="true"][data-virtualkeyboard]',
        'textarea[name="prompt-textarea"]',
        'form div[contenteditable="true"]',
        'main div[contenteditable="true"]',
        "form textarea",
      ],
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },

    claude: {
      scrollContainerSelectors: [
        'div[class*="overflow-y-auto"]',
        'main div[class*="overflow-y-scroll"]',
        "main",
      ],
      turnSelectorGroups: [
        '[data-testid="user-message"], .font-claude-response, .font-claude-message',
        '[data-testid="user-message"], [data-is-streaming]',
        '[data-testid*="user-message"], [data-testid*="assistant-message"], [data-testid*="chat-message"]',
        '[data-testid="user-message"], main .prose, [role="main"] .prose',
      ],
      resolveRole(el) {
        const testId = (el.getAttribute && el.getAttribute("data-testid")) || "";
        if (
          testId.includes("user") ||
          (el.matches && el.matches('[data-testid="user-message"]')) ||
          (el.querySelector && el.querySelector('[data-testid="user-message"]'))
        ) {
          return "user";
        }
        return "assistant";
      },
      extractTurnText(el) {
        return extractTopLevelContentText(
          el,
          ".standard-markdown, .progressive-markdown, .font-claude-response, .font-claude-message, .prose, .whitespace-pre-wrap"
        );
      },
      composerSelectors: [
        'div.ProseMirror[contenteditable="true"]',
        'fieldset div[contenteditable="true"]',
        'div[contenteditable="true"]',
      ],
      uncapturableSelectors: [
        "img",
        "canvas",
        "video",
        "audio",
        '[data-testid*="file"]',
        '[data-testid*="attachment"]',
      ],
    },

    gemini: {
      scrollContainerSelectors: [
        "infinite-scroller",
        'main div[class*="scroll"]',
        'main div[class*="overflow-y-auto"]',
        "main",
      ],
      turnSelectorGroups: [
        "user-query, model-response",
        "user-query-content, model-response",
        '[data-test-id="user-query"], [data-test-id="model-response-container"], [data-test-id="model-response"]',
        ".query-content, .response-content",
      ],
      resolveRole(el) {
        const tag = el.tagName ? el.tagName.toLowerCase() : "";
        const testId = (el.getAttribute && el.getAttribute("data-test-id")) || "";
        if (
          tag === "user-query" ||
          tag === "user-query-content" ||
          testId.includes("user-query") ||
          (el.classList && el.classList.contains("query-content"))
        ) {
          return "user";
        }
        return "assistant";
      },
      extractTurnText(el) {
        return extractTopLevelContentText(
          el,
          ".query-text, .markdown, message-content, .model-response-text, .response-container-content"
        );
      },
      composerSelectors: [
        'rich-textarea div[contenteditable="true"]',
        'div.ql-editor[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        "textarea",
      ],
      uncapturableSelectors: [
        "img",
        "canvas",
        "video",
        "audio",
        ".uploaded-file",
        '[data-test-id*="attachment"]',
      ],
    },

    perplexity: {
      scrollContainerSelectors: [
        'main div[class*="overflow-y-auto"]',
        'div[class*="overflow-y-auto"]',
        "main",
      ],
      turnSelectorGroups: [
        '[data-testid*="query"], .prose',
        'main h1, main .prose, [role="main"] .prose',
        "main .markdown, main .whitespace-pre-wrap",
      ],
      resolveRole(el) {
        const tag = el.tagName ? el.tagName.toLowerCase() : "";
        const testId = (el.getAttribute && el.getAttribute("data-testid")) || "";
        if (tag === "h1" || testId.includes("query")) return "user";
        return genericResolveRole(el);
      },
      extractTurnText(el) {
        return extractTopLevelContentText(el, ".prose, .markdown, .whitespace-pre-wrap, h1");
      },
      composerSelectors: GENERIC_COMPOSER_SELECTORS,
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },

    deepseek: {
      scrollContainerSelectors: [
        'div[class*="overflow-y-auto"]',
        'div[class*="scroll"]',
        "main",
      ],
      turnSelectorGroups: [
        ".ds-message, .ds-markdown",
        'main [class*="message"], main .markdown, main .prose',
      ],
      resolveRole(el) {
        const cls = (el.getAttribute && el.getAttribute("class")) || "";
        if (cls.includes("ds-markdown") || (el.querySelector && el.querySelector(".ds-markdown"))) {
          return "assistant";
        }
        if (cls.includes("ds-message")) {
          return "user";
        }
        return genericResolveRole(el);
      },
      extractTurnText(el) {
        return extractTopLevelContentText(
          el,
          ".ds-markdown, .markdown, .prose, .whitespace-pre-wrap"
        );
      },
      composerSelectors: [
        "#chat-input",
        'textarea[placeholder*="DeepSeek"]',
        ...GENERIC_COMPOSER_SELECTORS,
      ],
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },

    grok: {
      scrollContainerSelectors: [
        'main div[class*="overflow-y-auto"]',
        'div[class*="overflow-y-auto"]',
        "main",
      ],
      turnSelectorGroups: [
        ".message-bubble",
        '[data-testid*="message"], main .prose, main .markdown',
      ],
      resolveRole: genericResolveRole,
      extractTurnText(el) {
        return extractTopLevelContentText(el, ".markdown, .prose, .whitespace-pre-wrap");
      },
      composerSelectors: GENERIC_COMPOSER_SELECTORS,
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },

    mistral: {
      scrollContainerSelectors: [
        'main div[class*="overflow-y-auto"]',
        'div[class*="overflow-y-auto"]',
        "main",
      ],
      turnSelectorGroups: [
        "[data-message-author-role]",
        'main .prose, main .markdown, main [class*="message"]',
      ],
      resolveRole: genericResolveRole,
      extractTurnText(el) {
        return extractTopLevelContentText(el, ".markdown, .prose, .whitespace-pre-wrap");
      },
      composerSelectors: GENERIC_COMPOSER_SELECTORS,
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },

    poe: {
      scrollContainerSelectors: [
        'div[class*="InfiniteScroll"]',
        'div[class*="overflow-y-auto"]',
        "main",
      ],
      turnSelectorGroups: [
        '[class*="Message_row"], [class*="ChatMessage_messageRow"]',
        'main [class*="message"], main .markdown, main .prose',
      ],
      resolveRole(el) {
        const cls = (el.getAttribute && el.getAttribute("class")) || "";
        if (/human|rightSide/i.test(cls)) return "user";
        if (/bot|leftSide/i.test(cls)) return "assistant";
        return genericResolveRole(el);
      },
      extractTurnText(el) {
        return extractTopLevelContentText(
          el,
          '[class*="Markdown_markdownContainer"], .markdown, .prose, .whitespace-pre-wrap'
        );
      },
      composerSelectors: GENERIC_COMPOSER_SELECTORS,
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },

    copilot: {
      scrollContainerSelectors: [
        'main div[class*="overflow-y-auto"]',
        'div[class*="overflow-y-auto"]',
        "main",
      ],
      turnSelectorGroups: [
        '[data-content="user-message"], [data-content="ai-message"]',
        '[data-testid*="user-message"], [data-testid*="ai-message"]',
        'main .prose, main .markdown, main article',
      ],
      resolveRole(el) {
        const dc = (el.getAttribute && el.getAttribute("data-content")) || "";
        if (dc === "user-message") return "user";
        if (dc === "ai-message") return "assistant";
        return genericResolveRole(el);
      },
      extractTurnText(el) {
        return extractTopLevelContentText(el, ".markdown, .prose, .whitespace-pre-wrap");
      },
      composerSelectors: GENERIC_COMPOSER_SELECTORS,
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },

    generic: {
      scrollContainerSelectors: [
        'main div[class*="overflow-y-auto"]',
        'main div[class*="overflow-y-scroll"]',
        'div[class*="overflow-y-auto"]',
        '[role="log"]',
        "main",
      ],
      turnSelectorGroups: [
        "[data-message-author-role]",
        '[data-role="user"], [data-role="assistant"], [data-author="user"], [data-author="assistant"]',
        '[data-testid*="user-message"], [data-testid*="assistant-message"], [data-testid*="bot-message"], [data-testid*="ai-message"]',
        '[role="log"] > div, [role="log"] article',
        'main article, [role="main"] article',
        'main [class*="message-content"], main [class*="chat-message"], main [class*="message-bubble"], [role="main"] [class*="message"]',
        'main .markdown, main .prose, main .whitespace-pre-wrap, [role="main"] .markdown, [role="main"] .prose, [role="main"] .whitespace-pre-wrap',
      ],
      resolveRole: genericResolveRole,
      extractTurnText(el) {
        return extractTopLevelContentText(
          el,
          ".markdown, .prose, .whitespace-pre-wrap, [data-message-content]"
        );
      },
      composerSelectors: GENERIC_COMPOSER_SELECTORS,
      uncapturableSelectors: DEFAULT_UNCAPTURABLE,
    },
  };
})();
