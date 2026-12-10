const fs = require("node:fs/promises");
const path = require("node:path");
const { listChromeBookmarkFolders, readChromeBookmarks } = require("./bookmarks");
const { writeJsonAtomic } = require("./jsonFile");
const { normalizeHttpUrl } = require("./inputValidation");
const { readFeed } = require("./feedReader");
const { normalizeArticle } = require("./candidateNormalizer");
const { isHomepageUrl } = require("./candidateFilter");
const { countUniqueAdditions } = require("../../renderer/onboardingSelection");
const { loadSourcePacks } = require("./sourcePacks");

const EMPTY_SOURCES = {
  sites: [],
  importedChromeAt: null,
  onboardingCompleted: false,
  selectedBookmarkFolders: []
};

const DEFAULT_SOURCE_CATEGORIES = [
  "文学板块",
  "时尚板块",
  "时事与评论",
  "影音评论",
  "科技与文库",
  "博客与平台",
  "综合阅读"
];

const LEGACY_CATEGORY_MAP = {
  // 文学板块
  "文学杂志": "文学板块",
  "文学与学术": "文学板块",
  "文学奖项": "文学板块",
  "文学与论文": "文学板块",
  "文学": "文学板块",
  "literary award": "文学板块",
  "literary awards": "文学板块",
  "literature": "文学板块",
  // 时尚板块
  "时尚杂志": "时尚板块",
  "男性风尚": "时尚板块",
  "时尚": "时尚板块",
  "fashion": "时尚板块",
  // 时事与评论
  "思想评论": "时事与评论",
  "新闻时事": "时事与评论",
  "时政与评论": "时事与评论",
  "新闻": "时事与评论",
  "时事": "时事与评论",
  "english": "时事与评论",
  "英文精读": "时事与评论",
  // 影音评论
  "影评": "影音评论",
  "乐评": "影音评论",
  "影视与音乐": "影音评论",
  "电影": "影音评论",
  "音乐": "影音评论",
  // 科技与文库
  "科学科技": "科技与文库",
  "百科与文库": "科技与文库",
  "科技": "科技与文库",
  "科学": "科技与文库",
  "知识沉淀": "科技与文库",
  // 博客与平台
  "博客与平台": "博客与平台",
  "博客": "博客与平台",
  // 综合阅读
  "manual": "综合阅读",
  "unfiled": "综合阅读",
  "library": "综合阅读",
  "其他": "综合阅读",
  "未分类": "综合阅读",
  "综合阅读": "综合阅读"
};

class SiteStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, "sites.json");
    this.operationPromise = Promise.resolve();
  }

  async load() {
    await this.operationPromise.catch(() => {});
    return this.loadUnlocked();
  }

  async loadUnlocked() {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const data = { ...EMPTY_SOURCES, ...JSON.parse(raw) };
      const migrated = migrateData(data);
      if (migrated.changed) {
        await this.save(migrated.data);
      }
      return migrated.data;
    } catch (error) {
      if (error.code === "ENOENT") {
        const data = structuredClone(EMPTY_SOURCES);
        await this.save(data);
        return data;
      }
      throw error;
    }
  }

  async save(data) {
    await writeJsonAtomic(this.filePath, data);
  }

  async listSites() {
    const data = await this.load();
    return data.sites;
  }

  async listActiveSites() {
    const sites = await this.listSites();
    return sites.filter((site) => !site.paused);
  }

  async getSite(siteId) {
    const sites = await this.listSites();
    const site = sites.find((item) => item.id === siteId);
    if (!site) throw new Error("Site not found");
    return site;
  }

  async importChromeBookmarks(folderPaths = [], options = {}) {
    return this.applyOnboardingSelection({
      folderPaths,
      packIds: [],
      bookmarksPath: options.bookmarksPath,
      completeOnboarding: options.completeOnboarding === true
    });
  }

  async listBookmarkFolders(options = {}) {
    return listChromeBookmarkFolders(options);
  }

  async getOnboardingState() {
    const data = await this.load();
    const packs = loadSourcePacks().map((pack) => ({
      id: pack.id,
      title: pack.title,
      description: pack.description,
      sites: pack.sites.map((site) => ({
        title: site.title,
        url: site.url
      }))
    }));
    return {
      completed: data.onboardingCompleted === true,
      siteCount: data.sites.length,
      show: data.onboardingCompleted !== true && data.sites.length === 0,
      selectedBookmarkFolders: Array.isArray(data.selectedBookmarkFolders) ? data.selectedBookmarkFolders : [],
      packs
    };
  }

  async completeOnboarding() {
    return this.mutate((data) => {
      data.onboardingCompleted = true;
      return { completed: true, siteCount: data.sites.length };
    });
  }

  async applyOnboardingSelection({
    folderPaths = [],
    packIds = [],
    bookmarksPath,
    completeOnboarding = true
  } = {}) {
    const bookmarks = folderPaths.length
      ? await readChromeBookmarks({ targetFolders: folderPaths, bookmarksPath })
      : { sites: [], foundFolders: [], bookmarksPath: bookmarksPath || null };
    const selectedPacks = loadSourcePacks().filter((pack) => packIds.includes(pack.id));
    const incoming = [
      ...bookmarks.sites.map((site) => ({ ...site, source: "chrome-bookmark" })),
      ...selectedPacks.flatMap((pack) => pack.sites.map((site) => ({
        ...site,
        source: "recommended-pack",
        folderPath: pack.title
      })))
    ];
    return this.mutate((data) => {
      const tally = countUniqueAdditions(data.sites.map((site) => site.url), incoming.map((site) => site.url));
      const accepted = new Set(tally.accepted);
      const importedSites = [];
      for (const site of incoming) {
        const normalized = normalizeUrl(site.url);
        if (!normalized || !accepted.has(normalized)) continue;
        accepted.delete(normalized);
        const stored = {
          id: stableSiteId(normalized),
          title: site.title?.trim() || getDomain(normalized),
          url: normalized,
          domain: getDomain(normalized),
          folderPath: normalizeFolderPath(site.folderPath),
          articleSources: site.feedUrl
            ? [{ type: "feed", url: normalizeUrl(site.feedUrl), title: "Feed" }].filter((source) => source.url)
            : guessDefaultSources(normalized),
          source: site.source || "manual",
          paused: false,
          createdAt: new Date().toISOString()
        };
        const knownSources = getKnownArticleSources(normalized);
        stored.articleSources = mergeArticleSources([...(stored.articleSources || []), ...knownSources]);
        data.sites.push(stored);
        importedSites.push(stored);
      }
      if (folderPaths.length) {
        data.selectedBookmarkFolders = [...folderPaths];
        data.importedChromeAt = new Date().toISOString();
      }
      if (completeOnboarding) data.onboardingCompleted = true;
      return {
        added: importedSites.length,
        duplicates: tally.duplicates,
        importedCount: importedSites.length,
        totalSites: data.sites.length,
        foundFolders: bookmarks.foundFolders || []
      };
    });
  }

  async addSite({ title, url, folderPath, feedUrl }) {
    const homepage = normalizeUrl(url);
    const rawFeed = String(feedUrl ?? "").trim();
    const feed = rawFeed ? normalizeUrl(rawFeed) : "";
    if (rawFeed && !feed) throw new Error("Invalid URL");
    if (!homepage && !feed) throw new Error("Invalid URL");
    const normalized = homepage || feed;
    const stored = await readStoredSites(this.filePath);
    const holder = feed ? findSubscriptionHolder(stored, feed) : null;
    if (holder && !homepage) return presentSite(holder, "already");
    if (holder && homepage) {
      const same = stored.find((site) => normalizeUrl(site.url) === homepage);
      if (same) {
        return presentSite(same, siteHasSubscription(same, feed) ? "already" : "existing-feed-kept");
      }
    } else if (feed) {
      const articles = await usableSubscriptionArticles(feed, normalized);
      if (!articles.length) {
        throw new Error("这个订阅地址解析不出文章，订阅没有添加。");
      }
    }
    return this.mutate((data) => {
      const currentHolder = feed ? findSubscriptionHolder(data.sites, feed) : null;
      if (currentHolder && !homepage) return presentSite(currentHolder, "already");
      const existing = data.sites.find((site) => normalizeUrl(site.url) === normalized);
      if (currentHolder && homepage) {
        if (existing) {
          return presentSite(existing, siteHasSubscription(existing, feed) ? "already" : "existing-feed-kept");
        }
        const site = buildManualSite({
          title,
          folderPath,
          url: homepage,
          articleSources: sourcesExcept(guessDefaultSources(homepage), feed)
        });
        data.sites.push(site);
        return presentSite(site, "website-added-feed-kept");
      }
      if (existing) {
        if (feed) {
          existing.articleSources = [
            ...(existing.articleSources || []),
            { type: "feed", url: feed, title: "订阅" }
          ];
          return presentSite(existing, "attached");
        }
        return presentSite(existing, "website");
      }
      const site = buildManualSite({
        title,
        folderPath,
        url: normalized,
        articleSources: feed
          ? [{ type: "feed", url: feed, title: "订阅" }]
          : guessDefaultSources(normalized)
      });
      data.sites.push(site);
      return presentSite(site, feed ? "added" : "website");
    });
  }

  async updateSite(siteId, patch) {
    return this.mutate((data) => {
      const site = data.sites.find((item) => item.id === siteId);
      if (!site) throw new Error("Site not found");
      if (typeof patch.title === "string") site.title = patch.title.trim() || site.title;
      if (typeof patch.paused === "boolean") {
        site.paused = patch.paused;
        site.pausedEditedByUser = true;
      }
      if (typeof patch.folderPath === "string") {
        site.folderPath = normalizeUserCategory(patch.folderPath);
        site.categoryEditedByUser = true;
      }
      return site;
    });
  }

  async addArticleSource(siteId, { type = "feed", url, title }) {
    const normalized = normalizeUrl(url);
    if (!normalized) throw new Error("Invalid article source URL");
    return this.mutate((data) => {
      const site = data.sites.find((item) => item.id === siteId);
      if (!site) throw new Error("Site not found");
      site.articleSources = site.articleSources || [];
      if (!site.articleSources.some((source) => source.url === normalized)) {
        site.articleSources.push({
          type,
          url: normalized,
          title: title?.trim() || normalized,
          createdAt: new Date().toISOString()
        });
      }
      return site;
    });
  }

  async deleteArticleSource(siteId, sourceUrl) {
    return this.mutate((data) => {
      const site = data.sites.find((item) => item.id === siteId);
      if (!site) throw new Error("Site not found");
      site.articleSources = (site.articleSources || []).filter((source) => source.url !== sourceUrl);
      site.sourcesEditedByUser = true;
      return site;
    });
  }

  async listCategories() {
    const sites = await this.listSites();
    const categories = new Set(DEFAULT_SOURCE_CATEGORIES);
    for (const site of sites) {
      const name = site.categoryEditedByUser
        ? normalizeUserCategory(site.folderPath)
        : normalizeFolderPath(site.folderPath || "综合阅读");
      if (name) categories.add(name);
    }
    return sortCategoryNames([...categories]);
  }

  async getTree() {
    const sites = await this.listSites();
    const folders = new Map();
    for (const site of sites) {
      const folderName = site.categoryEditedByUser
        ? normalizeUserCategory(site.folderPath)
        : normalizeFolderPath(site.folderPath || "综合阅读");
      if (!folders.has(folderName)) {
        folders.set(folderName, { name: folderName, sites: [] });
      }
      folders.get(folderName).sites.push(site);
    }
    return [...folders.values()].sort((a, b) => compareCategoryNames(a.name, b.name));
  }

  async deleteSite(siteId) {
    return this.mutate((data) => {
      data.sites = data.sites.filter((site) => site.id !== siteId);
      return data.sites;
    });
  }

  async mutate(mutator) {
    const operation = this.operationPromise.catch(() => {}).then(async () => {
      const data = await this.loadUnlocked();
      const result = await mutator(data);
      await this.save(data);
      return result;
    });
    this.operationPromise = operation.catch(() => {});
    return operation;
  }
}

