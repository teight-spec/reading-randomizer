(function(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.LocalRereader = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function() {
  // SQLite lower() folds ASCII only. Keeping offsets stable also avoids losing
  // anchors when a non-ASCII character expands under Unicode case folding.
  const fold = text => text.replace(/[A-Z]/g, c => c.toLowerCase());
  function passages(text) {
    const spans = [];
    let start = 0;
    while (start < text.length) {
      const window = text.slice(start, start + 760);
      const paragraph = /\n[\t ]*\n|\n/.exec(window);
      let count = window.length;
      if (paragraph) count = paragraph.index + paragraph[0].length;
      else if (start + count < text.length) {
        const breaks = window.slice(320).matchAll(/[。！？；.!?](?:[”’」』"])?|\s/g);
        let last = null;
        for (const match of breaks) last = match;
        if (last) count = 320 + last.index + last[0].length;
        else if (/[\uD800-\uDBFF]/.test(window.at(-1))) count -= 1;
      }
      spans.push({ start, end: start + count });
      start += count;
    }
    return spans;
  }
  // Ordered geometry queries, rather than laying out the whole article on every scroll.
  function firstIndex(length, predicate) {
    let low = 0, high = length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (predicate(mid)) high = mid;
      else low = mid + 1;
    }
    return low;
  }

  function codePointStart(text, offset) {
    const at = Math.max(0, Math.min(text.length - 1, Math.trunc(offset)));
    return at > 0 && /[\uDC00-\uDFFF]/.test(text[at]) && /[\uD800-\uDBFF]/.test(text[at - 1]) ? at - 1 : at;
  }

  function characterRect(paragraph, relative) {
    const doc = paragraph.ownerDocument;
    const walker = doc.createTreeWalker(paragraph, 4); // SHOW_TEXT
    for (let leaf = walker.nextNode(); leaf; leaf = walker.nextNode()) {
      if (relative < leaf.length) {
        const range = doc.createRange();
        const start = codePointStart(leaf.data, relative);
        const width = leaf.data.codePointAt(start) > 0xffff ? 2 : 1;
        range.setStart(leaf, start);
        range.setEnd(leaf, start + width);
        const rect = range.getBoundingClientRect?.();
        if (rect?.height) return rect;
        break;
      }
      relative -= leaf.length;
    }
    return paragraph.getBoundingClientRect();
  }

  function trackPlace({ scroll, readOffset, save, delay = 780, initial = null, onError = () => {} }) {
    let baseline = scroll.scrollTop, pendingValue = null, queuedValue = initial, timer = null, paused = false;
    let tail = Promise.resolve();
    const moved = () => Math.abs(scroll.scrollTop - baseline) > 1;
    const onScroll = () => {
      if (!paused && !timer && moved()) timer = setTimeout(flush, delay);
    };
    scroll.addEventListener("scroll", onScroll, { passive: true });

    function flush() {
      clearTimeout(timer);
      timer = null;
      if (!paused && moved()) {
        const offset = readOffset();
        if (Number.isSafeInteger(offset) && offset >= 0) pendingValue = offset;
        baseline = scroll.scrollTop;
      }
      if (pendingValue === null || pendingValue === queuedValue) return tail;
      const value = pendingValue;
      queuedValue = value;
      tail = tail.then(() => save(value)).then((result) => {
        if (!result?.saved) throw new Error(result?.reason || "save-failed");
        if (pendingValue === value) pendingValue = null;
      }).catch((error) => {
        if (queuedValue === value) queuedValue = null;
        // Keep a failed checkpoint available for the next genuine read or an explicit flush.
        try { onError(error); } catch { /* reporting must not stop the write queue */ }
      });
      return tail;
    }

    return {
      flush,
      pause() {
        void flush();
        paused = true;
      },
      resume(keep = false) {
        baseline = scroll.scrollTop;
        paused = false;
        if (keep) {
          const offset = readOffset();
          if (Number.isSafeInteger(offset) && offset >= 0) pendingValue = offset;
          void flush();
        }
      },
      dispose() {
        scroll.removeEventListener("scroll", onScroll);
        return flush().then(() => pendingValue === null ? null : flush());
      }
    };
  }

  function mount(container, text) {
    const doc = container.ownerDocument, spans = passages(text);
    const nodes = spans.map(({start,end}) => {
      const p = doc.createElement("p"); p.textContent = text.slice(start,end); return p;
    });
    const frag = doc.createDocumentFragment();
    for (const node of nodes) frag.append(node);
    container.replaceChildren(frag);
    return {
      capture(scroll) {
        if (scroll.scrollTop <= 2 || !nodes.length) return 0;
        const edge = scroll.getBoundingClientRect().top + 12;
        const i = firstIndex(nodes.length, (n) => nodes[n].getBoundingClientRect().bottom > edge);
        if (i === nodes.length) return spans.at(-1).start;
        const span = spans[i];
        const relative = firstIndex(span.end - span.start,
          (j) => characterRect(nodes[i], j).bottom > edge);
        return codePointStart(text, span.start + Math.min(relative, span.end - span.start - 1));
      },
      restore(scroll, offset) {
        if (offset <= 0 || !nodes.length) { scroll.scrollTop = 0; return; }
        const position = codePointStart(text, offset);
        const i = firstIndex(spans.length, (n) => spans[n].end > position);
        const rect = characterRect(nodes[i], position - spans[i].start);
        scroll.scrollTop = scroll.scrollTop + rect.top - scroll.getBoundingClientRect().top - 12;
      }
    };
  }
  return { passages, fold, mount, trackPlace, codePointStart };
});
