const fs = require("node:fs/promises");
const path = require("node:path");
const { backupCorruptedFile, createSerialQueue, writeJsonAtomic } = require("./jsonFile");

const EMPTY_CACHE = {
  version: 1,
  updatedAt: null,
  candidatesBySite: {},
  articlesByUrl: {},
  healthBySite: {}
};
const MAX_ARTICLES = 500;
const CANDIDATE_TTL_MS = 6 * 60 * 60 * 1000;
const EMPTY_CANDIDATE_TTL_MS = 45 * 60 * 1000;
const ARTICLE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

class ArticleCache {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, "article-cache.json");
    this.writePromise = Promise.resolve();
    this.enqueueMutation = createSerialQueue();
    this.recoveryPromise = null;
    this.memoryCache = null;
  }

  async load() {
    await this.writePromise.catch(() => {});
    if (this.memoryCache) return this.memoryCache;
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      validateCacheShape(parsed);
      this.memoryCache = normalizeCache(parsed);
      return this.memoryCache;
    } catch (error) {
      if (error.code === "ENOENT") {
        this.memoryCache = structuredClone(EMPTY_CACHE);
        return this.memoryCache;
      }
      if (error instanceof SyntaxError || error.code === "CACHE_SCHEMA_INVALID") {
        return this.recoverCorruptedCache(error);
      }
      throw error;
    }
  }

  async loadForRead() {
    if (this.memoryCache) return this.memoryCache;
    return this.load();
  }

  async save(cache) {
    const normalized = normalizeCache(cache);
    normalized.updatedAt = new Date().toISOString();
    prune(normalized);
    this.memoryCache = normalized;
    this.writePromise = this.writePromise.catch(() => {}).then(async () => {
      const meta = await writeJsonAtomic(this.filePath, normalized);
      logCache("cache_write_complete", meta);
    });
    return this.writePromise;
  }

  async getReadyForSite(siteId, readUrls = new Set()) {
    const cache = await this.loadForRead();
    const urls = cache.candidatesBySite[siteId]?.items?.map((item) => item.url) || [];
    const seen = new Set();
    const ready = [];
    for (const url of urls) {
      const item = cache.articlesByUrl[url];
      if (isReady(item) && !readUrls.has(item.article.url) && !seen.has(item.article.url)) {
        seen.add(item.article.url);
        ready.push(item);
      }
    }
    if (!ready.length) {
      for (const item of Object.values(cache.articlesByUrl || {})) {
        if (
          item?.site?.id === siteId &&
          isReady(item) &&
          !readUrls.has(item.article.url) &&
          !seen.has(item.article.url)
        ) {
          seen.add(item.article.url);
          ready.push(item);
        }
      }
    }
    return randomItem(ready);
  }

  async getAnyReady(siteIds, readUrls = new Set()) {
    const shuffledSiteIds = shuffle(siteIds);
    for (const siteId of shuffledSiteIds) {
      const ready = await this.getReadyForSite(siteId, readUrls);
      if (ready) return ready;
    }
    return null;
  }

  async countReady(siteIds, readUrls = new Set()) {
    const cache = await this.loadForRead();
    const allowed = new Set(siteIds);
    const seen = new Set();
    for (const item of Object.values(cache.articlesByUrl || {})) {
      if (
        item?.site?.id &&
        allowed.has(item.site.id) &&
        isReady(item) &&
        !readUrls.has(item.article.url)
      ) {
        seen.add(item.article.url);
      }
    }
    return seen.size;
  }

  async isRecentlyFailed(url, ttlMs = 3 * 60 * 60 * 1000) {
    const cache = await this.loadForRead();
    const item = cache.articlesByUrl[url];
    if (!item || item.status !== "failed") return false;
    return Date.now() - Date.parse(item.fetchedAt || 0) < ttlMs;
  }

  async getFreshCandidates(siteId) {
    const cache = await this.loadForRead();
    const entry = cache.candidatesBySite[siteId];
    const ttl = entry?.items?.length ? CANDIDATE_TTL_MS : EMPTY_CANDIDATE_TTL_MS;
    if (!entry || Date.now() - Date.parse(entry.fetchedAt || 0) > ttl) {
      return [];
    }
    return entry.items || [];
  }

  async hasFreshCandidateEntry(siteId) {
    const cache = await this.loadForRead();
    const entry = cache.candidatesBySite[siteId];
    const ttl = entry?.items?.length ? CANDIDATE_TTL_MS : EMPTY_CANDIDATE_TTL_MS;
    return Boolean(entry && Date.now() - Date.parse(entry.fetchedAt || 0) <= ttl);
  }

  async putCandidates(site, articles) {
    return this.mutate(async (cache) => {
      cache.candidatesBySite[site.id] = {
        siteId: site.id,
        fetchedAt: new Date().toISOString(),
        items: articles.slice(0, 50)
      };
      updateHealth(cache, site, {
        type: articles.length ? "candidates-ready" : "candidate-empty",
        candidateCount: articles.length
      });
    });
  }

  async putReady(site, article, readerArticle) {
    return this.mutate(async (cache) => {
      cache.articlesByUrl[article.url] = {
        status: "ready",
        site,
        article,
        readerArticle,
        diagnostics: readerArticle.diagnostics || null,
        fetchedAt: new Date().toISOString()
      };
      updateHealth(cache, site, {
        type: "extract-success",
        parser: readerArticle.diagnostics?.parser || "unknown",
        textLength: readerArticle.textContent?.length || 0,
        density: readerArticle.diagnostics?.density || null
      });
      return cache.articlesByUrl[article.url];
    });
  }

  async putFailed(site, article, error) {
    return this.mutate(async (cache) => {
      cache.articlesByUrl[article.url] = {
        status: "failed",
        site: { id: site.id, title: site.title, url: site.url, domain: site.domain },
        article,
        error: error.message || String(error),
        diagnostics: error.diagnostics || null,
        fetchedAt: new Date().toISOString()
      };
      updateHealth(cache, site, {
        type: "extract-failure",
        error: error.message || String(error),
        diagnostics: error.diagnostics || null
      });
    });
  }

  async getArticle(url) {
    const cache = await this.loadForRead();
    const item = cache.articlesByUrl[url];
    return isReady(item) ? item : null;
  }

  async getHealth() {
    const cache = await this.load();
    return cache.healthBySite || {};
  }

  async mutate(mutator) {
    return this.enqueueMutation(async () => {
      const cache = structuredClone(await this.load());
      const result = await mutator(cache);
      await this.save(cache);
      return result;
    });
  }

  async recoverCorruptedCache(error) {
    if (this.recoveryPromise) {
      return this.recoveryPromise;
    }
    this.recoveryPromise = this._recoverCorruptedCache(error).finally(() => {
      this.recoveryPromise = null;
    });
    return this.recoveryPromise;
  }

  async _recoverCorruptedCache(error) {
    const backupPath = await this.backupCorruptedCache(error);
    const empty = structuredClone(EMPTY_CACHE);
    try {
      await this.save(empty);
    } catch (writeError) {
      logCache("cache_rebuild_failed", {
        path: this.filePath,
        backupPath,
        error: error.message,
        writeError: writeError.message
      });
      return empty;
    }
    logCache("cache_corruption_recovered", {
      path: this.filePath,
      backupPath,
      error: error.message
    });
    return empty;
  }

  async backupCorruptedCache(error) {
    const backupPath = await backupCorruptedFile(this.filePath, {
      onError: (backupError, attemptedPath) => {
        logCache("cache_corruption_backup_failed", {
          path: this.filePath,
          backupPath: attemptedPath,
          error: error.message,
          backupError: backupError.message
        });
      }
    });
    if (backupPath) {
      logCache("cache_corruption_detected", {
        path: this.filePath,
        backupPath,
        error: error.message
      });
    }
    return backupPath;
  }
}

