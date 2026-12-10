const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { backupCorruptedFile, createSerialQueue, writeJsonAtomic } = require("./jsonFile");
const { TIME_ZONE, calendarDayDiff, dayKey } = require("./readingLoopState");
const { normalizeUrl } = require("./knowledgeDatabase");

const REVIEW_INTERVAL_DAYS = [1, 3, 7, 21, 60];
const DAY_MS = 86_400_000;
const WALDEN_WORDS = 80_000;
const DEFAULT_RECALL_LIMIT = 5;

function createEmptyReviewState() {
  return {
    version: 1,
    cards: {},
    reviewedDays: {}
  };
}

function estimateWordCountFromArticle(article = {}) {
  const length = Number(article.contentLength || 0);
  if (length <= 0) {
    return estimateWordCount(article.contentSnippet || article.excerpt || article.thesis || "");
  }
  if (article.language === "zh") {
    return Math.round(length * 0.92);
  }
  const snippet = String(article.contentSnippet || "");
  const cjk = (snippet.match(/[\u3400-\u9fff]/g) || []).length;
  if (snippet.length > 0 && cjk / snippet.length > 0.15) {
    return Math.round(length * 0.92);
  }
  // English / Latin text averages ~5.8 chars per word including spaces.
  return Math.max(1, Math.round(length / 5.8));
}

function estimateWordCount(text = "") {
  const normalized = String(text || "").trim();
  if (!normalized) return 0;
  const cjkCharacters = (normalized.match(/[\u3400-\u9fff]/g) || []).length;
  const latinWords = normalized.replace(/[\u3400-\u9fff]/g, " ").split(/\s+/).filter(Boolean).length;
  return cjkCharacters + latinWords;
}

