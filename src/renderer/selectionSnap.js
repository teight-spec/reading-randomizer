(function initSelectionSnap(globalScope) {
  const BLOCK_TAGS = new Set([
    "P", "LI", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6",
    "FIGCAPTION", "TD", "TH", "DD", "DT", "PRE", "ARTICLE", "SECTION"
  ]);

  const LATIN_WORD_RE = /[\p{Script=Latin}\p{Nd}]/u;
  const WORD_CONNECTOR_RE = /['’\-\u2010]/;
  const CLOSING_PUNCT_RE = /[”’」』）】》"'\]\)]/;

  const COMMON_ABBREVIATIONS = new Set([
    "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc",
    "eg", "ie", "no", "fig", "vol", "jan", "feb", "mar", "apr",
    "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"
  ]);

  function isLatinWordChar(ch) {
    return Boolean(ch && LATIN_WORD_RE.test(ch));
  }

  function isWordConnector(ch) {
    return Boolean(ch && WORD_CONNECTOR_RE.test(ch));
  }

  function findEnglishWordBounds(text, rawStart, rawEnd) {
    const str = String(text || "");
    const len = str.length;
    let start = Math.max(0, Math.min(len, Number(rawStart) || 0));
    let end = Math.max(start, Math.min(len, Number(rawEnd) || 0));
    if (start >= end) return { start, end, changed: false };

    let trimmedStart = start;
    let trimmedEnd = end;
    while (trimmedStart < trimmedEnd && /\s/.test(str[trimmedStart])) trimmedStart += 1;
    while (trimmedEnd > trimmedStart && /\s/.test(str[trimmedEnd - 1])) trimmedEnd -= 1;
    if (trimmedStart >= trimmedEnd) return { start, end, changed: false };

    let nextStart = trimmedStart;
    let nextEnd = trimmedEnd;

    if (isLatinWordChar(str[nextStart])) {
      while (nextStart > 0) {
        const prev = str[nextStart - 1];
        if (isLatinWordChar(prev)) {
          nextStart -= 1;
        } else if (isWordConnector(prev) && nextStart >= 2 && isLatinWordChar(str[nextStart - 2])) {
          nextStart -= 2;
        } else {
          break;
        }
      }
    }

    if (isLatinWordChar(str[nextEnd - 1])) {
      while (nextEnd < len) {
        const next = str[nextEnd];
        if (isLatinWordChar(next)) {
          nextEnd += 1;
        } else if (isWordConnector(next) && nextEnd + 1 < len && isLatinWordChar(str[nextEnd + 1])) {
          nextEnd += 2;
        } else {
          break;
        }
      }
    }

    return {
      start: nextStart,
      end: nextEnd,
      changed: nextStart !== start || nextEnd !== end
    };
  }

  function isAbbreviationDot(text, dotIndex) {
    let cursor = dotIndex - 1;
    while (cursor >= 0 && /[A-Za-z.]/.test(text[cursor])) cursor -= 1;
    const token = text.slice(cursor + 1, dotIndex);
    if (!token) return false;
    const lower = token.toLowerCase();
    // Single-letter initial or dotted acronym like "U.S." / "A.I." / "e.g." / "A."
    if (/^[a-z]$/i.test(token)) return true;
    if (/^(?:[a-z]\.)+[a-z]?$/i.test(`${token}.`)) return true;
    const stripped = lower.replace(/\./g, "");
    return COMMON_ABBREVIATIONS.has(lower) || COMMON_ABBREVIATIONS.has(stripped);
  }

  function isSentenceTerminator(text, index) {
    const ch = text[index];
    if (!ch) return false;
    if (ch === "。" || ch === "！" || ch === "？") return true;
    if (ch !== "." && ch !== "!" && ch !== "?") return false;

    const prev = index > 0 ? text[index - 1] : "";
    const next = index + 1 < text.length ? text[index + 1] : "";

    if (ch === ".") {
      // Ellipsis "..." -> only treat the final dot as a possible terminator
      if (next === ".") return false;
      // Decimal numbers or version numbers like 3.14
      if (/\d/.test(prev) && /\d/.test(next)) return false;
      // Domains / abbreviations without trailing whitespace/end/closing quote
      if (next && !/\s/.test(next) && !CLOSING_PUNCT_RE.test(next)) return false;
      if (isAbbreviationDot(text, index)) return false;
    }

    if (next && !/\s/.test(next) && !CLOSING_PUNCT_RE.test(next) && next !== "!" && next !== "?") {
      return false;
    }
    return true;
  }

  function advancePastClosingPunct(text, index) {
    let cursor = index;
    while (cursor < text.length && (text[cursor] === "!" || text[cursor] === "?")) cursor += 1;
    while (cursor < text.length && CLOSING_PUNCT_RE.test(text[cursor])) cursor += 1;
    return cursor;
  }

  function findSentenceBounds(text, rawStart, rawEnd) {
    const str = String(text || "");
    const len = str.length;
    let start = Math.max(0, Math.min(len, Number(rawStart) || 0));
    let end = Math.max(start, Math.min(len, Number(rawEnd) || 0));

    while (start < end && /\s/.test(str[start])) start += 1;
    while (end > start && /\s/.test(str[end - 1])) end -= 1;

    // Scan backward for the previous sentence end
    let sentStart = 0;
    for (let i = start - 1; i >= 0; i -= 1) {
      if (str[i] === "\n") {
        sentStart = i + 1;
        break;
      }
      if (isSentenceTerminator(str, i)) {
        const afterClose = advancePastClosingPunct(str, i + 1);
        if (afterClose <= start) {
          sentStart = afterClose;
          break;
        }
      }
    }
    while (sentStart < len && /\s/.test(str[sentStart])) sentStart += 1;

    // Scan forward for the end of the current sentence
    let sentEnd = len;
    const scanFrom = Math.max(sentStart, end > sentStart ? end - 1 : sentStart);
    for (let i = scanFrom; i < len; i += 1) {
      if (str[i] === "\n") {
        sentEnd = i;
        break;
      }
      if (isSentenceTerminator(str, i)) {
        sentEnd = advancePastClosingPunct(str, i + 1);
        break;
      }
    }
    while (sentEnd > sentStart && /\s/.test(str[sentEnd - 1])) sentEnd -= 1;

    return {
      start: sentStart,
      end: sentEnd,
      changed: sentStart !== rawStart || sentEnd !== rawEnd
    };
  }

  function findEnclosingBlock(node, root) {
    let current = node?.nodeType === 3 ? node.parentElement : node;
    while (current && current !== root) {
      if (BLOCK_TAGS.has(current.tagName)) return current;
      current = current.parentElement;
    }
    return root;
  }

  function collectTextSegments(container) {
    const doc = container?.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc || !container) return { text: "", segments: [] };
    const walker = doc.createTreeWalker(container, 4 /* NodeFilter.SHOW_TEXT */);
    const segments = [];
    const chunks = [];
    let cursor = 0;
    let node = walker.nextNode();
    while (node) {
      const value = node.nodeValue || "";
      if (value.length > 0) {
        segments.push({ node, start: cursor, end: cursor + value.length });
        chunks.push(value);
        cursor += value.length;
      }
      node = walker.nextNode();
    }
    return { text: chunks.join(""), segments };
  }

  function resolveDomOffset(segments, container, offset) {
    if (!segments.length) return 0;
    if (container?.nodeType === 3) {
      const seg = segments.find((item) => item.node === container);
      if (seg) return seg.start + Math.max(0, Math.min(offset, seg.end - seg.start));
    }
    if (container?.nodeType === 1) {
      const child = container.childNodes?.[offset];
      if (child) {
        const hit = segments.find((item) => child === item.node || child.contains?.(item.node));
        if (hit) return hit.start;
      }
      const prevChild = offset > 0 ? container.childNodes?.[offset - 1] : null;
      if (prevChild) {
        for (let i = segments.length - 1; i >= 0; i -= 1) {
          if (prevChild === segments[i].node || prevChild.contains?.(segments[i].node)) {
            return segments[i].end;
          }
        }
      }
    }
    return offset <= 0 ? 0 : segments[segments.length - 1].end;
  }

  function offsetToDomPoint(segments, absOffset, { isEnd = false } = {}) {
    if (!segments.length) return null;
    const total = segments[segments.length - 1].end;
    const clamped = Math.max(0, Math.min(total, absOffset));
    for (const seg of segments) {
      if (isEnd) {
        if (clamped >= seg.start && clamped <= seg.end) {
          return { node: seg.node, offset: clamped - seg.start };
        }
      } else if (clamped >= seg.start && clamped < seg.end) {
        return { node: seg.node, offset: clamped - seg.start };
      }
    }
    const last = segments[segments.length - 1];
    return { node: last.node, offset: last.end - last.start };
  }

  function isRangeInsideRoot(range, root) {
    if (!range || !root) return false;
    return root.contains(range.startContainer) && root.contains(range.endContainer);
  }

  function createExpandedRange(range, root, mode = "word") {
    if (!range || !root || !isRangeInsideRoot(range, root)) return null;
    if (mode === "word" && range.collapsed) return null;

    const doc = root.ownerDocument;
    const startBlock = findEnclosingBlock(range.startContainer, root);
    const endBlock = findEnclosingBlock(range.endContainer, root);
    if (!startBlock || !endBlock) return null;

    const startData = collectTextSegments(startBlock);
    if (!startData.segments.length) return null;

    if (mode === "paragraph") {
      const endData = startBlock === endBlock ? startData : collectTextSegments(endBlock);
      if (!endData.segments.length) return null;
      const startPt = offsetToDomPoint(startData.segments, 0, { isEnd: false });
      const endPt = offsetToDomPoint(endData.segments, endData.text.length, { isEnd: true });
      if (!startPt || !endPt) return null;
      const nextRange = doc.createRange();
      nextRange.setStart(startPt.node, startPt.offset);
      nextRange.setEnd(endPt.node, endPt.offset);
      return nextRange;
    }

    const computeBounds = mode === "sentence" ? findSentenceBounds : findEnglishWordBounds;

    if (startBlock === endBlock) {
      const rawStart = resolveDomOffset(startData.segments, range.startContainer, range.startOffset);
      const rawEnd = resolveDomOffset(startData.segments, range.endContainer, range.endOffset);
      const bounds = computeBounds(startData.text, rawStart, rawEnd);
      if (mode === "word" && !bounds.changed) return null;
      const startPt = offsetToDomPoint(startData.segments, bounds.start, { isEnd: false });
      const endPt = offsetToDomPoint(startData.segments, bounds.end, { isEnd: true });
      if (!startPt || !endPt) return null;
      const nextRange = doc.createRange();
      nextRange.setStart(startPt.node, startPt.offset);
      nextRange.setEnd(endPt.node, endPt.offset);
      return nextRange;
    }

    const endData = collectTextSegments(endBlock);
    if (!endData.segments.length) return null;
    const rawStart = resolveDomOffset(startData.segments, range.startContainer, range.startOffset);
    const rawEnd = resolveDomOffset(endData.segments, range.endContainer, range.endOffset);

    const startBounds = computeBounds(startData.text, rawStart, startData.text.length);
    const endBounds = computeBounds(endData.text, 0, rawEnd);
    if (mode === "word" && startBounds.start === rawStart && endBounds.end === rawEnd) return null;

    const startPt = offsetToDomPoint(startData.segments, startBounds.start, { isEnd: false });
    const endPt = offsetToDomPoint(endData.segments, endBounds.end, { isEnd: true });
    if (!startPt || !endPt) return null;
    const nextRange = doc.createRange();
    nextRange.setStart(startPt.node, startPt.offset);
    nextRange.setEnd(endPt.node, endPt.offset);
    return nextRange;
  }

  function applyExpandedSelection(selection, root, mode = "word", fallbackRange = null) {
    if (!selection || !root) return null;
    const liveRange = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const baseRange = (liveRange && isRangeInsideRoot(liveRange, root))
      ? liveRange
      : (fallbackRange && isRangeInsideRoot(fallbackRange, root) ? fallbackRange : null);
    if (!baseRange) return null;

    const expanded = createExpandedRange(baseRange, root, mode);
    if (!expanded) return null;

    selection.removeAllRanges();
    selection.addRange(expanded);
    return expanded;
  }

  const api = {
    findEnglishWordBounds,
    findSentenceBounds,
    findEnclosingBlock,
    createExpandedRange,
    applyExpandedSelection
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (globalScope) {
    globalScope.SelectionSnap = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