function normalizeCache(cache = {}) {
  return {
    ...structuredClone(EMPTY_CACHE),
    ...cache,
    candidatesBySite: isPlainObject(cache.candidatesBySite) ? cache.candidatesBySite : {},
    articlesByUrl: isPlainObject(cache.articlesByUrl) ? cache.articlesByUrl : {},
    healthBySite: isPlainObject(cache.healthBySite) ? cache.healthBySite : {}
  };
}

function validateCacheShape(cache) {
  if (!isPlainObject(cache)) throw schemaError("cache root must be an object");
  if (cache.candidatesBySite !== undefined && !isPlainObject(cache.candidatesBySite)) {
    throw schemaError("candidatesBySite must be an object");
  }
  if (cache.articlesByUrl !== undefined && !isPlainObject(cache.articlesByUrl)) {
    throw schemaError("articlesByUrl must be an object");
  }
  if (cache.healthBySite !== undefined && !isPlainObject(cache.healthBySite)) {
    throw schemaError("healthBySite must be an object");
  }
}

function schemaError(message) {
  const error = new Error(message);
  error.code = "CACHE_SCHEMA_INVALID";
  return error;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isReady(item) {
  return (
    item?.status === "ready" &&
    item.readerArticle?.content &&
    Date.now() - Date.parse(item.fetchedAt || 0) < ARTICLE_TTL_MS
  );
}

function prune(cache) {
  const entries = Object.entries(cache.articlesByUrl)
    .sort((a, b) => Date.parse(b[1].fetchedAt || 0) - Date.parse(a[1].fetchedAt || 0));
  cache.articlesByUrl = Object.fromEntries(entries.slice(0, MAX_ARTICLES));
}

function updateHealth(cache, site, event) {
  cache.healthBySite = cache.healthBySite || {};
  const current = cache.healthBySite[site.id] || {
    siteId: site.id,
    siteTitle: site.title,
    domain: site.domain,
    checks: 0,
    candidateChecks: 0,
    candidateEmpty: 0,
    extractionAttempts: 0,
    extractionSuccesses: 0,
    extractionFailures: 0,
    parsers: {},
    lastError: null,
    lastDiagnostics: null,
    lastCheckedAt: null
  };

  current.siteTitle = site.title;
  current.domain = site.domain;
  current.checks += 1;
  current.lastCheckedAt = new Date().toISOString();

  if (event.type === "candidates-ready" || event.type === "candidate-empty") {
    current.candidateChecks += 1;
    current.lastCandidateCount = event.candidateCount || 0;
    if (!event.candidateCount) current.candidateEmpty += 1;
  }

  if (event.type === "extract-success") {
    current.extractionAttempts += 1;
    current.extractionSuccesses += 1;
    current.lastTextLength = event.textLength;
    current.lastDensity = event.density;
    current.parsers[event.parser] = (current.parsers[event.parser] || 0) + 1;
    current.lastError = null;
    current.lastDiagnostics = null;
  }

  if (event.type === "extract-failure") {
    current.extractionAttempts += 1;
    current.extractionFailures += 1;
    current.lastError = event.error;
    current.lastDiagnostics = event.diagnostics;
  }

  current.extractionSuccessRate = current.extractionAttempts
    ? Number((current.extractionSuccesses / current.extractionAttempts).toFixed(2))
    : null;
  current.candidateSuccessRate = current.candidateChecks
    ? Number(((current.candidateChecks - current.candidateEmpty) / current.candidateChecks).toFixed(2))
    : null;

  cache.healthBySite[site.id] = current;
}

function randomItem(items) {
  if (!items.length) return null;
  return items[Math.floor(Math.random() * items.length)];
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function logCache(event, payload) {
  console.info("[article-cache]", JSON.stringify({
    event,
    timestamp: Date.now(),
    payload
  }));
}

module.exports = {
  ArticleCache
};
