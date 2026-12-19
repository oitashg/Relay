"use strict";

/**
 * Relay DOM capture and safe composer insertion engine.
 * Strictly NEVER reads local files, NEVER runs automatically, and NEVER presses Send.
 */
(function () {
  const MAX_CAPTURE_TURNS = 480;
  const MAX_CAPTURE_CHARS = 360000;
  const HEAD_MAX_TURNS = 12;
  const HEAD_MAX_CHARS = 40000;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function triggerScrollEvents(scroller) {
    try {
      if (scroller && typeof scroller.dispatchEvent === "function" && typeof Event === "function") {
        scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
      }
    } catch {
      // Ignore synthetic scroll dispatch errors.
    }
  }

  function setScrollTop(el, top) {
    if (!el) return;
    try {
      if (typeof el.scrollTo === "function") {
        el.scrollTo({ top, behavior: "instant" });
      }
    } catch {
      // Fall through to direct scrollTop assignment.
    }

    if (Math.abs((el.scrollTop || 0) - top) > 5) {
      const hasStyle = el.style && typeof el.style === "object";
      const prevBehavior = hasStyle ? el.style.scrollBehavior : "";
      if (hasStyle) {
        try {
          el.style.scrollBehavior = "auto";
        } catch {
          // Ignore read-only style errors.
        }
      }
      el.scrollTop = top;
      if (hasStyle) {
        try {
          el.style.scrollBehavior = prevBehavior;
        } catch {
          // Ignore read-only style errors.
        }
      }
    }
  }

  function verifyScrollableContainer(el) {
    if (!el) return false;
    const scrollHeight = el.scrollHeight || 0;
    const clientHeight = el.clientHeight || 0;
    if (scrollHeight <= clientHeight + 20) return false;

    try {
      const orig = el.scrollTop || 0;
      const maxTop = Math.max(0, scrollHeight - clientHeight);
      const probe = orig >= maxTop ? Math.max(0, orig - 10) : Math.min(maxTop, orig + 10);
      setScrollTop(el, probe);
      const moved = Math.abs((el.scrollTop || 0) - orig) >= 1;
      setScrollTop(el, orig);
      return moved;
    } catch {
      return false;
    }
  }

  function hashText(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  function isElementHidden(el, root) {
    let cur = el;
    while (cur && cur !== root && cur !== document.body && cur !== document.documentElement) {
      if (cur.hasAttribute && cur.hasAttribute("hidden")) {
        return true;
      }
      if (cur.getAttribute) {
        if (cur.getAttribute("aria-hidden") === "true") {
          return true;
        }
        if (cur.getAttribute("data-app-shell-active-page") === "false") {
          return true;
        }
      }
      if (typeof window.getComputedStyle === "function") {
        try {
          const style = window.getComputedStyle(cur);
          if (style && (style.display === "none" || style.visibility === "hidden")) {
            return true;
          }
        } catch {
          // Ignore computed style errors on mock or detached nodes.
        }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function getCaptureRoot() {
    const activeShells = Array.from(
      document.querySelectorAll('[data-app-shell-active-page="true"]')
    );
    for (const shell of activeShells) {
      if (!isElementHidden(shell, document)) {
        return shell;
      }
    }
    return document;
  }

  function isExcludedUiElement(el) {
    if (!el || !el.closest) return false;
    return Boolean(
      el.closest('nav, aside, form, header, footer, button, [role="navigation"], [role="dialog"]')
    );
  }

  function filterTopLevelNodes(nodes, root) {
    const allowed = nodes.filter(
      (el) => !isExcludedUiElement(el) && !isElementHidden(el, root || document)
    );
    return allowed.filter(
      (el) => !allowed.some((other) => other !== el && other.contains && other.contains(el))
    );
  }

  function getUniqueDomId(el) {
    if (!el || !el.getAttribute) return "";
    const msgId =
      el.getAttribute("data-message-id") ||
      el.getAttribute("data-turn-id") ||
      el.getAttribute("data-turn-key") ||
      el.getAttribute("data-content-search-unit-key") ||
      el.getAttribute("data-chatgpt-search-unit-key") ||
      "";
    if (msgId) return msgId;

    const testId = el.getAttribute("data-testid") || "";
    if (/^conversation-turn-\d+$/.test(testId)) {
      return testId;
    }
    return "";
  }

  function getSelectorGroups(adapter) {
    return adapter.turnSelectorGroups || adapter.turnSelectors || [];
  }

  function findFirstTurnElement(adapter, root, sites) {
    const best = extractBestVisibleTurns(adapter, root || document, sites);
    return best.turns.length > 0 ? best.turns[0].el : null;
  }

  function findScrollContainer(selectors, sampleTurnEl, root) {
    const scope = root || document;

    // Direct check for ChatGPT's [data-scroll-root] hook first.
    const explicitRoots = Array.from(scope.querySelectorAll("[data-scroll-root]"));
    for (const el of explicitRoots) {
      if (isElementHidden(el, document) || (el.closest && el.closest("pre, code, nav, aside"))) {
        continue;
      }
      if (verifyScrollableContainer(el)) {
        return el;
      }
    }

    if (sampleTurnEl) {
      let bestVerifiedOverflow = null;
      let bestVerifiedRange = -1;
      let bestUnverifiedOverflow = null;
      let bestUnverifiedRange = -1;
      let bestVerifiedPlain = null;
      let current = sampleTurnEl.parentElement;

      while (current && current !== document.body && current !== document.documentElement) {
        if (
          !isElementHidden(current, document) &&
          !(current.closest && current.closest("pre, code, nav, aside"))
        ) {
          const overflowY =
            typeof window.getComputedStyle === "function"
              ? window.getComputedStyle(current).overflowY
              : "";
          const hasOverflowStyle =
            overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
          const scrollH = current.scrollHeight || 0;
          const clientH = current.clientHeight || 0;
          const range = scrollH - clientH;

          if (verifyScrollableContainer(current)) {
            if (hasOverflowStyle) {
              const meetsHeight = clientH >= 150 || !bestVerifiedOverflow;
              if (meetsHeight && range > bestVerifiedRange) {
                bestVerifiedOverflow = current;
                bestVerifiedRange = range;
              }
            } else if (!bestVerifiedPlain) {
              bestVerifiedPlain = current;
            }
          } else if (hasOverflowStyle && range > 40 && range > bestUnverifiedRange) {
            bestUnverifiedOverflow = current;
            bestUnverifiedRange = range;
          }
        }
        current = current.parentElement;
      }

      if (bestVerifiedOverflow) return bestVerifiedOverflow;
      if (bestVerifiedPlain) return bestVerifiedPlain;
      if (bestUnverifiedOverflow) return bestUnverifiedOverflow;
    }

    let bestVerifiedCandidate = null;
    let bestVerifiedArea = -1;
    let bestUnverifiedCandidate = null;
    let bestUnverifiedArea = -1;
    for (const sel of selectors) {
      const candidates = Array.from(scope.querySelectorAll(sel));
      for (const el of candidates) {
        if (isElementHidden(el, document) || (el.closest && el.closest("pre, code, nav, aside"))) {
          continue;
        }
        const area = (el.clientWidth || 0) * (el.clientHeight || 0);
        if (verifyScrollableContainer(el)) {
          if (area > bestVerifiedArea) {
            bestVerifiedArea = area;
            bestVerifiedCandidate = el;
          }
        } else if ((el.scrollHeight || 0) > (el.clientHeight || 0) + 40) {
          if (area > bestUnverifiedArea) {
            bestUnverifiedArea = area;
            bestUnverifiedCandidate = el;
          }
        }
      }
    }
    if (bestVerifiedCandidate) return bestVerifiedCandidate;
    if (bestUnverifiedCandidate) return bestUnverifiedCandidate;

    return document.scrollingElement || document.documentElement;
  }

  function scoreTurnCandidate(selector, turns) {
    let totalChars = 0;
    const roles = new Set();
    for (const t of turns) {
      totalChars += t.text ? t.text.length : 0;
      if (t.role === "user" || t.role === "assistant") {
        roles.add(t.role);
      }
    }
    return {
      selector,
      turns,
      totalChars,
      roleCount: roles.size,
    };
  }

  function isBetterTurnCandidate(cand, best) {
    if (!best) return true;
    if (cand.totalChars > best.totalChars * 1.35 + 60) return true;
    if (best.totalChars < 120 && cand.totalChars > best.totalChars + 30) return true;
    if (best.roleCount < 2 && cand.roleCount === 2 && cand.totalChars >= best.totalChars * 0.9) {
      return true;
    }
    return false;
  }

  function evaluateAdapterGroups(adapter, root) {
    let best = null;
    for (const sel of getSelectorGroups(adapter)) {
      const nodes = filterTopLevelNodes(Array.from(root.querySelectorAll(sel)), root);
      if (nodes.length === 0) continue;

      const candidateExtracted = [];
      for (const el of nodes) {
        const role = adapter.resolveRole(el);
        const text = adapter.extractTurnText(el);
        if (!role || !text) continue;
        candidateExtracted.push({ el, role, text });
      }

      if (candidateExtracted.length === 0) continue;
      const scored = scoreTurnCandidate(sel, candidateExtracted);
      if (isBetterTurnCandidate(scored, best)) {
        best = scored;
      }
    }

    if (typeof adapter.extractBySpeakerHeadings === "function") {
      const rawHeadingTurns = adapter.extractBySpeakerHeadings(root) || [];
      const filteredHeadingTurns = rawHeadingTurns.filter(
        (item) => item && item.el && !isExcludedUiElement(item.el) && !isElementHidden(item.el, root)
      );
      if (filteredHeadingTurns.length > 0) {
        const scored = scoreTurnCandidate("speaker-headings", filteredHeadingTurns);
        if (isBetterTurnCandidate(scored, best)) {
          best = scored;
        }
      }
    }

    return best;
  }

  function extractBestVisibleTurns(adapter, root, sites) {
    const scope = root || document;
    let best = evaluateAdapterGroups(adapter, scope);

    if ((!best || best.totalChars < 120) && sites && sites.generic && adapter !== sites.generic) {
      const genericBest = evaluateAdapterGroups(sites.generic, scope);
      if (genericBest && isBetterTurnCandidate(genericBest, best)) {
        best = {
          ...genericBest,
          selector: `generic:${genericBest.selector}`,
        };
      }
    }

    if (!best) {
      return { selectorUsed: "", turns: [] };
    }
    return { selectorUsed: best.selector, turns: best.turns };
  }

  function getFirstVisibleTurnSignature(adapter, root, sites) {
    const { turns } = extractBestVisibleTurns(adapter, root, sites);
    if (turns.length === 0) return "";
    const first = turns[0];
    const domId = getUniqueDomId(first.el);
    return domId
      ? `${first.role}:${domId}`
      : `${first.role}:${hashText(first.text.slice(0, 120))}:${first.text.length}`;
  }

  async function scrollToTrueTop(scroller, adapter, root, sites) {
    const isScrollable =
      (scroller.scrollHeight || 0) > (scroller.clientHeight || 0) + 20 ||
      (scroller.scrollTop || 0) > 0;
    if (!isScrollable) return;

    const maxTopAttempts = 25;
    const deadline = Date.now() + 9000;
    let prevHeight = scroller.scrollHeight || 0;
    let prevFirstSig = getFirstVisibleTurnSignature(adapter, root, sites);
    let stableCount = 0;

    for (let attempt = 0; attempt < maxTopAttempts && Date.now() < deadline; attempt += 1) {
      setScrollTop(scroller, 0);
      triggerScrollEvents(scroller);
      await sleep(280);

      const newTop = scroller.scrollTop || 0;
      const newHeight = scroller.scrollHeight || 0;
      const newFirstSig = getFirstVisibleTurnSignature(adapter, root, sites);

      if (newTop <= 2 && Math.abs(newHeight - prevHeight) <= 4 && newFirstSig === prevFirstSig) {
        stableCount += 1;
        if (stableCount >= 2) break;
      } else {
        stableCount = 0;
      }

      prevHeight = newHeight;
      prevFirstSig = newFirstSig;
    }
  }

  function boundCapturedTurns(turns, uncapturableSet) {
    const totalChars = turns.reduce((sum, t) => sum + (t.text ? t.text.length : 0), 0);
    if (turns.length <= MAX_CAPTURE_TURNS && totalChars <= MAX_CAPTURE_CHARS) {
      return turns;
    }

    const head = [];
    let headChars = 0;
    for (let i = 0; i < turns.length && head.length < HEAD_MAX_TURNS; i += 1) {
      const len = turns[i].text ? turns[i].text.length : 0;
      if (head.length > 0 && headChars + len > HEAD_MAX_CHARS) break;
      head.push(turns[i]);
      headChars += len;
    }

    const tailBudgetChars = Math.max(0, MAX_CAPTURE_CHARS - headChars);
    const tailBudgetTurns = Math.max(0, MAX_CAPTURE_TURNS - head.length);
    const tail = [];
    let tailChars = 0;

    for (let i = turns.length - 1; i >= head.length && tail.length < tailBudgetTurns; i -= 1) {
      const len = turns[i].text ? turns[i].text.length : 0;
      if (tail.length > 0 && tailChars + len > tailBudgetChars) break;
      tail.push(turns[i]);
      tailChars += len;
    }
    tail.reverse();

    const omittedStart = head.length + 1;
    const omittedEnd = turns.length - tail.length;
    const omittedCount = Math.max(0, omittedEnd - omittedStart + 1);
    if (omittedCount > 0 && uncapturableSet) {
      uncapturableSet.add(
        `Middle turns ${omittedStart}–${omittedEnd} (${omittedCount} turns) were omitted because this conversation exceeded Relay's 360,000-character capture limit.`
      );
    }

    return head.concat(tail);
  }

  function collectVisibleTurns(
    adapter,
    orderedKeys,
    seenMap,
    uncapturableSet,
    root,
    sites,
    state
  ) {
    const scope = root || document;
    const captureState = state || { lockedSelector: "", seenDomIds: new Set() };
    let selectorUsed = "";
    let extractedTurns = [];

    // Fast path: when a structured selector is already locked, skip re-scoring all selector groups
    // and skip text extraction / media scans for any DOM turn ID we have already captured.
    if (
      captureState.lockedSelector &&
      captureState.lockedSelector !== "speaker-headings" &&
      !captureState.lockedSelector.startsWith("generic:")
    ) {
      const nodes = filterTopLevelNodes(
        Array.from(scope.querySelectorAll(captureState.lockedSelector)),
        scope
      );
      if (nodes.length > 0) {
        selectorUsed = captureState.lockedSelector;
        for (const el of nodes) {
          const domId = getUniqueDomId(el);
          if (domId && captureState.seenDomIds.has(domId)) {
            continue;
          }
          const role = adapter.resolveRole(el);
          const text = adapter.extractTurnText(el);
          if (!role || !text) continue;
          extractedTurns.push({ el, role, text, domId });
        }
      } else {
        captureState.lockedSelector = "";
      }
    }

    if (!selectorUsed) {
      const best = extractBestVisibleTurns(adapter, scope, sites);
      selectorUsed = best.selectorUsed;
      extractedTurns = best.turns.map((item) => ({
        ...item,
        domId: getUniqueDomId(item.el),
      }));

      if (
        selectorUsed &&
        selectorUsed !== "speaker-headings" &&
        !selectorUsed.startsWith("generic:") &&
        extractedTurns.length >= 2
      ) {
        const totalChars = extractedTurns.reduce(
          (sum, t) => sum + (t.text ? t.text.length : 0),
          0
        );
        if (totalChars >= 120) {
          captureState.lockedSelector = selectorUsed;
        }
      }
    }

    if (extractedTurns.length === 0) {
      return { selectorUsed, addedCount: 0 };
    }

    let addedCount = 0;
    for (const { el, role, text, domId } of extractedTurns) {
      if (domId && captureState.seenDomIds.has(domId)) {
        continue;
      }

      const key = domId
        ? `${role}:${domId}`
        : `${role}:${hashText(text.slice(0, 400))}:${text.length}`;

      if (!seenMap.has(key)) {
        orderedKeys.push(key);
        seenMap.set(key, { role, text });
        addedCount += 1;
      }

      if (domId) {
        captureState.seenDomIds.add(domId);
      }

      // Detect uncapturable media inside each visible turn
      for (const mediaSel of adapter.uncapturableSelectors) {
        const mediaNodes = el.querySelectorAll(mediaSel);
        if (mediaNodes.length > 0) {
          const turnIndex = orderedKeys.indexOf(key) + 1;
          for (const node of mediaNodes) {
            const tag = node.tagName.toLowerCase();
            if (tag === "img") {
              // Ignore tiny UI avatars/icons <= 36px
              const rect = node.getBoundingClientRect();
              if (rect.width > 0 && rect.width <= 36 && rect.height <= 36) continue;
              uncapturableSet.add(`Image in turn ${turnIndex} (not captured as text)`);
            } else if (tag === "canvas") {
              uncapturableSet.add(`Canvas/diagram in turn ${turnIndex} (not captured as text)`);
            } else if (tag === "video" || tag === "audio") {
              uncapturableSet.add(`${tag} media in turn ${turnIndex} (not captured as text)`);
            } else {
              const label = (node.innerText || node.getAttribute("aria-label") || "attachment")
                .trim()
                .slice(0, 60);
              uncapturableSet.add(`Attachment (${label}) in turn ${turnIndex} (not captured)`);
            }
          }
        }
      }
    }

    return { selectorUsed, addedCount };
  }

  async function captureConversation() {
    const sites = window.__RELAY_SITES__;
    if (!sites) {
      return { ok: false, error: "Site adapter registry not loaded." };
    }

    const siteInfo = sites.resolveSiteInfo
      ? sites.resolveSiteInfo(window.location.hostname, window.location.pathname)
      : null;
    if (!siteInfo) {
      return {
        ok: false,
        error: "Unsupported page. Open an AI chat tab in your browser.",
      };
    }

    const adapter = sites[siteInfo.adapterKey] || sites.generic;
    const root = getCaptureRoot();
    const sampleTurn = findFirstTurnElement(adapter, root, sites);
    const scroller = findScrollContainer(adapter.scrollContainerSelectors, sampleTurn, root);
    const initialScrollTop = scroller.scrollTop || 0;

    // Preserve whatever is currently visible before jumping to top (never mixed in until end).
    const initialOrderedKeys = [];
    const initialSeenMap = new Map();
    const initialState = { lockedSelector: "", seenDomIds: new Set() };
    const uncapturableSet = new Set();
    const initialRes = collectVisibleTurns(
      adapter,
      initialOrderedKeys,
      initialSeenMap,
      uncapturableSet,
      root,
      sites,
      initialState
    );
    let lastSelectorUsed = initialRes.selectorUsed;

    const orderedKeys = [];
    const seenMap = new Map();
    const sweepState = {
      lockedSelector: initialState.lockedSelector,
      seenDomIds: new Set(),
    };
    let stepsRun = 0;
    let reachedBottom = false;

    const isScrollable =
      (scroller.scrollHeight || 0) > (scroller.clientHeight || 0) + 20 || initialScrollTop > 0;

    if (isScrollable) {
      // Phase A: Hydrate any upward lazy-loaded history until the true top stabilizes.
      await scrollToTrueTop(scroller, adapter, root, sites);
      const topRes = collectVisibleTurns(
        adapter,
        orderedKeys,
        seenMap,
        uncapturableSet,
        root,
        sites,
        sweepState
      );
      if (topRes.selectorUsed) lastSelectorUsed = topRes.selectorUsed;

      // Phase B: Full top-to-bottom sweep with adaptive stepDelta and fast already-seen skipping.
      const maxSteps = 320;
      const sweepDeadline = Date.now() + 28000;
      let prevHeight = scroller.scrollHeight || 0;
      let prevAddedCount = topRes.addedCount;

      for (let step = 0; step < maxSteps && Date.now() < sweepDeadline; step += 1) {
        stepsRun += 1;
        const prevTop = scroller.scrollTop || 0;
        const clientH = scroller.clientHeight || 700;
        const currentHeight = scroller.scrollHeight || 0;
        const baseDelta = Math.max(420, Math.floor(clientH * 0.85));
        const stepDelta =
          currentHeight > clientH * 65
            ? Math.max(
                baseDelta,
                Math.min(Math.ceil(currentHeight / 105), Math.max(clientH * 3.5, 3200))
              )
            : baseDelta;
        const maxTop = Math.max(0, currentHeight - clientH);
        const nextTop = Math.min(maxTop, prevTop + stepDelta);

        if (nextTop <= prevTop) {
          await sleep(170);
          triggerScrollEvents(scroller);
          const endRes = collectVisibleTurns(
            adapter,
            orderedKeys,
            seenMap,
            uncapturableSet,
            root,
            sites,
            sweepState
          );
          if (endRes.selectorUsed) lastSelectorUsed = endRes.selectorUsed;
          prevAddedCount = endRes.addedCount;
          if ((scroller.scrollHeight || 0) <= currentHeight + 4) {
            reachedBottom = true;
            break;
          }
          continue;
        }

        const heightGrew = currentHeight > prevHeight + 4;
        prevHeight = currentHeight;

        setScrollTop(scroller, nextTop);
        triggerScrollEvents(scroller);
        await sleep(heightGrew ? 170 : prevAddedCount > 0 ? 100 : 55);
        const stepRes = collectVisibleTurns(
          adapter,
          orderedKeys,
          seenMap,
          uncapturableSet,
          root,
          sites,
          sweepState
        );
        if (stepRes.selectorUsed) lastSelectorUsed = stepRes.selectorUsed;
        prevAddedCount = stepRes.addedCount;

        if (
          (scroller.scrollTop || 0) + (scroller.clientHeight || clientH) >=
          (scroller.scrollHeight || 0) - 8
        ) {
          const bottomHeight = scroller.scrollHeight || 0;
          await sleep(170);
          triggerScrollEvents(scroller);
          const botRes = collectVisibleTurns(
            adapter,
            orderedKeys,
            seenMap,
            uncapturableSet,
            root,
            sites,
            sweepState
          );
          if (botRes.selectorUsed) lastSelectorUsed = botRes.selectorUsed;
          prevAddedCount = botRes.addedCount;
          if ((scroller.scrollHeight || 0) <= bottomHeight + 4) {
            reachedBottom = true;
            break;
          }
        }
      }

      // Guaranteed bottom safety pass: if deadline/maxSteps hit before the end, jump to the bottom.
      if (!reachedBottom) {
        const finalClientH = scroller.clientHeight || 700;
        const finalBottomTop = Math.max(0, (scroller.scrollHeight || 0) - finalClientH);
        setScrollTop(scroller, finalBottomTop);
        triggerScrollEvents(scroller);
        await sleep(200);
        const safetyRes = collectVisibleTurns(
          adapter,
          orderedKeys,
          seenMap,
          uncapturableSet,
          root,
          sites,
          sweepState
        );
        if (safetyRes.selectorUsed) lastSelectorUsed = safetyRes.selectorUsed;
        reachedBottom =
          (scroller.scrollTop || 0) + (scroller.clientHeight || finalClientH) >=
          (scroller.scrollHeight || 0) - 8;
      }
    } else {
      // Short non-scrollable page: quick single capture.
      await sleep(40);
      const shortRes = collectVisibleTurns(
        adapter,
        orderedKeys,
        seenMap,
        uncapturableSet,
        root,
        sites,
        sweepState
      );
      if (shortRes.selectorUsed) lastSelectorUsed = shortRes.selectorUsed;
      reachedBottom = true;
    }

    // Restore user's approximate scroll position.
    setScrollTop(scroller, initialScrollTop);

    // Safety net: if virtualized rendering cleared turns while jumping, re-collect at restored offset.
    if (orderedKeys.length === 0) {
      await sleep(150);
      const retryRes = collectVisibleTurns(
        adapter,
        orderedKeys,
        seenMap,
        uncapturableSet,
        root,
        sites,
        sweepState
      );
      if (retryRes.selectorUsed) lastSelectorUsed = retryRes.selectorUsed;
    }

    // Preserve any initially visible turns that were missed during virtualization jumps.
    for (const key of initialOrderedKeys) {
      if (!seenMap.has(key)) {
        orderedKeys.push(key);
        seenMap.set(key, initialSeenMap.get(key));
      }
    }

    const rawTurns = orderedKeys.map((k) => seenMap.get(k)).filter(Boolean);
    if (rawTurns.length === 0) {
      return {
        ok: false,
        error:
          "No conversation turns found on this page. Make sure a chat is open, or use Paste Transcript in Relay.",
      };
    }

    // Phase C: Bound mammoth chats so server limits (480 turns / 360k chars) are respected honestly.
    const turns = boundCapturedTurns(rawTurns, uncapturableSet);
    const totalChars = turns.reduce((sum, t) => sum + (t.text ? t.text.length : 0), 0);

    return {
      ok: true,
      sourceApp: siteInfo.sourceApp,
      sourceLabel: siteInfo.label,
      sourceUrl: `${window.location.origin}${window.location.pathname}`,
      turns,
      uncapturableItems: Array.from(uncapturableSet).slice(0, 40),
      debug: {
        adapterKey: siteInfo.adapterKey,
        selectorUsed: lastSelectorUsed,
        rootTag: root && root.tagName ? root.tagName.toLowerCase() : "document",
        scrollerTag: scroller && scroller.tagName ? scroller.tagName.toLowerCase() : "unknown",
        scrollHeight: scroller.scrollHeight || 0,
        clientHeight: scroller.clientHeight || 0,
        stepsRun,
        reachedBottom,
        rawTurnCount: rawTurns.length,
        totalChars,
      },
    };
  }

  function isLikelySearchInput(el) {
    if (!el || !el.getAttribute) return false;
    const type = String(el.getAttribute("type") || "").toLowerCase();
    if (type === "search") return true;
    const hint = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("placeholder") || ""}`.toLowerCase();
    return /\bsearch\b/.test(hint);
  }

  function findComposer(selectors) {
    let fallbackSearchMatch = null;
    for (const sel of selectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const el of nodes) {
        if (!el || el.offsetParent === null) continue;
        if (isLikelySearchInput(el)) {
          if (!fallbackSearchMatch) fallbackSearchMatch = el;
          continue;
        }
        return el;
      }
    }
    return fallbackSearchMatch;
  }

  /**
   * Inserts formatted handoff text into the active composer WITHOUT ever submitting or pressing Enter.
   */
  function insertBriefIntoComposer(formattedText) {
    const sites = window.__RELAY_SITES__;
    if (!sites) {
      return { ok: false, fallbackClipboard: true, error: "Site adapter registry not loaded." };
    }

    const siteInfo = sites.resolveSiteInfo
      ? sites.resolveSiteInfo(window.location.hostname, window.location.pathname)
      : null;
    if (!siteInfo) {
      return {
        ok: false,
        fallbackClipboard: true,
        error: "Open an AI chat tab before clicking Load.",
      };
    }

    const adapter = sites[siteInfo.adapterKey] || sites.generic;
    const composer =
      findComposer(adapter.composerSelectors) ||
      (sites.generic ? findComposer(sites.generic.composerSelectors) : null);

    if (!composer) {
      return {
        ok: false,
        fallbackClipboard: true,
        error: "Could not locate the message input box on this page. Use Copy to Clipboard below.",
      };
    }

    try {
      composer.focus();

      if (composer.tagName.toLowerCase() === "textarea") {
        const descriptor = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value"
        );
        if (descriptor && descriptor.set) {
          descriptor.set.call(composer, formattedText);
        } else {
          composer.value = formattedText;
        }
        composer.dispatchEvent(new Event("input", { bubbles: true }));
        composer.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, sourceApp: siteInfo.sourceApp, sourceLabel: siteInfo.label };
      }

      // Rich-text contenteditable editor (ProseMirror / Quill / custom div)
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(composer);
        selection.removeAllRanges();
        selection.addRange(range);
      }

      const inserted =
        typeof document.execCommand === "function" &&
        document.execCommand("insertText", false, formattedText);

      if (!inserted) {
        composer.textContent = formattedText;
        composer.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            cancelable: true,
            inputType: "insertText",
            data: formattedText,
          })
        );
      }

      // Strictly do NOT press Enter or click Send.
      return { ok: true, sourceApp: siteInfo.sourceApp, sourceLabel: siteInfo.label };
    } catch (err) {
      return {
        ok: false,
        fallbackClipboard: true,
        error: err instanceof Error ? err.message : "Failed to insert brief into message box.",
      };
    }
  }

  window.__RELAY_ENGINE__ = {
    captureConversation,
    insertBriefIntoComposer,
  };
})();
