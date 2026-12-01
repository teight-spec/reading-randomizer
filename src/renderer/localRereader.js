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
      let lo = 0, hi = spans.length;
      while (lo < hi) { const m = (lo + hi) >>> 1; if (spans[m].end <= begin) lo = m + 1; else hi = m; }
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
      step(delta) {if (offsets.length) at=(at+delta+offsets.length)%offsets.length; return paint();}
    };
  }
  return {passes:passages, matches, fold, mount};
});