function shiftDayKey(baseKey, deltaDays) {
  const match = String(baseKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + deltaDays * DAY_MS;
  const date = new Date(utc);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function computeStreakAndHeatmap(events = [], { now = Date.now(), days = 30, timeZone = TIME_ZONE } = {}) {
  const dateFormatter = new Intl.DateTimeFormat("en-CA", { timeZone, year:"numeric", month:"2-digit", day:"2-digit" });
  const asDayKey = (timestamp) => {
    const parts = dateFormatter.formatToParts(new Date(timestamp));
    return ["year", "month", "day"].map(name => parts.find(part => part.type === name)?.value).join("-");
  };
  const today = asDayKey(now);
  const byDay = new Map();

  for (const event of events || []) {
    if (!event) continue;
    let key = event.dateKey || "";
    if (!key && event.timestamp !== undefined && event.timestamp !== null) {
      const ts = typeof event.timestamp === "number" ? event.timestamp : Date.parse(event.timestamp);
      if (Number.isFinite(ts)) key = asDayKey(ts);
    }
    if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const current = byDay.get(key) || { date: key, count: 0, words: 0 };
    current.count += Math.max(1, Number(event.count || 1));
    current.words += Math.max(0, Math.round(Number(event.words || 0)));
    byDay.set(key, current);
  }

  const readToday = byDay.has(today);
  const yesterday = shiftDayKey(today, -1);

  let currentStreak = 0;
  let cursor = readToday ? today : (byDay.has(yesterday) ? yesterday : null);
  while (cursor && byDay.has(cursor)) {
    currentStreak += 1;
    cursor = shiftDayKey(cursor, -1);
  }

  const sortedDays = [...byDay.keys()].sort();
  let longestStreak = 0;
  let run = 0;
  let prev = null;
  for (const key of sortedDays) {
    if (prev && calendarDayDiff(prev, key) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
    prev = key;
  }

  const safeDays = Math.max(1, Math.min(90, Math.round(Number(days) || 30)));
  const heatmap30d = [];
  for (let offset = safeDays - 1; offset >= 0; offset -= 1) {
    const date = shiftDayKey(today, -offset);
    const entry = byDay.get(date);
    const count = entry ? entry.count : 0;
    const words = entry ? entry.words : 0;
    let level = 0;
    if (count >= 4 || words >= 8000) level = 4;
    else if (count >= 3 || words >= 4000) level = 3;
    else if (count >= 2 || words >= 1500) level = 2;
    else if (count >= 1) level = 1;
    heatmap30d.push({ date, count, words, level });
  }

  return {
    currentStreak,
    longestStreak,
    readToday,
    activeDaysTotal: byDay.size,
    heatmap30d
  };
}

function computeBookEquivalent(totalWords = 0) {
  const words = Math.max(0, Math.round(Number(totalWords) || 0));
  const waldenBooks = Number((words / WALDEN_WORDS).toFixed(1));
  if (words <= 0) {
    return {
      books: 0,
      referenceTitle: "《瓦尔登湖》",
      label: "读完第一篇，开启你的阅读度量"
    };
  }
  if (words < 8_000) {
    const pct = Math.max(1, Math.round((words / WALDEN_WORDS) * 100));
    return {
      books: Number((words / WALDEN_WORDS).toFixed(2)),
      referenceTitle: "《瓦尔登湖》",
      label: `已读约 ${words.toLocaleString("zh-CN")} 字 · 相当于《瓦尔登湖》的 ${pct}%`
    };
  }
  const formatted = waldenBooks < 0.1 ? "0.1" : waldenBooks.toFixed(1);
  return {
    books: waldenBooks,
    referenceTitle: "《瓦尔登湖》",
    label: `相当于读完 ${formatted} 本《瓦尔登湖》`
  };
}

const sessionHourFormatter = new Intl.DateTimeFormat("en-GB", { timeZone:TIME_ZONE, hour:"2-digit", hour12:false });
function extractHourInTimeZone(timestamp) {
  const ts = typeof timestamp === "number" ? timestamp : Date.parse(timestamp || "");
  if (!Number.isFinite(ts)) return null;
  try {
    const parts = sessionHourFormatter.formatToParts(new Date(ts));
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    return Number.isFinite(hour) ? hour % 24 : null;
  } catch {
    return new Date(ts).getHours();
  }
}

function computeReadingPersona({
  totalFinished = 0,
  totalMarks = 0,
  totalWords = 0,
  topSites = [],
  topCategories = [],
  activeHours = [],
  currentStreak = 0
} = {}) {
  const totalHourSamples = activeHours.length;
  const lateNightCount = activeHours.filter((hour) => hour >= 22 || hour <= 4).length;
  const lateNightRatio = totalHourSamples >= 3 ? lateNightCount / totalHourSamples : 0;
  const avgWords = totalFinished > 0 ? totalWords / totalFinished : 0;

  if (totalFinished === 0 && totalMarks === 0) {
    return {
      id: "sprout",
      title: "新芽探索者",
      badge: "初见",
      description: "每一次慢下来的阅读，都在为思维种下新的根系。",
      traits: ["静心启程", "本地沉淀"]
    };
  }
  if (lateNightRatio >= 0.45) {
    return {
      id: "night_owl",
      title: "深夜思想潜行者",
      badge: "夜读",
      description: "你习惯在夜色安静后潜入长文，在无人打扰的时刻与思想对话。",
      traits: ["深夜深潜", "静谧专注"]
    };
  }
  if (totalMarks >= 6 || (totalMarks >= 3 && totalMarks >= totalFinished * 1.5)) {
    return {
      id: "quote_collector",
      title: "金句收藏家",
      badge: "摘录",
      description: "你总能敏锐捕捉字里行间的闪光之处，把好句子留作日后的思想火种。",
      traits: ["字句留香", "笔记沉淀"]
    };
  }
  if (avgWords >= 2200 || totalWords >= 40_000) {
    return {
      id: "deep_reader",
      title: "深度长文行者",
      badge: "深读",
      description: "在碎片信息奔涌的时代，你依然愿意为一篇扎实的长文留出完整时间。",
      traits: ["耐得住长文", "系统思考"]
    };
  }
  if (topSites.length >= 4 || topCategories.length >= 3) {
    return {
      id: "curator",
      title: "跨界策展人",
      badge: "博采",
      description: "你的视野跨越多个媒体与领域，善于在不同视角之间搭建隐秘的连接。",
      traits: ["多元信源", "跨域联结"]
    };
  }
  if (currentStreak >= 5) {
    return {
      id: "streak_keeper",
      title: "每日慢读行者",
      badge: "恒心",
      description: "把阅读织进日常节律里，日复一日的复利正在悄悄发生。",
      traits: ["稳定节律", "长期主义"]
    };
  }
  return {
    id: "sprout",
    title: "新芽探索者",
    badge: "成长",
    description: "已经开始构建自己的个人知识馆，继续保持这份从容的阅读节奏。",
    traits: ["持续累积", "慢读养成"]
  };
}

function advanceReviewCard(entry = null, outcome = "remembered", now = Date.now()) {
  if (!["remembered", "again"].includes(outcome)) {
    throw new Error("Unsupported review outcome");
  }
  const reviewedAt = new Date(now).toISOString();
  const prevReviews = Number(entry?.reviewCount || 0);
  if (outcome === "again") {
    const intervalDays = REVIEW_INTERVAL_DAYS[0];
    return {
      stage: 0,
      intervalDays,
      lastReviewedAt: reviewedAt,
      nextReviewAt: new Date(now + intervalDays * DAY_MS).toISOString(),
      reviewCount: prevReviews + 1,
      lastOutcome: "again"
    };
  }

  const prevStage = Number.isInteger(entry?.stage) ? entry.stage : -1;
  const nextStage = Math.min(prevStage + 1, REVIEW_INTERVAL_DAYS.length - 1);
  const intervalDays = REVIEW_INTERVAL_DAYS[nextStage];
  return {
    stage: nextStage,
    intervalDays,
    lastReviewedAt: reviewedAt,
    nextReviewAt: new Date(now + intervalDays * DAY_MS).toISOString(),
    reviewCount: prevReviews + 1,
    lastOutcome: "remembered"
  };
}

function pickArticleExcerpt(article = {}) {
  const thesis = String(article.thesis || "").trim();
  if (thesis) return thesis;
  const keyPoint = Array.isArray(article.keyPoints) ? String(article.keyPoints[0] || "").trim() : "";
  if (keyPoint) return keyPoint;
  const excerpt = String(article.excerpt || "").replace(/\s+/g, " ").trim();
  if (excerpt.length >= 24) return excerpt.slice(0, 220);
  const snippet = String(article.contentSnippet || "").replace(/\s+/g, " ").trim();
  if (!snippet) return "";
  const sentences = snippet.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
  let chosen = "";
  for (const sentence of sentences) {
    if ((chosen + " " + sentence).trim().length > 200) break;
    chosen = chosen ? `${chosen} ${sentence}` : sentence;
    if (chosen.length >= 60) break;
  }
  return (chosen || snippet.slice(0, 180)).trim();
}

function buildRecallCards({
  marksByUrl = {},
  archivedArticles = [],
  reviewState = createEmptyReviewState(),
  now = Date.now(),
  limit = DEFAULT_RECALL_LIMIT,
  onlyCardId = null
} = {}) {
  const articleByUrl = new Map();
  for (const article of archivedArticles || []) {
    if (article.canonicalUrl) articleByUrl.set(article.canonicalUrl, article);
    if (article.originalUrl) articleByUrl.set(article.originalUrl, article);
    const normalized = normalizeUrl(article.originalUrl || article.canonicalUrl);
    if (normalized) articleByUrl.set(normalized, article);
  }

  const reviewCards = reviewState?.cards && typeof reviewState.cards === "object" ? reviewState.cards : {};
  const candidates = [];

  for (const [articleUrl, marks] of Object.entries(marksByUrl || {})) {
    if (!Array.isArray(marks)) continue;
    const matchedArticle = articleByUrl.get(articleUrl) || articleByUrl.get(normalizeUrl(articleUrl)) || null;
    for (const mark of marks) {
      const quote = String(mark?.quote || "").trim();
      if (!quote) continue;
      const markId = /^[A-Za-z0-9_-]{1,128}$/.test(String(mark.id || "")) ? mark.id
        : createHash("sha256").update(JSON.stringify([articleUrl, quote])).digest("hex").slice(0, 24);
      const cardId = `mark:${markId}`;
      if (onlyCardId && cardId !== onlyCardId) continue;
      const schedule = reviewCards[cardId] || null;
      const nextReviewTs = schedule?.nextReviewAt ? Date.parse(schedule.nextReviewAt) : 0;
      const due = !schedule || !Number.isFinite(nextReviewTs) || nextReviewTs <= now;
      candidates.push({
        cardId,
        kind: "mark",
        quote,
        note: mark.note ? String(mark.note).trim() : null,
        articleId: matchedArticle?.id || null,
        offlineReadable: Boolean(matchedArticle?.offlineReadable),
        articleUrl,
        articleTitle: matchedArticle?.title || safeHostFromUrl(articleUrl),
        siteTitle: matchedArticle?.siteTitle || matchedArticle?.siteDomain || safeHostFromUrl(articleUrl),
        siteDomain: matchedArticle?.siteDomain || safeHostFromUrl(articleUrl),
        createdAt: mark.createdAt || matchedArticle?.completedAt || null,
        stage: Number.isInteger(schedule?.stage) ? schedule.stage : 0,
        intervalDays: Number(schedule?.intervalDays || 1),
        nextReviewAt: schedule?.nextReviewAt || null,
        reviewCount: Number(schedule?.reviewCount || 0),
        due,
        priority: (mark.note ? 300 : 200) - Number(schedule?.reviewCount || 0) * 5
      });
    }
  }

  for (const article of archivedArticles || []) {
    const quote = pickArticleExcerpt(article);
    if (!quote) continue;
    const cardId = `article:${article.id}`;
    if (onlyCardId && cardId !== onlyCardId) continue;
    const schedule = reviewCards[cardId] || null;
    const nextReviewTs = schedule?.nextReviewAt ? Date.parse(schedule.nextReviewAt) : 0;
    const due = !schedule || !Number.isFinite(nextReviewTs) || nextReviewTs <= now;
    candidates.push({
      cardId,
      kind: "article",
      quote,
      note: article.whyItMatters ? String(article.whyItMatters).trim() : null,
      articleId: article.id,
      offlineReadable: Boolean(article.offlineReadable),
      articleUrl: article.originalUrl || article.canonicalUrl || "",
      articleTitle: article.title || "",
      siteTitle: article.siteTitle || article.siteDomain || safeHostFromUrl(article.originalUrl),
      siteDomain: article.siteDomain || safeHostFromUrl(article.originalUrl),
      createdAt: article.completedAt || null,
      stage: Number.isInteger(schedule?.stage) ? schedule.stage : 0,
      intervalDays: Number(schedule?.intervalDays || 1),
      nextReviewAt: schedule?.nextReviewAt || null,
      reviewCount: Number(schedule?.reviewCount || 0),
      due,
      priority: (article.thesis ? 150 : 100) - Number(schedule?.reviewCount || 0) * 5
    });
  }

  const dueCards = candidates
    .filter((card) => card.due)
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      const aTs = Date.parse(a.createdAt || "") || 0;
      const bTs = Date.parse(b.createdAt || "") || 0;
      return bTs - aTs;
    });

  const today = dayKey(now);
  const reviewedTodayCount = Number(reviewState?.reviewedDays?.[today] || 0);

  const browseCards = [...candidates]
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "mark" ? -1 : 1;
      const aTs = Date.parse(a.createdAt || "") || 0;
      const bTs = Date.parse(b.createdAt || "") || 0;
      return bTs - aTs;
    })
    .map(({ priority: _priority, ...card }) => card);

  return {
    recallCards: dueCards.slice(0, Math.max(1, limit)).map(({ priority: _priority, ...card }) => card),
    browseCards,
    dueCount: dueCards.length,
    totalPoolCount: candidates.length,
    reviewedTodayCount
  };
}

