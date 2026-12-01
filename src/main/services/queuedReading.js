const { createHash } = require("node:crypto");
const snapshotRevision = text => createHash("sha256").update(text).digest("hex");
const { sanitizeArticleHtml } = require("./htmlSanitizer");
const clip = (value, count) => typeof value === "string" ? value.trim().slice(0, count) : "";

function createQueuedReading({ database, cache, extract }) {
  const pending = new Map();
  async function read(url, offline) {
    const item = database.findShelfArticle(url);
    if (!item) return { reason: "unlisted" };
    const resume = database.getReadingPosition(item.articleUrl)
      || (item.anchor ? { anchor: item.anchor, progressPercent: item.progressPercent } : null);
    const stored = database.getQueuedCopy(item.articleUrl);
    if (stored) {
      try { database.touchRecent({ ...item, ...resume }); }
      catch { /* A full disk must not prevent an offline read. */ }
      return { ...stored, resume, offlineCopy: true, copyRevision: snapshotRevision(stored.readerArticle.textContent) };
    }

    // The downloaded snapshot owns this queue entry and its reading place. A
    // URL-only library match is a fallback for entries without a saved body.
    if (item.archivedId) return { archivedId: item.archivedId };
    try {
      const cached = await cache?.getArticle(item.articleUrl);
      if (!cached && offline) return { reason: "needs-network" };
      const reader = cached?.readerArticle || await extract(item.articleUrl);
      const textContent = typeof reader?.textContent === "string" ? reader.textContent.trim() : "";
      const content = reader?.content && sanitizeArticleHtml(reader.content, item.articleUrl, { allowImages: false });
      if (!textContent || !content?.trim()) return { reason: "unavailable" };
      const articleTitle = clip(reader.title, 500) || item.articleTitle;
      const data = {
        site: { id: item.siteId || "", title: item.siteTitle || item.siteDomain || "稍后读",
          domain: item.siteDomain || "", url: item.articleUrl },
        article: { url: item.articleUrl, title: articleTitle, source: "queued" },
        readerArticle: { url: item.articleUrl, title: articleTitle, content, textContent, byline: clip(reader.byline, 300),
          publishedAt: clip(reader.publishedAt, 80) || null }
      };
      if (!database.findShelfArticle(item.articleUrl)) return { reason: "unlisted" };
      let copy = { saved: false };
      try { copy = database.saveQueuedCopy(item.articleUrl, data); }
      catch { /* A read can still succeed when the disk is not writable. */ }
      try { database.touchRecent({ ...item, articleTitle, ...resume }); }
      catch { /* Do not hide the fetched article on a recent-list write failure. */ }
      return { ...data, resume, offlineCopy: copy.saved, copyRevision: copy.saved ? snapshotRevision(textContent) : null };
    } catch {
      return { reason: "unavailable" };
    }
  }

  return {
    open(url, { offline = false } = {}) {
      // Do not join a network request when a caller explicitly requests offline-only.
      const key = JSON.stringify([url, offline]);
      if (!pending.has(key)) pending.set(key, read(url, offline).finally(() => pending.delete(key)));
      return pending.get(key);
    }
  };
}

module.exports = { createQueuedReading };
