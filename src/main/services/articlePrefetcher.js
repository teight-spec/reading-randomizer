const { ArticlePipeline } = require("./articlePipeline");
const { urlsWithinOpenedCooldown } = require("./historyStore");

const RANDOM_SITE_DISCOVERY_TIMEOUT_MS = 8000;
const DIRECT_SITE_DISCOVERY_TIMEOUT_MS = 22000;
const BACKGROUND_SITE_LIMIT = 24;
const BACKGROUND_READY_PER_SITE = 2;
const BACKGROUND_CONCURRENCY = 4;
const BUFFER_LOW_WATER = 12;
const BUFFER_TARGET = 20;

class ArticlePrefetcher {
  constructor({ siteStore, historyStore, articleCache, extractReaderArticle, siteHealthStore }) {
    this.siteStore = siteStore;
    this.historyStore = historyStore;
    this.articleCache = articleCache;
    this.extractReaderArticle = extractReaderArticle;
    this.siteHealthStore = siteHealthStore;
    this.articlePipeline = new ArticlePipeline({ siteHealthStore });
    this.currentPromise = null;
    this.backgroundPromise = null;
    this.extraExcludeUrls = [];
  }

  start() {
    if (!isBackgroundWarmupDisabled()) {
      this.ensureWarmBuffer();
    }
    if (!this.currentPromise) {
      this.currentPromise = this.prepareNext().catch((error) => ({
        site: null,
        article: null,
        readerArticle: null,
        readerError: error.message,
        skippedSites: [{ reason: error.message }],
        sites: []
      }));
    }
    return this.currentPromise;
  }

  invalidate() {
    this.currentPromise = null;
  }

  async tryGetCachedReady({ excludeUrls = [] } = {}) {
    if (!this.siteStore?.listActiveSites || !this.articleCache?.getAnyReady) return null;
    const sites = await this.siteStore.listActiveSites();
    if (!sites.length) return null;
    this.historyStore?.setActiveSiteIds?.(sites.map((site) => site.id));
    const readUrls = await this.getReadUrlSet({ extraExcludeUrls: excludeUrls });
    const cached = await this.articleCache.getAnyReady(sites.map((site) => site.id), readUrls);
    if (!cached) return null;
    return {
      site: cached.site,
      article: cached.article,
      readerArticle: cached.readerArticle,
      readerError: null,
      skippedSites: [],
      sites,
      cacheHit: true
    };
  }

  async consume(options = {}) {
    const excludeUrls = Array.isArray(options.excludeUrls) ? [...options.excludeUrls] : [];
    const excludeSet = new Set(excludeUrls);

    let result = await this.tryGetCachedReady({ excludeUrls });
    if (!result && this.currentPromise) {
      const prefetched = await this.currentPromise;
      if (prefetched?.article?.url && prefetched?.readerArticle && !excludeSet.has(prefetched.article.url)) {
        result = prefetched;
      }
    }
    if (!result) {
      result = await this.prepareNext({ excludeUrls });
    }
    if (result?.article?.url && excludeSet.has(result.article.url)) {
      this.currentPromise = null;
      result = await this.prepareNext({ excludeUrls });
    }

    this.currentPromise = null;
    if (!isBackgroundWarmupDisabled()) {
      this.ensureWarmBuffer();
    }
    this.start();
    return result;
  }