function safeHostFromUrl(value = "") {
  try {
    return new URL(String(value)).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function compactDomainToken(domain = "") {
  return String(domain || "")
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.[a-z]{2,}(?:\.[a-z]{2,})?$/, "")
    .replace(/[^a-z0-9]/g, "");
}

function looksLikeTagList(text = "") {
  const commas = (String(text).match(/[,，、]/g) || []).length;
  return commas >= 2;
}

function cleanPublisherName(rawTitle = "", domain = "") {
  const host = String(domain || "").trim().replace(/^www\./, "");
  const raw = String(rawTitle || "").replace(/\s+/g, " ").trim();
  if (!raw) return host || "其他来源";
  if (raw.length <= 24 && !/[|·—–:]/.test(raw) && !looksLikeTagList(raw)) {
    return raw;
  }

  const domainToken = compactDomainToken(host);
  const genericSegments = new Set(["home", "homepage", "world edition", "首页", "官网", "官方网站"]);
  const rawParts = raw
    .split(/\s*(?:\||｜|—|–|\s-\s)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const parts = rawParts.filter((part) => !genericSegments.has(part.toLowerCase()));

  if (rawParts.length > 1 && parts.length >= 1) {
    if (parts.length === 1 && !looksLikeTagList(parts[0])) {
      const beforeColon = parts[0].split(/[:：]/)[0].trim();
      return beforeColon.length >= 2 ? beforeColon : parts[0];
    }
    if (domainToken) {
      const domainMatch = parts.find((part) => {
        const token = part.toLowerCase().replace(/[^a-z0-9]/g, "");
        return token.length >= 2 && part.length <= 32 && (token.includes(domainToken) || domainToken.includes(token));
      });
      if (domainMatch) {
        const beforeColon = domainMatch.split(/[:：]/)[0].trim();
        if (beforeColon && beforeColon.length >= 2 && !looksLikeTagList(beforeColon)) {
          return beforeColon;
        }
        return domainMatch;
      }
    }
    const cleanShort = parts.find((part) => part.length >= 2 && part.length <= 32 && !looksLikeTagList(part));
    if (cleanShort) {
      const beforeColon = cleanShort.split(/[:：]/)[0].trim();
      return beforeColon.length >= 2 ? beforeColon : cleanShort;
    }
  }

  const beforeColon = raw.split(/[:：]/)[0].trim();
  if (beforeColon && beforeColon.length >= 2 && beforeColon.length <= 36 && !looksLikeTagList(beforeColon)) {
    return beforeColon;
  }

  if (looksLikeTagList(raw) && host) {
    return host;
  }

  return raw.length > 36 ? `${raw.slice(0, 35).trim()}…` : raw;
}

function parseTimestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildSiteLookup(sites = []) {
  const byId = new Map();
  const byDomain = new Map();
  for (const site of sites || []) {
    if (!site) continue;
    if (site.id) byId.set(site.id, site);
    const domain = String(site.domain || safeHostFromUrl(site.url)).replace(/^www\./, "").toLowerCase();
    if (domain && !byDomain.has(domain)) byDomain.set(domain, site);
  }
  return { byId, byDomain };
}

function buildReadingFootprints({
  articles = [],
  sessions = [],
  shelf = [],
  history = { openedArticles: [], readArticles: [] },
  sites = []
} = {}) {
  const { byId, byDomain } = buildSiteLookup(sites);
  const byKey = new Map();

  const resolveMeta = ({ siteId, siteTitle, siteDomain, url }) => {
    const domain = String(siteDomain || safeHostFromUrl(url)).replace(/^www\./, "").toLowerCase();
    const matchedSite = (siteId && byId.get(siteId)) || (domain && byDomain.get(domain)) || null;
    const rawTitle = siteTitle || matchedSite?.title || domain;
    return {
      siteDomain: domain || matchedSite?.domain || "",
      siteName: cleanPublisherName(rawTitle, domain || matchedSite?.domain || ""),
      folderName: matchedSite?.folderPath || ""
    };
  };

  const upsert = (rawUrl, patch = {}) => {
    const normalized = normalizeUrl(rawUrl) || String(rawUrl || "").trim();
    if (!normalized || !/^https?:\/\//i.test(normalized)) return null;
    const existing = byKey.get(normalized) || {
      url: rawUrl || normalized,
      canonicalUrl: normalized,
      title: "",
      siteName: "",
      siteDomain: "",
      folderName: "",
      articleId: null,
      offlineReadable: false,
      isArchived: false,
      inLaterShelf: false,
      activeMs: 0,
      progressPercent: 0,
      wordCount: 0,
      lastReadAt: null,
      lastReadTs: 0,
      completedAt: null,
      sessionCount: 0
    };

    const meta = resolveMeta({
      siteId: patch.siteId,
      siteTitle: patch.siteTitle,
      siteDomain: patch.siteDomain,
      url: rawUrl || normalized
    });

    if (patch.title && (!existing.title || patch.preferTitle)) {
      existing.title = String(patch.title).replace(/\s+/g, " ").trim();
    }
    if (meta.siteName && (!existing.siteName || existing.siteName === existing.siteDomain)) {
      existing.siteName = meta.siteName;
    }
    if (meta.siteDomain && !existing.siteDomain) {
      existing.siteDomain = meta.siteDomain;
    }
    if (meta.folderName && !existing.folderName) {
      existing.folderName = meta.folderName;
    }
    if (patch.articleId) existing.articleId = patch.articleId;
    if (patch.offlineReadable) existing.offlineReadable = true;
    if (patch.isArchived) existing.isArchived = true;
    if (patch.inLaterShelf) existing.inLaterShelf = true;
    if (patch.addActiveMs) existing.activeMs += Math.max(0, Number(patch.addActiveMs) || 0);
    if (patch.minActiveMs) existing.activeMs = Math.max(existing.activeMs, Math.max(0, Number(patch.minActiveMs) || 0));
    if (patch.progressPercent !== undefined) {
      existing.progressPercent = Math.max(existing.progressPercent, Math.min(100, Math.max(0, Number(patch.progressPercent) || 0)));
    }
    if (patch.wordCount) existing.wordCount = Math.max(existing.wordCount, Number(patch.wordCount) || 0);
    if (patch.completedAt) existing.completedAt = patch.completedAt;
    if (patch.incrementSession) existing.sessionCount += 1;

    const ts = parseTimestampMs(patch.timestamp);
    if (ts > existing.lastReadTs) {
      existing.lastReadTs = ts;
      existing.lastReadAt = new Date(ts).toISOString();
    }

    byKey.set(normalized, existing);
    return existing;
  };

  for (const article of articles || []) {
    upsert(article.originalUrl || article.canonicalUrl, {
      title: article.title,
      preferTitle: true,
      siteId: article.siteId,
      siteTitle: article.siteTitle,
      siteDomain: article.siteDomain,
      articleId: article.id,
      offlineReadable: Boolean(article.offlineReadable),
      isArchived: true,
      minActiveMs: article.activeReadingMs,
      progressPercent: 100,
      wordCount: estimateWordCountFromArticle(article),
      completedAt: article.completedAt,
      timestamp: article.completedAt
    });
  }

  for (const session of sessions || []) {
    upsert(session.articleUrl, {
      title: session.articleTitle,
      siteId: session.siteId,
      siteTitle: session.siteTitle,
      siteDomain: session.siteDomain,
      addActiveMs: session.activeMs,
      progressPercent: session.progressPercent,
      completedAt: session.completedAt,
      timestamp: session.lastSeenAt || session.startedAt,
      incrementSession: true
    });
  }

  for (const item of shelf || []) {
    upsert(item.articleUrl || item.canonicalUrl, {
      title: item.articleTitle,
      siteId: item.siteId,
      siteTitle: item.siteTitle,
      siteDomain: item.siteDomain,
      inLaterShelf: item.kind === "later",
      progressPercent: item.progressPercent,
      timestamp: item.updatedAt
    });
  }

  for (const entry of history?.openedArticles || []) {
    upsert(entry.articleUrl, {
      title: entry.articleTitle,
      siteId: entry.siteId,
      siteTitle: entry.siteTitle,
      timestamp: entry.openedAt
    });
  }

  for (const entry of history?.readArticles || []) {
    upsert(entry.articleUrl, {
      title: entry.articleTitle,
      siteId: entry.siteId,
      siteTitle: entry.siteTitle,
      timestamp: entry.readAt
    });
  }

  return [...byKey.values()]
    .filter((item) => item.title && item.lastReadTs > 0)
    .sort((a, b) => b.lastReadTs - a.lastReadTs);
}

function buildPeriodSummary(footprints = [], { marksList = [], now = Date.now(), windowDays = null } = {}) {
  const cutoffTs = windowDays ? now - windowDays * DAY_MS : 0;
  const scoped = windowDays
    ? footprints.filter((item) => item.lastReadTs >= cutoffTs)
    : footprints;

  const activeDays = new Set();
  const sourceCounts = new Map();
  const folderCounts = new Map();
  let archivedCount = 0;
  let totalActiveMs = 0;

  for (const item of scoped) {
    if (item.isArchived) archivedCount += 1;
    totalActiveMs += Math.max(0, Number(item.activeMs || 0));
    if (item.lastReadAt) activeDays.add(dayKey(item.lastReadTs));

    const sourceKey = item.siteName || item.siteDomain || "其他来源";
    const src = sourceCounts.get(sourceKey) || {
      name: sourceKey,
      domain: item.siteDomain || "",
      folder: item.folderName || "",
      count: 0,
      activeMs: 0
    };
    src.count += 1;
    src.activeMs += Math.max(0, Number(item.activeMs || 0));
    if (!src.folder && item.folderName) src.folder = item.folderName;
    sourceCounts.set(sourceKey, src);

    if (item.folderName) {
      const folder = folderCounts.get(item.folderName) || { name: item.folderName, count: 0 };
      folder.count += 1;
      folderCounts.set(item.folderName, folder);
    }
  }

  const scopedMarks = windowDays
    ? marksList.filter((mark) => parseTimestampMs(mark.createdAt) >= cutoffTs)
    : marksList;

  const topSources = [...sourceCounts.values()]
    .sort((a, b) => b.count - a.count || b.activeMs - a.activeMs)
    .slice(0, 6)
    .map((src) => ({
      name: src.name,
      domain: src.domain,
      folder: src.folder,
      count: src.count,
      activeMinutes: Math.round(src.activeMs / 60_000)
    }));

  const folderTotal = [...folderCounts.values()].reduce((sum, item) => sum + item.count, 0);
  const folderDistribution = [...folderCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map((item) => ({
      name: item.name,
      count: item.count,
      share: folderTotal > 0 ? Math.max(1, Math.round((item.count / folderTotal) * 100)) : 0
    }));

  return {
    articlesRead: scoped.length,
    archivedCount,
    marksCount: scopedMarks.length,
    activeReadingMs: totalActiveMs,
    activeReadingMinutes: Math.round(totalActiveMs / 60_000),
    activeDays: activeDays.size,
    uniqueSources: sourceCounts.size,
    topSources,
    folderDistribution,
    footprints: scoped.slice(0, 36).map(({ lastReadTs: _ts, ...item }) => ({
      ...item,
      activeMinutes: Math.round(item.activeMs / 60_000)
    }))
  };
}

function computeReadingRhythm(activeHours = [], activeDays30d = 0) {
  if (!Array.isArray(activeHours) || activeHours.length < 3) {
    return {
      dominantWindow: "",
      summary: activeDays30d > 0 ? `近 30 天里，有 ${activeDays30d} 天翻开过书页` : "慢慢读，记录会安静地留在这里"
    };
  }
  const buckets = [
    { label: "清晨", match: (h) => h >= 5 && h <= 8, count: 0 },
    { label: "上午", match: (h) => h >= 9 && h <= 11, count: 0 },
    { label: "午后", match: (h) => h >= 12 && h <= 17, count: 0 },
    { label: "傍晚", match: (h) => h >= 18 && h <= 21, count: 0 },
    { label: "夜间", match: (h) => h >= 22 || h <= 4, count: 0 }
  ];
  for (const hour of activeHours) {
    const hit = buckets.find((bucket) => bucket.match(hour));
    if (hit) hit.count += 1;
  }
  buckets.sort((a, b) => b.count - a.count);
  const top = buckets[0];
  const dominantWindow = top.count / activeHours.length >= 0.3 ? top.label : "";
  const summary = dominantWindow
    ? `近 30 天有 ${activeDays30d} 天在读，偏爱在${dominantWindow}翻开长文`
    : `近 30 天有 ${activeDays30d} 天在读，阅读时间分布得很从容`;
  return { dominantWindow, summary };
}

class ReadingInsightsService {
  constructor({ userDataPath, knowledgeDatabase, readingLoopStore, historyStore, siteStore } = {}) {
    this.userDataPath = userDataPath;
    this.filePath = path.join(userDataPath, "review-state.json");
    this.knowledgeDatabase = knowledgeDatabase;
    this.readingLoopStore = readingLoopStore;
    this.historyStore = historyStore;
    this.siteStore = siteStore;
    this.enqueue = createSerialQueue();
  }

  loadReviewState() {
    return this.enqueue(() => this.loadReviewStateUnlocked());
  }

  async loadReviewStateUnlocked() {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return this.recoverCorruptedState();
      }
      return {
        version: 1,
        cards: parsed.cards && typeof parsed.cards === "object" && !Array.isArray(parsed.cards) ? parsed.cards : {},
        reviewedDays: parsed.reviewedDays && typeof parsed.reviewedDays === "object" && !Array.isArray(parsed.reviewedDays) ? parsed.reviewedDays : {}
      };
    } catch (error) {
      if (error.code === "ENOENT") return createEmptyReviewState();
      if (error instanceof SyntaxError) return this.recoverCorruptedState();
      throw error;
    }
  }

  async recoverCorruptedState() {
    await backupCorruptedFile(this.filePath);
    const fresh = createEmptyReviewState();
    await writeJsonAtomic(this.filePath, fresh).catch(() => {});
    return fresh;
  }

  async mutateReviewState(mutator) {
    return this.enqueue(async () => {
      const current = await this.loadReviewStateUnlocked();
      const next = (await mutator(current)) || current;
      await writeJsonAtomic(this.filePath, next);
      return next;
    });
  }

  async submitReviewFeedback({ cardId, outcome }, { now = Date.now() } = {}) {
    const today = dayKey(now);
    const archivedArticles = this.knowledgeDatabase?.getInsightsDataset?.()?.articles || [];
    const { marksByUrl = {} } = (await this.readingLoopStore?.load?.()) || {};
    let updatedCard = null;
    await this.mutateReviewState((state) => {
      const card = buildRecallCards({ marksByUrl, archivedArticles, reviewState: state, now, onlyCardId: cardId }).recallCards[0];
      if (!card) return state;
      const next = structuredClone(state);
      updatedCard = advanceReviewCard(next.cards[cardId] || null, outcome, now);
      next.cards[cardId] = updatedCard;
      next.reviewedDays = next.reviewedDays || {};
      next.reviewedDays[today] = Number(next.reviewedDays[today] || 0) + 1;
      // Keep reviewedDays bounded to the last 90 days.
      const keys = Object.keys(next.reviewedDays).sort();
      if (keys.length > 90) {
        for (const stale of keys.slice(0, keys.length - 90)) {
          delete next.reviewedDays[stale];
        }
      }
      return next;
    });
    const insights = await this.getInsights({ now });
    return {
      ...insights,
      lastReview: updatedCard ? { cardId, outcome, schedule: updatedCard } : null
    };
  }

  async getInsights({ now = Date.now(), recallLimit = DEFAULT_RECALL_LIMIT } = {}) {
    const dataset = this.knowledgeDatabase?.getInsightsDataset?.() || { articles: [], sessions: [], shelf: [] };
    const loopState = (await this.readingLoopStore?.load?.()) || { marksByUrl: {} };
    const history = (await this.historyStore?.load?.()) || { openedArticles: [], readArticles: [] };
    const sites = (await this.siteStore?.listSites?.().catch?.(() => [])) || [];
    const reviewState = await this.loadReviewState();

    const articles = Array.isArray(dataset.articles) ? dataset.articles : [];
    const sessions = Array.isArray(dataset.sessions) ? dataset.sessions : [];
    const shelf = Array.isArray(dataset.shelf) ? dataset.shelf : [];
    const marksByUrl = loopState?.marksByUrl && typeof loopState.marksByUrl === "object" ? loopState.marksByUrl : {};

    let totalMarks = 0;
    const marksList = [];
    const markActivity = [];
    for (const marks of Object.values(marksByUrl)) {
      if (!Array.isArray(marks)) continue;
      for (const mark of marks) {
        if (!mark?.quote) continue;
        totalMarks += 1;
        marksList.push(mark);
        if (mark.createdAt) {
          markActivity.push({ timestamp: mark.createdAt, count: 1, words: 0 });
        }
      }
    }

    let totalWords = 0;
    let totalReadingMs = 0;
    const siteCounts = new Map();
    const categoryCounts = new Map();
    const activityEvents = [...markActivity];
    const activeHours = [];

    for (const article of articles) {
      const words = estimateWordCountFromArticle(article);
      totalWords += words;
      totalReadingMs += Number(article.activeReadingMs || 0);

      const siteName = cleanPublisherName(article.siteTitle || article.siteDomain || safeHostFromUrl(article.originalUrl), article.siteDomain || safeHostFromUrl(article.originalUrl));
      const siteItem = siteCounts.get(siteName) || { name: siteName, domain: article.siteDomain || "", count: 0, words: 0 };
      siteItem.count += 1;
      siteItem.words += words;
      siteCounts.set(siteName, siteItem);

      if (article.categoryName) {
        const catItem = categoryCounts.get(article.categorySlug || article.categoryName) || {
          slug: article.categorySlug || "",
          name: article.categoryName,
          count: 0
        };
        catItem.count += 1;
        categoryCounts.set(article.categorySlug || article.categoryName, catItem);
      }

      if (article.completedAt) {
        activityEvents.push({ timestamp: article.completedAt, count: 1, words });
        const hour = extractHourInTimeZone(article.completedAt);
        if (hour !== null) activeHours.push(hour);
      }
    }

    // Include substantial reading sessions (>= 20s) and history entries so daily activity feels responsive.
    for (const session of sessions) {
      const ts = session.lastSeenAt || session.startedAt;
      if (!ts) continue;
      if (Number(session.activeMs || 0) >= 20_000 || session.completedAt) {
        activityEvents.push({ timestamp: ts, count: 1, words: 0 });
        const hour = extractHourInTimeZone(ts);
        if (hour !== null) activeHours.push(hour);
      }
    }

    for (const entry of history.readArticles || []) {
      if (entry?.readAt) {
        activityEvents.push({ timestamp: entry.readAt, count: 1, words: 0 });
      }
    }

    const footprints = buildReadingFootprints({ articles, sessions, shelf, history, sites });
    const period7d = buildPeriodSummary(footprints, { marksList, now, windowDays: 7 });
    const period30d = buildPeriodSummary(footprints, { marksList, now, windowDays: 30 });
    const periodAll = buildPeriodSummary(footprints, { marksList, now, windowDays: null });
    const laterShelfCount = shelf.filter((item) => item.kind === "later").length;

    const streak = computeStreakAndHeatmap(activityEvents, { now, days: 30 });
    const activeDays30d = streak.heatmap30d.filter((cell) => cell.count > 0).length;
    const rhythm = computeReadingRhythm(activeHours, activeDays30d);

    const topSites = [...siteCounts.values()]
      .sort((a, b) => b.count - a.count || b.words - a.words)
      .slice(0, 6);
    const effectiveTopSites = topSites.length ? topSites : periodAll.topSources.map((s) => ({
      name: s.name,
      domain: s.domain,
      count: s.count,
      words: 0
    }));
    const topCategories = [...categoryCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    const bookEquivalent = computeBookEquivalent(totalWords);
    const persona = computeReadingPersona({
      totalFinished: articles.length,
      totalMarks,
      totalWords,
      topSites: effectiveTopSites,
      topCategories,
      activeHours,
      currentStreak: streak.currentStreak
    });
    const recall = buildRecallCards({
      marksByUrl,
      archivedArticles: articles,
      reviewState,
      now,
      limit: recallLimit
    });

    const enrichedBrowseCards = recall.browseCards.map((card) => ({
      ...card,
      siteTitle: cleanPublisherName(card.siteTitle, card.siteDomain)
    }));
    const enrichedRecallCards = recall.recallCards.map((card) => ({
      ...card,
      siteTitle: cleanPublisherName(card.siteTitle, card.siteDomain)
    }));

    const totalActiveReadingMs = Math.max(totalReadingMs, periodAll.activeReadingMs);

    return {
      generatedAt: new Date(now).toISOString(),
      streak: {
        currentStreak: streak.currentStreak,
        longestStreak: streak.longestStreak,
        readToday: streak.readToday,
        activeDaysTotal: streak.activeDaysTotal
      },
      heatmap30d: streak.heatmap30d,
      rhythm,
      milestones: {
        totalFinished: articles.length,
        totalArchived: articles.length,
        totalEngagedArticles: periodAll.articlesRead,
        totalMarks,
        laterShelfCount,
        uniqueSourcesCount: periodAll.uniqueSources,
        totalWords,
        totalReadingMinutes: Math.round(totalActiveReadingMs / 60_000),
        bookEquivalent
      },
      periods: {
        "7d": period7d,
        "30d": period30d,
        all: periodAll
      },
      topSites: effectiveTopSites,
      topCategories,
      persona,
      recallCards: enrichedRecallCards,
      browseCards: enrichedBrowseCards,
      recallSummary: {
        dueCount: recall.dueCount,
        totalPoolCount: recall.totalPoolCount,
        reviewedTodayCount: recall.reviewedTodayCount
      }
    };
  }
}

module.exports = {
  REVIEW_INTERVAL_DAYS,
  WALDEN_WORDS,
  ReadingInsightsService,
  advanceReviewCard,
  buildPeriodSummary,
  buildReadingFootprints,
  buildRecallCards,
  cleanPublisherName,
  computeBookEquivalent,
  computeReadingPersona,
  computeReadingRhythm,
  computeStreakAndHeatmap,
  estimateWordCount,
  estimateWordCountFromArticle,
  shiftDayKey
};
