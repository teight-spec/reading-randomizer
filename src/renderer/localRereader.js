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
  function matches(folded, query) {
    const key = fold(query.trim()), offsets = [];
    if (key) for (let at = 0, i; (i = folded.indexOf(key, at)) !== -1; at = i + key.length) offsets.push(i);
    return offsets;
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
    const walker = doc.createTreeWalker(paragraph, 4); // SHOW_TEXT, including a live find mark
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
    let baseline = scroll.scrollTop, pendingValue = null, queuedValue = initial, timer = null;
    let tail = Promise.resolve();
    const moved = () => Math.abs(scroll.scrollTop - baseline) > 1;
    const onScroll = () => {
      if (!timer && moved()) timer = setTimeout(flush, delay);
    };
    scroll.addEventListener("scroll", onScroll, { passive: true });

    function flush() {
      clearTimeout(timer);
      timer = null;
      if (moved()) {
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
      programmatic(action) {
        void flush();
        const result = action();
        baseline = scroll.scrollTop;
        return result;
      },
      dispose() {
        scroll.removeEventListener("scroll", onScroll);
        return flush().then(() => pendingValue === null ? null : flush());
      }
    };
  }

  function mount(container, text) {
    const doc = container.ownerDocument, spans = passages(text), folded = fold(text);
    const nodes = spans.map(({start,end}) => {
      const p = doc.createElement("p"); p.textContent = text.slice(start,end); return p;
    });
    const frag = doc.createDocumentFragment();
    for (const node of nodes) frag.append(node);
    container.replaceChildren(frag);
    let query = "", offsets = [], at = -1, marked = [];
    function paint() {
      for (const i of marked) nodes[i].textContent = text.slice(spans[i].start, spans[i].end);
      marked = [];
      if (at < 0) return {index:0,count:0};
      const begin = offsets[at], finish = begin + query.length;
      const lo = firstIndex(spans.length, (i) => spans[i].end > begin);
      let first;
      for (let i=lo; i<spans.length && spans[i].start<finish; i++) {
        const {start,end} = spans[i], a=Math.max(start,begin), b=Math.min(end,finish);
        const mark = doc.createElement("mark"); mark.textContent = text.slice(a,b);
        nodes[i].replaceChildren(text.slice(start,a), mark, text.slice(b,end));
        marked.push(i); first ||= mark;
      }
      first?.scrollIntoView?.({block:"center",behavior:"instant"});
      return {index:at+1,count:offsets.length};
    }
    return {
      find(value) {query = value.trim(); offsets = matches(folded,query); at = offsets.length ? 0 : -1; return paint();},
      step(delta) {if (offsets.length) at=(at+delta+offsets.length)%offsets.length; return paint();},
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
  return { passages, matches, fold, mount, trackPlace, codePointStart };
});