  async prepareNext({ excludeUrls = [] } = {}) {
    const sites = await this.siteStore.listActiveSites();
    if (!sites.length) {
      return {
        site: null,
        article: null,
        readerArticle: null,
        readerError: "No reading sources yet. Import bookmark folders or add a website.",
        skippedSites: [],
        sites: []
      };
    }
    this.historyStore.setActiveSiteIds(sites.map((site) => site.id));
    const readUrls = await this.getReadUrlSet({ extraExcludeUrls: excludeUrls });
    const cached = await this.articleCache.getAnyReady(sites.map((site) => site.id), readUrls);
    if (cached) {
      return {
        site: cached.site,
        article: cached.article,
        readerArticle: cached.readerArticle,
        readerError: null,
        skippedSites: [],
        sites,
        cacheHit: true
      };
    }

    const candidateSites = await this.historyStore.chooseUnusedSites(sites, Math.min(sites.length, 8));
    const skippedSites = [];

    const winner = await raceCandidateSites(candidateSites, async (site, isAlreadyWon) => {
      const articles = await this.getCandidatesForSite(site, 8, RANDOM_SITE_DISCOVERY_TIMEOUT_MS);
      if (!articles.length) {
        skippedSites.push({
          siteTitle: site.title,
          reason: "No article-level URL found"
        });
        return null;
      }

      const unread = articles.filter((item) => !readUrls.has(item.url));
      for (const article of unread) {
        if (await this.articleCache.isRecentlyFailed?.(article.url)) continue;
        try {
          const readerArticle = await this.extractAndCache(site, article);
          return { site, article, readerArticle };
        } catch (error) {
          await this.articleCache.putFailed?.(site, article, error).catch?.(() => {});
          skippedSites.push({
            siteTitle: site.title,
            articleUrl: article.url,
            reason: error.message
          });
          if (isAlreadyWon()) return null;
        }
      }
      return null;
    });

    if (winner) {
      return {
        site: winner.site,
        article: winner.article,
        readerArticle: winner.readerArticle,
        readerError: null,
        skippedSites,
        sites
      };
    }

    return {
      site: null,
      article: null,
      readerArticle: null,
      readerError: "No valid article passed extraction filters",
      skippedSites,
      sites
    };
  }

  async prepareForSite(site) {
    const skippedSites = [];
    const sites = await this.siteStore.listActiveSites();
    this.historyStore.setActiveSiteIds(sites.map((item) => item.id));
    const readUrls = await this.getReadUrlSet();
    const cached = await this.articleCache.getReadyForSite(site.id, readUrls);
    if (cached) {
      this.refreshSiteInBackground(site);
      return {
        site: cached.site,
        article: cached.article,
        readerArticle: cached.readerArticle,
        readerError: null,
        skippedSites,
        sites,
        cacheHit: true
      };
    }

    const articles = await this.getCandidatesForSite(site, 10, DIRECT_SITE_DISCOVERY_TIMEOUT_MS);
    for (const article of articles.filter((item) => !readUrls.has(item.url))) {
      try {
        const readerArticle = await this.extractAndCache(site, article);
        return {
          site,
          article,
          readerArticle,
          readerError: null,
          skippedSites,
          sites
        };
      } catch (error) {
        await this.articleCache.putFailed(site, article, error);
        skippedSites.push({
          siteTitle: site.title,
          articleUrl: article.url,
          reason: error.message
        });
      }
    }

    return {
      site: null,
      article: null,
      readerArticle: null,
      readerError: "No valid article found for this site",
      skippedSites,
      sites
    };
  }

  ensureWarmBuffer() {
    if (isBackgroundWarmupDisabled() || this.backgroundPromise) return;
    if (!this.siteStore?.listActiveSites || !this.articleCache?.countReady) {
      this.startBackgroundWarmup();
      return;
    }
    this.siteStore.listActiveSites()
      .then(async (sites) => {
        if (!sites.length) return;
        const readUrls = await this.getReadUrlSet();
        const ready = await this.articleCache.countReady(sites.map((site) => site.id), readUrls);
        if (ready < BUFFER_LOW_WATER) {
          this.startBackgroundWarmup();
        }
      })
      .catch(() => {});
  }

  startBackgroundWarmup() {
    if (this.backgroundPromise) return;
    this.backgroundPromise = this.warmLibrary()
      .catch(() => {})
      .finally(() => {
        this.backgroundPromise = null;
      });
  }

  async warmLibrary() {
    const sites = await this.siteStore.listActiveSites();
    if (!sites.length) return;
    const readUrls = await this.getReadUrlSet();
    const siteIds = sites.map((site) => site.id);
    let totalReady = (await this.articleCache.countReady?.(siteIds, readUrls)) || 0;
    if (totalReady >= BUFFER_TARGET) return;

    const candidateSites = shuffle(sites).slice(0, BACKGROUND_SITE_LIMIT);
    await settleWithConcurrency(candidateSites, BACKGROUND_CONCURRENCY, async (site) => {
      if (totalReady >= BUFFER_TARGET) return;
      const articles = await this.getCandidatesForSite(site, 8, RANDOM_SITE_DISCOVERY_TIMEOUT_MS);
      let readyForSite = 0;
      for (const article of articles) {
        if (readyForSite >= BACKGROUND_READY_PER_SITE || totalReady >= BUFFER_TARGET) break;
        if (readUrls.has(article.url)) continue;
        if (await this.articleCache.isRecentlyFailed?.(article.url)) continue;
        const cached = await this.articleCache.getArticle(article.url);
        if (cached) {
          readyForSite += 1;
          continue;
        }
        try {
          await this.extractAndCache(site, article);
          readyForSite += 1;
          totalReady += 1;
        } catch (error) {
          await this.articleCache.putFailed(site, article, error);
        }
      }
    });
  }

