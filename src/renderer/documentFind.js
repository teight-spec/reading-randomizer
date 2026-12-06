(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root.document) root.DocumentFind = api;
})(globalThis, () => {
  const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|CAPTION|DD|DIV|DL|DT|FIGCAPTION|FIGURE|H[1-6]|HEADER|HR|LI|MAIN|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL)$/;
  const SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|BUTTON)$/;
  const MAX_CHARS = 750_000, MAX_NODES = 50_000, MAX_MATCHES = 20_000;
  const HIGHLIGHT = "suiyue-find-current";
  const UPPER = /[A-Z]/;
  const NON_SPACE = /\S+/gu;
  const fold = value => (UPPER.test(value) ? value.replace(/[A-Z]/g, char => char.toLowerCase()) : value);
  const normalize = value => fold(String(value ?? "").slice(0, 500).replace(/\s+/gu, " ").trim());
  const scopes = new WeakMap();

  // The projection collapses presentation whitespace; only real text runs have
  // range endpoints. A query can cross an <em>, link, or line wrap without
  // splitting text nodes, trusting webpage attributes, or creating an HTML tag.
  function buildIndex(root, { maxChars = MAX_CHARS, maxNodes = MAX_NODES, plainText = false } = {}) {
    const parts = [], runs = [], stack = [{ node: root }];
    let length = 0, nodes = 0, space = false, partial = false;
    while (stack.length) {
      const { node, siblings } = stack.pop();
      if (!node) { space = length > 0; continue; }
      if (++nodes > maxNodes) { partial = true; break; }
      if (siblings && node.nextSibling) stack.push({ node: node.nextSibling, siblings: true });
      if (node.nodeType === 1) {
        if (SKIP.test(node.tagName) || node.hidden || node.getAttribute("aria-hidden") === "true") continue;
        const block = !plainText && (BLOCK.test(node.tagName) || node.tagName === "BR");
        if (block) { space = length > 0; stack.push({ node: null }); }
        if (node.firstChild) stack.push({ node: node.firstChild, siblings: true });
        continue;
      }
      if (node.nodeType !== 3) continue;
      const data = node.data;
      const originalLength = data.length, inspected = originalLength > maxChars + 2 ? data.slice(0, maxChars + 2) : data;
      NON_SPACE.lastIndex = 0;
      let prevEnd = 0, match;
      while ((match = NON_SPACE.exec(inspected))) {
        if (match.index > prevEnd) space = length > 0;
        const word = match[0];
        let budget = maxChars - length - (space ? 1 : 0);
        if (budget < word.length) {
          partial = true;
          if (budget > 0 && /[\uD800-\uDBFF]/.test(word[budget - 1])) budget--;
        }
        if (budget <= 0) { partial = true; break; }
        if (space) { parts.push(" "); length++; space = false; }
        const sliceLen = Math.min(budget, word.length);
        const end = length + sliceLen;
        runs.push({ node, start: length, end, offset: match.index });
        parts.push(fold(sliceLen === word.length ? word : word.slice(0, sliceLen)));
        length = end;
        prevEnd = match.index + word.length;
        if (partial) break;
      }
      if (!partial && prevEnd < inspected.length) space = length > 0;
      if (partial || originalLength !== inspected.length) { partial = true; break; }
    }
    return { text: parts.join(""), runs, partial };
  }

  function matchIndex(index, term, limit = MAX_MATCHES) {
    const query = normalize(term), offsets = [];
    let extra = false;
    if (query) {
      for (let from = 0, offset; (offset = index.text.indexOf(query, from)) >= 0; from = offset + query.length) {
        if (offsets.length === limit) { extra = true; break; }
        offsets.push(offset);
      }
    }
    return { query, offsets, extra };
  }

  function firstIndex(length, predicate) {
    let lo = 0, hi = length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (predicate(mid)) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  function asRange(index, start, size) {
    const endChar = start + size - 1;
    const locate = offset => index.runs[firstIndex(index.runs.length, i => index.runs[i].end > offset)];
    const first = locate(start), last = locate(endChar);
    if (!first || !last || start < first.start || endChar < last.start) return null;
    const range = first.node.ownerDocument.createRange();
    range.setStart(first.node, first.offset + start - first.start);
    range.setEnd(last.node, last.offset + endChar - last.start + 1);
    return range;
  }

  function bindShortcuts(doc, controls) {
    doc.addEventListener("keydown", event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const active = controls.findLast(control => control.available());
      if (!active) return;
      const key = String(event.key || "").toLowerCase();
      const command = (event.metaKey || event.ctrlKey) && !event.altKey;
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      const consume = () => { event.preventDefault(); event.stopPropagation(); };
      if (command && key === "f" && !event.shiftKey && !event.repeat) {
        consume();
        active.open();
      } else if (active.isOpen() && plain && key === "escape") {
        consume();
        active.close();
      } else if (active.isOpen() && ((command && key === "g") || (plain && key === "enter" && event.target === active.input))) {
        consume();
        active.step(event.shiftKey ? -1 : 1);
      }
    }, true);
  }

  function configure({ slot, toggle, scroll, active = () => true, capture, restore, onStart, onStop, plainText = false }) {
    const doc = slot.ownerDocument, win = doc.defaultView;
    const template = doc.getElementById("documentFindTemplate");
    const fields = template.content.cloneNode(true);
    const names = {};
    for (const node of fields.querySelectorAll("[data-find]")) {
      names[node.dataset.find] = node;
      node.id = slot.dataset.findPrefix + node.dataset.find;
    }
    slot.replaceChildren(fields);
    toggle.setAttribute("aria-controls", slot.id);

    let body, lookup, index, observer, composing = false, timer, focusBefore, at = -1, result, painted;
    const geometry = () => [scroll.clientWidth, scroll.clientHeight, scroll.scrollHeight].join(":");
    const move = top => scroll.scrollTo ? scroll.scrollTo({ top, behavior: "instant" }) : (scroll.scrollTop = top);
    const getRange = offset => asRange(index, offset, result.query.length);
    const rectOf = range => Array.from(range?.getClientRects?.() || []).find(rect => rect.height > 0);
    const isOpen = () => !slot.hidden;

    function clearHighlight() {
      const registry = win.CSS?.highlights;
      if (painted && registry?.get(HIGHLIGHT) === painted) registry.delete(HIGHLIGHT);
      painted = null;
    }

    function available() {
      const modal = doc.querySelector("dialog[open]");
      return Boolean(body?.isConnected && !slot.closest(".hidden") && !body.closest("[hidden],.hidden") &&
        active() && (!modal || modal.contains(slot)));
    }

    function snapshot() {
      return { logical: capture?.(), layout: geometry(), top: scroll.scrollTop };
    }

    function goBack(anchor) {
      if (!anchor || !body?.isConnected) return;
      if (anchor.top <= 1 || anchor.layout === geometry() || !restore) move(anchor.top);
      else restore(anchor.logical);
    }

    function open(query, { fromStart = false, focus = true } = {}) {
      if (!available()) return false;
      if (!isOpen()) {
        focusBefore = doc.activeElement;
        lookup = snapshot();
        onStart?.(lookup.logical);
        slot.hidden = false;
        toggle.setAttribute("aria-expanded", "true");
        // Opening the inspector changes available height but not the starting text.
        move(lookup.top);
        // Pre-warm the index on the next idle/animation tick while the user types.
        if (!index && body) {
          const targetBody = body;
          setTimeout(() => {
            if (isOpen() && body === targetBody && !index) {
              index = buildIndex(body, { plainText });
            }
          }, 0);
        }
      }
      if (query !== undefined) {
        names.Find.value = query;
        refresh({ fromStart });
      }
      if (focus) { names.Find.focus({ preventScroll: true }); names.Find.select(); }
      return true;
    }

    function close({ keep = false, focus = true } = {}) {
      if (!isOpen()) return false;
      clearTimeout(timer);
      timer = null;
      const accepted = Boolean(keep && !composing && at >= 0 && normalize(names.Find.value) === result?.query);
      composing = false;
      const newPlace = accepted ? snapshot() : null;
      slot.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      goBack(newPlace || lookup);
      lookup = result = index = null;
      at = -1; clearHighlight();
      names.Find.value = "";
      showStatus();
      onStop?.(accepted);
      if (focus) {
        const original = focusBefore && focusBefore !== doc.body && focusBefore.isConnected && !focusBefore.closest(".hidden,[hidden]")
          && !slot.contains(focusBefore) ? focusBefore : toggle;
        if (original === toggle && !toggle.getClientRects().length) scroll.focus({ preventScroll: true });
        else original.focus({ preventScroll: true });
      }
      focusBefore = null;
      return true;
    }

    function setBody(next) {
      close({ focus: false });
      observer?.disconnect();
      body = next;
      index = null;
      toggle.hidden = !body;
      if (body && win.MutationObserver) {
        observer = new win.MutationObserver(() => {
          index = null;
          if (isOpen() && result?.query) refresh();
        });
        observer.observe(body, { childList: true, subtree: true, characterData: true });
      }
    }

    function showStatus() {
      const total = result?.offsets.length || 0;
      const found = at >= 0;
      const truncated = result?.extra ? "仅列出前 " + total + " 处" : index?.partial ? "仅查找正文前段" : "";
      const count = found ? (at + 1) + " / " + total + (result.extra ? "+" : "") : result?.query ? "无匹配" : "";
      names.Hits.textContent = count;
      names.Note.textContent = result?.query ? truncated : "";
      names.Live.textContent = found
        ? "第 " + (at + 1) + " 处，共 " + total + " 处" + (truncated ? "，" + truncated : "")
        : [count, result?.query ? truncated : ""].filter(Boolean).join("，");
      names.Prev.disabled = names.Next.disabled = total < 2;
      names.Keep.hidden = !found;
      names.Done.textContent = found ? "回原处" : "关闭";
      names.Done.setAttribute("aria-label", found ? "关闭查找并回原处" : "关闭查找");
    }

    function paint() {
      clearHighlight();
      if (at >= 0) {
        const range = getRange(result.offsets[at]), match = rectOf(range);
        if (range && win.Highlight && win.CSS?.highlights) {
          painted = new win.Highlight(range);
          win.CSS.highlights.set(HIGHLIGHT, painted);
        }
        if (match) {
          const viewport = scroll.getBoundingClientRect();
          const desired = viewport.top + scroll.clientHeight * 0.32;
          if (match.top < viewport.top + 14 || match.bottom > viewport.bottom - 14) move(scroll.scrollTop + match.top - desired);
        }
      } else if (lookup) {
        // The open bar consumes height. Retain the raw top while still looking;
        // closing restores exact original geometry or its logical equivalent.
        move(lookup.top);
      }
      showStatus();
      return { index: at + 1, count: result?.offsets.length || 0 };
    }

    function refresh({ fromStart = false } = {}) {
      if (!isOpen() || !available() || composing) return null;
      index ||= buildIndex(body, { plainText });
      result = matchIndex(index, names.Find.value);
      if (!result.offsets.length) at = -1;
      else if (fromStart) at = 0;
      else {
        const edge = scroll.getBoundingClientRect().top + 4;
        const first = firstIndex(result.offsets.length, i => (rectOf(getRange(result.offsets[i]))?.bottom ?? edge) >= edge);
        at = first === result.offsets.length ? 0 : first;
      }
      return paint();
    }

    function step(delta) {
      if (timer || !index || result?.query !== normalize(names.Find.value)) {
        clearTimeout(timer); timer = null;
        return refresh();
      }
      if (result?.offsets.length) {
        at = (at + delta + result.offsets.length) % result.offsets.length;
        return paint();
      }
      return null;
    }

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; refresh(); }, 35);
    }

    toggle.addEventListener("click", () => isOpen() ? close() : open());
    names.Find.addEventListener("input", event => { if (!composing && !event.isComposing) schedule(); });
    names.Find.addEventListener("compositionstart", () => { composing = true; clearTimeout(timer); timer = null; });
    names.Find.addEventListener("compositionend", () => { composing = false; schedule(); });
    names.Prev.addEventListener("click", () => step(-1));
    names.Next.addEventListener("click", () => step(1));
    names.Done.addEventListener("click", () => close());
    names.Keep.addEventListener("click", () => close({ keep: true }));
    showStatus();
    const control = { available, input: names.Find, isOpen, open, close, setBody, step };
    if (!scopes.has(doc)) {
      scopes.set(doc, []);
      bindShortcuts(doc, scopes.get(doc));
    }
    scopes.get(doc).push(control);
    return control;
  }

  return { asRange, buildIndex, configure, matchIndex, normalize };
});
