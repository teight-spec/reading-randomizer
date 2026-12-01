(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.ReadingAnchor = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function isResumePromptRange(percent) {
    const value = Number(percent);
    return Number.isFinite(value) && value >= 5 && value <= 90;
  }

  function progressPercentFromScroll({ scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = {}) {
    const maxScroll = Math.max(0, Number(scrollHeight) - Number(clientHeight));
    if (maxScroll <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, Number(scrollTop) / maxScroll));
    return Math.round(ratio * 100);
  }

  function captureAnchor(layout = {}) {
    const paragraphs = Array.isArray(layout.paragraphs) ? layout.paragraphs : [];
    const scrollTop = Number(layout.scrollTop) || 0;
    const progressPercent = progressPercentFromScroll(layout);
    const percentage = {
      kind: "percentage",
      progressPercent
    };
    const visible = paragraphs.find((paragraph) => {
      const top = Number(paragraph?.top);
      const height = Number(paragraph?.height);
      return Number.isFinite(top) && Number.isFinite(height) && height > 0 && top + height > scrollTop + 1;
    });
    if (!visible || !Number(visible.textLength)) return percentage;
    const index = paragraphs.indexOf(visible);
    const offsetRatio = Math.max(0, Math.min(1, (scrollTop - Number(visible.top)) / Number(visible.height)));
    return {
      kind: "paragraph",
      paragraphIndex: index,
      charOffset: Math.round(offsetRatio * Number(visible.textLength)),
      paragraphCount: paragraphs.length,
      progressPercent
    };
  }

  function resolveRestoreTarget(layout = {}, anchor = null) {
    const paragraphs = Array.isArray(layout.paragraphs) ? layout.paragraphs : [];
    const scrollHeight = Number(layout.scrollHeight) || 0;
    const clientHeight = Number(layout.clientHeight) || 0;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const percent = Math.max(0, Math.min(100, Number(anchor?.progressPercent) || 0));
    const percentage = {
      mode: "percentage",
      scrollTop: Math.round(maxScroll * (percent / 100)),
      paragraphIndex: null
    };
    if (!anchor || anchor.kind !== "paragraph") return percentage;
    if (
      Number.isInteger(anchor.paragraphCount) &&
      anchor.paragraphCount !== paragraphs.length
    ) {
      return percentage;
    }
    const paragraph = paragraphs[anchor.paragraphIndex];
    if (!paragraph || !Number(paragraph.height) || !Number(paragraph.textLength)) return percentage;
    const ratio = Math.max(0, Math.min(1, Number(anchor.charOffset || 0) / Number(paragraph.textLength)));
    const scrollTop = Math.round(Number(paragraph.top) + Number(paragraph.height) * ratio);
    return {
      mode: "paragraph",
      scrollTop: Math.max(0, Math.min(maxScroll || scrollTop, scrollTop)),
      paragraphIndex: anchor.paragraphIndex
    };
  }

  function resolveRestoreTargetFromResume(layout = {}, resume = null) {
    return resolveRestoreTarget(layout, resume?.anchor || null);
  }

  function captureFromDom(scrollElement, articleElement) {
    if (!scrollElement || !articleElement) {
      return { kind: "percentage", progressPercent: 0 };
    }
    const paragraphs = [...articleElement.querySelectorAll("p")].map((element) => ({
      top: topWithin(scrollElement, element),
      height: element.getBoundingClientRect().height,
      textLength: (element.textContent || "").length
    }));
    return captureAnchor({
      paragraphs,
      scrollTop: scrollElement.scrollTop,
      scrollHeight: scrollElement.scrollHeight,
      clientHeight: scrollElement.clientHeight
    });
  }

  // Export a real text caret, not the proportional charOffset used for
  // ordinary visual scrolling. No point API or ambiguous hit: no bookmark.
  function captureVisiblePassage(scroll, prose) {
    if (!scroll || !prose || scroll.scrollTop <= 1) return null;
    const doc = prose.ownerDocument, view = scroll.getBoundingClientRect();
    if (typeof doc.caretPositionFromPoint !== "function") return null;
    for (const paragraph of prose.querySelectorAll("p")) {
      const box = paragraph.getBoundingClientRect();
      if (box.bottom <= view.top + 1 || box.height <= 0) continue;
      if (box.top >= view.bottom || !paragraph.textContent || paragraph.textContent.length > 8192) return null;
      const walker = doc.createTreeWalker(paragraph, 4 /* SHOW_TEXT */);
      for (let node; (node = walker.nextNode());) {
        if (!node.data.trim()) continue;
        const range = doc.createRange();
        range.selectNodeContents(node);
        const rect = Array.from(range.getClientRects()).find(r => r.width > 0 && r.height > 0 &&
          r.bottom > view.top + 1 && r.top < view.bottom - 1 && r.right > view.left && r.left < view.right);
        if (!rect) continue;
        const left = Math.max(rect.left, view.left), right = Math.min(rect.right, view.right);
        const rtl = doc.defaultView.getComputedStyle(node.parentElement).direction === "rtl";
        const inset = Math.min(.25, (right - left) / 2);
        const pos = doc.caretPositionFromPoint(rtl ? right - inset : left + inset,
          (Math.max(rect.top, view.top) + Math.min(rect.bottom, view.bottom)) / 2);
        if (pos?.offsetNode !== node || !Number.isSafeInteger(pos.offset) ||
            pos.offset < 0 || pos.offset >= node.length) return null;
        range.setStart(paragraph, 0);
        range.setEnd(node, pos.offset);
        return { passage: paragraph.textContent, within: range.toString().length };
      }
      return null;
    }
    return null;
  }

  function isReaderShortcutEnabled(flags = {}) {
    return Boolean(
      flags.readerVisible &&
      !flags.libraryOpen &&
      !flags.shelfOpen &&
      !flags.onboardingOpen &&
      !flags.knowledgeOpen
    );
  }

  function shouldShowContinueTag(item = {}) {
    return !item.collected && isResumePromptRange(item.progressPercent);
  }

  function formatShelfTime(value, now = Date.now()) {
    const timestamp = Date.parse(value || "");
    if (!Number.isFinite(timestamp)) return "";
    const date = new Date(timestamp);
    const current = new Date(now);
    const startOfToday = new Date(current.getFullYear(), current.getMonth(), current.getDate()).getTime();
    const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);
    if (dayDiff === 0) {
      const hours = String(date.getHours()).padStart(2, "0");
      const minutes = String(date.getMinutes()).padStart(2, "0");
      return `今天 ${hours}:${minutes}`;
    }
    if (dayDiff === 1) return "昨天";
    return `${date.getMonth() + 1}月${String(date.getDate()).padStart(2, "0")}日`;
  }

  function topWithin(scrollElement, element) {
    const scrollRect = scrollElement.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return rect.top - scrollRect.top + scrollElement.scrollTop;
  }

  return {
    captureAnchor,
    captureFromDom,
    captureVisiblePassage,
    formatShelfTime,
    isReaderShortcutEnabled,
    isResumePromptRange,
    progressPercentFromScroll,
    resolveRestoreTarget,
    resolveRestoreTargetFromResume,
    shouldShowContinueTag
  };
});