  refreshSiteInBackground(site) {
    this.getCandidatesForSite(site, 8, RANDOM_SITE_DISCOVERY_TIMEOUT_MS)
      .then((articles) => settleWithConcurrency(articles.slice(0, 2), 2, (article) => this.extractAndCache(site, article)))
      .catch(() => {});
  }

  async getCandidatesForSite(site, limit, timeoutMs) {
    const hasFreshEntry = await this.articleCache.hasFreshCandidateEntry(site.id);
    const cachedCandidates = await this.articleCache.getFreshCandidates(site.id);
    if (hasFreshEntry && !cachedCandidates.length) return [];
    if (cachedCandidates.length) return cachedCandidates.slice(0, limit);

    const articles = await this.articlePipeline.getCandidates(site, {
      limit,
      timeoutMs,
      enabledStages: shouldUseBrowserDiscovery(site) ? ["feed-sitemap", "browser"] : ["feed-sitemap"]
    });
    if (articles.length) {
      await this.articleCache.putCandidates(site, articles);
    } else {
      await this.articleCache.putCandidates(site, []);
    }
    return articles;
  }

  async extractAndCache(site, article) {
    const cached = await this.articleCache.getArticle(article.url);
    if (cached) return cached.readerArticle;
    const startedAt = Date.now();
    try {
      const readerArticle = await this.extractReaderArticle(article.url);
      await this.articleCache.putReady(site, article, readerArticle);
      await this.siteHealthStore?.record(site, {
        stageName: "article",
        ok: true,
        latencyMs: Date.now() - startedAt,
        strategySource: readerArticle.diagnostics?.parser || "reader",
        parserUsed: readerArticle.diagnostics?.parser || "unknown",
        qualityScore: readerArticle.diagnostics?.quality?.qualityScore ?? null,
        traceId: readerArticle.diagnostics?.traceId || null
      });
      return readerArticle;
    } catch (error) {
      await this.siteHealthStore?.record(site, {
        stageName: "article",
        ok: false,
        latencyMs: Date.now() - startedAt,
        strategySource: "reader",
        failureCategory: error.failureCategory || "parser_failure",
        fallbackReason: error.message
      });
      throw error;
    }
  }

  async getReadUrlSet({ now = Date.now(), extraExcludeUrls = [] } = {}) {
    const history = await this.historyStore.load();
    return new Set([
      ...urlsWithinOpenedCooldown(history.openedArticles, now, undefined, "openedAt"),
      ...urlsWithinOpenedCooldown(history.readArticles, now, undefined, "readAt"),
      ...(this.extraExcludeUrls || []),
      ...(extraExcludeUrls || [])
    ]);
  }

  async recordServed(site, article) {
    await this.historyStore.markSiteVisited(site);
    await this.historyStore.markOpened(site, article);
  }
}

async function raceCandidateSites(sites, worker) {
  if (!sites.length) return null;
  return new Promise((resolve) => {
    let settled = false;
    let remaining = sites.length;
    const isAlreadyWon = () => settled;

    for (const site of sites) {
      Promise.resolve()
        .then(() => worker(site, isAlreadyWon))
        .then((result) => {
          if (!settled && result) {
            settled = true;
            resolve(result);
          }
        })
        .catch(() => {})
        .finally(() => {
          remaining -= 1;
          if (!settled && remaining <= 0) {
            settled = true;
            resolve(null);
          }
        });
    }
  });
}

async function settleWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (index < items.length) {
        const currentIndex = index;
        index += 1;
        try {
          results[currentIndex] = {
            status: "fulfilled",
            value: await worker(items[currentIndex])
          };
        } catch (reason) {
          results[currentIndex] = {
            status: "rejected",
            reason
          };
        }
      }
    })
  );
  return results;
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function shouldUseBrowserDiscovery(site) {
  return ["economist.com", "newyorker.com"].includes(site.domain);
}

function isBackgroundWarmupDisabled() {
  return ["1", "true", "yes"].includes(String(process.env.READER_DISABLE_BACKGROUND_WARMUP || "").toLowerCase());
}

module.exports = {
  ArticlePrefetcher
};