async function readStoredSites(filePath) {
  try {
    const data = JSON.parse(await fs.readFile(filePath, "utf8"));
    return Array.isArray(data.sites) ? data.sites : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function siteHasSubscription(site, feedUrl) {
  return (site.articleSources || []).some((source) => normalizeUrl(source.url) === feedUrl);
}

function findSubscriptionHolder(sites, feedUrl) {
  return sites.find((site) => siteHasSubscription(site, feedUrl)) || null;
}

function sourcesExcept(sources, feedUrl) {
  return sources.filter((source) => normalizeUrl(source.url) !== feedUrl);
}

function buildManualSite({ title, folderPath, url, articleSources }) {
  const hasCustomFolder = Boolean(String(folderPath || "").trim());
  return {
    id: stableSiteId(url),
    title: title?.trim() || getDomain(url),
    url,
    domain: getDomain(url),
    folderPath: hasCustomFolder ? normalizeUserCategory(folderPath) : "综合阅读",
    categoryEditedByUser: hasCustomFolder,
    articleSources,
    source: "manual",
    paused: false,
    createdAt: new Date().toISOString()
  };
}

function presentSite(site, subscriptionOutcome) {
  return {
    ...site,
    articleSources: site.articleSources,
    subscriptionOutcome
  };
}

async function usableSubscriptionArticles(feedUrl, siteUrl) {
  let raw = [];
  try {
    raw = await readFeed(feedUrl);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((article) => normalizeArticle(siteUrl, { ...article, fromFeed: true }))
    .filter((article) => article && article.url && !isHomepageUrl(siteUrl, article.url));
}

function normalizeUrl(url) {
  try {
    return normalizeHttpUrl(url);
  } catch {
    return "";
  }
}

function stableSiteId(url) {
  return Buffer.from(url).toString("base64url");
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function normalizeFolderPath(folderPath = "综合阅读") {
  const firstFolder = String(folderPath)
    .replace(/^书签栏\/?/u, "")
    .split("/")
    .filter(Boolean)[0]?.trim() || "综合阅读";

  const mapped = LEGACY_CATEGORY_MAP[firstFolder.toLowerCase()];
  if (mapped) return mapped;
  return /[\u3400-\u9fff]/.test(firstFolder) ? firstFolder : titleCase(firstFolder);
}

function normalizeUserCategory(folderPath = "综合阅读") {
  const cleaned = String(folderPath || "")
    .replace(/^书签栏\/?/u, "")
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean)[0] || "";
  if (!cleaned) return "综合阅读";
  if (DEFAULT_SOURCE_CATEGORIES.includes(cleaned)) return cleaned;
  return cleaned;
}

function compareCategoryNames(a, b) {
  const indexA = DEFAULT_SOURCE_CATEGORIES.indexOf(a);
  const indexB = DEFAULT_SOURCE_CATEGORIES.indexOf(b);
  if (indexA !== -1 && indexB !== -1) return indexA - indexB;
  if (indexA !== -1) return -1;
  if (indexB !== -1) return 1;
  return String(a).localeCompare(String(b), "zh-CN");
}

function sortCategoryNames(names) {
  return [...names].sort(compareCategoryNames);
}

function guessDefaultSources(url) {
  try {
    const knownSources = getKnownArticleSources(url);
    if (knownSources.length) return knownSources;
    return [
      { type: "feed", url: new URL("/feed", url).toString(), title: "Default feed", guessed: true },
      { type: "feed", url: new URL("/rss", url).toString(), title: "RSS", guessed: true },
      { type: "sitemap", url: new URL("/sitemap.xml", url).toString(), title: "Default sitemap", guessed: true }
    ];
  } catch {
    return [];
  }
}

function migrateData(data) {
  let changed = false;
  const sites = (data.sites || []).map((site) => {
    const next = { ...site };
    const folderPath = next.categoryEditedByUser
      ? normalizeUserCategory(next.folderPath || "综合阅读")
      : normalizeFolderPath(next.folderPath || "综合阅读");
    if (folderPath !== next.folderPath) {
      next.folderPath = folderPath;
      changed = true;
    }

    if (!next.domain) {
      next.domain = getDomain(next.url);
      changed = true;
    }

    const existingSources = Array.isArray(next.articleSources) ? next.articleSources : [];
    const knownSources = next.sourcesEditedByUser ? [] : getKnownArticleSources(next.url);
    const fallbackSources = existingSources.length || next.sourcesEditedByUser ? [] : guessDefaultSources(next.url);
    const mergedSources = mergeArticleSources([...knownSources, ...existingSources, ...fallbackSources]);

    if (JSON.stringify(mergedSources) !== JSON.stringify(existingSources)) {
      next.articleSources = mergedSources;
      changed = true;
    }

    if (isUtilitySource(next.url) && !next.paused && !next.pausedEditedByUser) {
      next.paused = true;
      changed = true;
    }

    return next;
  });

  let onboardingCompleted = data.onboardingCompleted === true;
  if (data.onboardingCompleted === undefined || data.onboardingCompleted === null) {
    onboardingCompleted = sites.length > 0;
    changed = true;
  }

  return {
    changed,
    data: {
      ...data,
      sites,
      onboardingCompleted,
      selectedBookmarkFolders: Array.isArray(data.selectedBookmarkFolders) ? data.selectedBookmarkFolders : []
    }
  };
}

function mergeArticleSources(sources) {
  const byUrl = new Map();
  for (const source of sources) {
    const normalized = normalizeUrl(source.url);
    if (!normalized || byUrl.has(normalized)) continue;
    byUrl.set(normalized, {
      type: source.type || "feed",
      url: normalized,
      title: source.title || source.type || "Article source"
    });
  }
  return [...byUrl.values()];
}

function getKnownArticleSources(url) {
  const domain = getDomain(url);
  const known = {
    "newyorker.com": [
      ["feed", "https://www.newyorker.com/feed/magazine/reporting/rss", "Reporting & Essays"],
      ["feed", "https://www.newyorker.com/feed/magazine/rss", "Magazine Articles"],
      ["feed", "https://www.newyorker.com/feed/culture/rss", "Books & Culture"],
      ["feed", "https://www.newyorker.com/feed/news/rss", "News"]
    ],
    "theatlantic.com": [
      ["feed", "https://www.theatlantic.com/feed/all/", "All articles"],
      ["feed", "https://www.theatlantic.com/feed/channel/world/", "World"]
    ],
    "wired.com": [["feed", "https://www.wired.com/feed/rss", "Latest"]],
    "vogue.com": [["feed", "https://www.vogue.com/feed/rss", "Latest"]],
    "gq.com": [["feed", "https://www.gq.com/feed/rss", "Latest"]],
    "vanityfair.com": [["feed", "https://www.vanityfair.com/feed/rss", "Latest"]],
    "nybooks.com": [["feed", "https://www.nybooks.com/feed/", "Latest"]],
    "harpers.org": [["feed", "https://harpers.org/feed/", "Latest"]],
    "aeon.co": [["feed", "https://aeon.co/feed.rss", "Latest"]],
    "slate.com": [["feed", "https://slate.com/feeds/all.rss", "Latest"]],
    "salon.com": [["feed", "https://www.salon.com/feed/", "Latest"]],
    "npr.org": [["feed", "https://feeds.npr.org/1001/rss.xml", "News"]],
    "granta.com": [["feed", "https://granta.com/feed/", "Latest"]],
    "lrb.co.uk": [["feed", "https://www.lrb.co.uk/feeds/rss", "Latest"]],
    "theparisreview.org": [["feed", "https://www.theparisreview.org/blog/feed/", "Latest"]],
    "worldliteraturetoday.org": [["feed", "https://worldliteraturetoday.org/feed", "Latest"]],
    "kenyonreview.org": [["feed", "https://kenyonreview.org/feed/", "Latest"]],
    "agnionline.bu.edu": [["feed", "https://agnionline.bu.edu/feed/", "Latest"]],
    "bombmagazine.org": [["feed", "https://bombmagazine.org/feed/", "Latest"]],
    "pshares.org": [["feed", "https://pshares.org/feed/", "Latest"]],
    "tinhouse.com": [["feed", "https://tinhouse.com/feed/", "Latest"]],
    "mcsweeneys.net": [["feed", "https://www.mcsweeneys.net/feeds/daily", "Latest"]],
    "thebookerprizes.com": [["feed", "https://thebookerprizes.com/rss.xml", "Latest"]],
    "pulitzer.org": [["feed", "https://www.pulitzer.org/news.xml", "News"]],
    "nationalbook.org": [["feed", "https://www.nationalbook.org/feed/", "Latest"]],
    "lithub.com": [["feed", "https://lithub.com/feed/", "Latest"]],
    "publicdomainreview.org": [["feed", "https://publicdomainreview.org/rss.xml", "Essays"]],
    "psyche.co": [["feed", "https://psyche.co/feed.rss", "Latest"]],
    "noemamag.com": [["feed", "https://www.noemamag.com/feed/", "Latest"]],
    "restofworld.org": [["feed", "https://restofworld.org/feed/latest/rss", "Latest"]],
    "anothermag.com": [["feed", "https://www.anothermag.com/feed", "Latest"]],
    "wallpaper.com": [["feed", "https://www.wallpaper.com/feeds/all", "Latest"]],
    "thefilmstage.com": [["feed", "https://thefilmstage.com/feed/", "Latest"]],
    "quantamagazine.org": [["feed", "https://www.quantamagazine.org/feed/", "Latest"]],
    "nautil.us": [["feed", "https://nautil.us/feed/", "Latest"]],
    "jonathanrosenbaum.net": [["feed", "https://jonathanrosenbaum.net/feed/", "Essays"]],
    "longpauses.com": [["feed", "https://www.longpauses.com/feed/", "Latest"]],
    "cinema-scope.com": [["feed", "https://cinema-scope.com/feed/", "Latest"]],
    "photogenie.be": [["feed", "https://photogenie.be/feed/", "Latest"]],
    "inreviewonline.com": [["feed", "https://inreviewonline.com/feed/", "Latest"]],
    "desistfilm.com": [["feed", "https://desistfilm.com/feed/", "Latest"]],
    "ultradogme.com": [["feed", "https://ultradogme.com/feed/", "Latest"]],
    "cinephiliabeyond.org": [["feed", "https://cinephiliabeyond.org/feed/", "Latest"]]
  };

  return (known[domain] || []).map(([type, sourceUrl, title]) => ({
    type,
    url: sourceUrl,
    title
  }));
}

function isUtilitySource(url) {
  const domain = getDomain(url);
  const path = (() => {
    try {
      return new URL(url).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();

  return (
    domain === "archive.ph" ||
    domain === "github.com" ||
    domain.includes("magdownload") ||
    domain.includes("freemagazines") ||
    domain.includes("pdfmagazines") ||
    domain.includes("worldmags") ||
    domain.includes("vocabulary.com") ||
    domain.includes("oxfordlearnersdictionaries.com") ||
    domain.includes("thefreedictionary.com") ||
    path.includes("/offers/") ||
    path.includes("/subscription")
  );
}

function titleCase(value) {
  return String(value)
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

module.exports = {
  SiteStore,
  DEFAULT_SOURCE_CATEGORIES,
  normalizeFolderPath,
  normalizeUserCategory
};
