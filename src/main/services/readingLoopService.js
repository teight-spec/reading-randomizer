const fs = require("node:fs/promises");
const path = require("node:path");
const { ReadingLoopStore } = require("./readingLoopStore");
const {
  acceptInvite,
  assignCurrent,
  buildInviteReason,
  estimateReadingMinutes,
  excludedUrls,
  isOnSkipCooldown,
  isUnfinished,
  markCrossed,
  recordSkip,
  setPendingInvite,
  startOpen
} = require("./readingLoopState");
const {
  addMarkToState,
  hasPendingBookmark,
  marksFor,
  pickBookmarkMark,
  resolvePendingBookmark,
  setPendingBookmark,
  shouldOfferBookmark
} = require("./readingMarks");

class ReadingLoopService {
  constructor({
    userDataPath,
    articlePrefetcher,
    articleCache,
    historyStore,
    knowledgeDatabase,
    extractReaderArticle,
    siteStore,
    logPath
  }) {
    this.store = new ReadingLoopStore(userDataPath);
    this.articlePrefetcher = articlePrefetcher;
    this.articleCache = articleCache;
    this.historyStore = historyStore;
    this.knowledgeDatabase = knowledgeDatabase;
    this.extractReaderArticle = extractReaderArticle;
    this.siteStore = siteStore;
    this.logPath = logPath || process.env.SUIYUE_LOOP_LOG_FILE || (userDataPath ? path.join(userDataPath, "reading-loop.log") : defaultLogPath());
  }

  async getState() {
    return this.store.load();
  }

  async open() {
    let opened;
    await this.store.mutate((loaded) => {
      opened = startOpen(loaded, Date.now());
      return { state: opened.state };
    });
    let state = opened.state;

    if (opened.decision === "resume") {
      const payload = await this.loadArticle(state.current.articleUrl, { resume: true });
      await this.log("open_resume", {
        articleUrl: state.current.articleUrl,
        openId: state.session?.openId
      });
      return this.wrap("resume", await this.withConfiguredSources(payload), state);
    }

    if (opened.decision === "pendingBookmark") {
      const url = state.pendingBookmark.articleUrl || state.current?.articleUrl;
      const payload = await this.loadArticle(url, { resume: true });
      await this.log("open_bookmark", { articleUrl: url });
      return this.wrap("bookmark", await this.withConfiguredSources(payload), state, { bookmark: state.pendingBookmark });
    }

    if (opened.decision === "pendingInvite") {
      const payload = await this.loadArticle(state.pendingInvite.articleUrl, { resume: false });
      const inviteReason = state.pendingInvite.inviteReason || this.reasonFor(payload);
      await this.log("open_pending_invite", {
        articleUrl: state.pendingInvite.articleUrl,
        openId: state.session?.openId
      });
      return this.wrap("invite", await this.withConfiguredSources(payload), state, { inviteKind: "nextAfterCross", inviteReason });
    }

    state = await this.maybeAdoptLegacySeat(state);
    if (isUnfinished(state)) {
      const payload = await this.loadArticle(state.current.articleUrl, { resume: true });
      await this.log("open_resume_legacy", {
        articleUrl: state.current.articleUrl,
        openId: state.session?.openId
      });
      return this.wrap("resume", await this.withConfiguredSources(payload), state);
    }

    return this.pickAndInvite(state, { inviteKind: "opening" });
  }

  async _recoverSkipFromEndedSession(current) {
    const exclude = excludedUrls(current, Date.now());
    const picked = await this.pickNext(exclude);
    if (!isReadablePickup(picked)) {
      await this.log("skip_replace_failed", {
        skippedUrl: null,
        readerError: picked?.readerError || null
      });
      return this.wrap("skipFailed", await this.withConfiguredSources(picked), current, { keptCurrent: false });
    }
    let assigned;
    await this.store.mutate((latest) => {
      const reopened = startOpen(latest, Date.now()).state;
      assigned = assignCurrent(reopened, this.metaFromPayload(picked), {
        via: "replace",
        enteredBody: true
      });
      return { state: assigned };
    });
    await this.markCurrentOpened(picked);
    await this.log("skip_replace", { articleUrl: picked.article.url, recoveredFromEnded: true });
    return this.wrap("replace", await this.withConfiguredSources(picked), assigned);
  }

  async skip() {
    const current = await this.store.load();
    const preview = recordSkip(current, Date.now());
    if (preview.decision === "noop") {
      if (current.session?.ended && !isUnfinished(current)) {
        return this._recoverSkipFromEndedSession(current);
      }
      await this.log("skip_noop", {
        ended: Boolean(current.session?.ended),
        reason: preview.reason || null
      });
      return this.wrap("noop", await this.withConfiguredSources({
        readerError: "No unfinished article to skip"
      }), current);
    }

    const exclude = excludedUrls(current, Date.now());
    if (current.current?.articleUrl) exclude.push(current.current.articleUrl);
    const picked = await this.pickNext(exclude);
    if (!isReadablePickup(picked)) {
      await this.log("skip_replace_failed", {
        skippedUrl: current.current?.articleUrl,
        readerError: picked?.readerError || null
      });
      return this.wrap("skipFailed", await this.withConfiguredSources(picked), current, { keptCurrent: true });
    }

    if (preview.skippedUrl) {
      await this.historyStore?.unmarkOpened?.(preview.skippedUrl);
    }
    let assigned;
    await this.store.mutate((latest) => {
      const latestSkip = recordSkip(latest, Date.now());
      assigned = assignCurrent(latestSkip.state, this.metaFromPayload(picked), {
        via: "replace",
        enteredBody: true
      });
      return { state: assigned };
    });
    await this.markCurrentOpened(picked);
    await this.log("skip_replace", { articleUrl: picked.article.url });
    return this.wrap("replace", await this.withConfiguredSources(picked), assigned);
  }

  async _resolveEarlyCross(earlyResult) {
    if (earlyResult.pendingInvite?.articleUrl) {
      const payload = await this.loadArticle(earlyResult.pendingInvite.articleUrl, { resume: false });
      const inviteReason = earlyResult.pendingInvite.inviteReason || this.reasonFor(payload);
      return this.wrap("invite", await this.withConfiguredSources(payload), earlyResult, {
        inviteKind: "nextAfterCross",
        inviteReason
      });
    }
    await this.log("cross_noop", {});
    return this.wrap("noop", await this.withConfiguredSources({}), earlyResult);
  }

  async cross(progress = {}) {
    let crossed = null;
    let earlyResult = null;
    await this.store.mutate((latest) => {
      if (!isUnfinished(latest)) {
        earlyResult = latest;
        return { state: latest };
      }
      crossed = markCrossed(latest, Date.now());
      return { state: crossed };
    });
    if (earlyResult) {
      return this._resolveEarlyCross(earlyResult);
    }

    const snapshot = await this.persistCrossedSnapshot(crossed, progress);
    await this.log("cross", {
      articleUrl: crossed.current?.articleUrl,
      snapshotSaved: Boolean(snapshot?.snapshotSaved)
    });
    const invited = await this.pickAndInvite(crossed, { inviteKind: "nextAfterCross", excludeCurrent: true });
    const articleUrl = crossed.current?.articleUrl;
    const marks = marksFor(invited.loop || crossed, articleUrl);
    if (!shouldOfferBookmark({
      isResume: false,
      hasCrossed: true,
      alreadyResolved: false,
      marks,
      articleUrl
    })) {
      return { ...invited, snapshot };
    }
    let withBookmark;
    await this.store.mutate((latest) => {
      const latestMarks = marksFor(latest, articleUrl);
      withBookmark = setPendingBookmark(latest, pickBookmarkMark(latestMarks.length ? latestMarks : marks), articleUrl);
      return { state: withBookmark };
    });
    await this.log("cross_bookmark", { hasNote: Boolean(withBookmark.pendingBookmark?.note) });
    return this.wrap("bookmark", {}, withBookmark, { bookmark: withBookmark.pendingBookmark, snapshot });
  }

  async saveMark(payload = {}) {
    let result;
    let articleUrl;
    await this.store.mutate((current) => {
      articleUrl = payload.articleUrl || current.current?.articleUrl;
      result = addMarkToState(current, articleUrl, payload, Date.now());
      return { state: result.state };
    });
    await this.log("save_mark", { articleUrl, hasNote: Boolean(result.mark?.note) });
    return {
      mark: result.mark,
      marks: marksFor(result.state, articleUrl),
      loop: result.state
    };
  }

  async resolveBookmark(payload = {}) {
    let next;
    await this.store.mutate((current) => {
      next = resolvePendingBookmark(current);
      return { state: next };
    });
    await this.log("bookmark_resolved", { action: payload.action || "dismiss" });
    if (next.pendingInvite?.articleUrl) {
      const article = await this.loadArticle(next.pendingInvite.articleUrl, { resume: false });
      const inviteReason = next.pendingInvite.inviteReason || this.reasonFor(article);
      return this.wrap("invite", await this.withConfiguredSources(article), next, { inviteKind: "nextAfterCross", inviteReason });
    }
    return this.wrap("emptyAfterCross", await this.withConfiguredSources({}), next);
  }

  async openSite(site) {
    if (!site || !this.articlePrefetcher?.prepareForSite) {
      return this.withConfiguredSources({ site: null, article: null, readerArticle: null, readerError: "No valid article found for this site" });
    }
    const picked = await this.articlePrefetcher.prepareForSite(site);
    if (!isReadablePickup(picked)) {
      return this.withConfiguredSources(picked || { site, article: null, readerArticle: null, readerError: "No valid article found for this site" });
    }
    let assigned;
    await this.store.mutate((latest) => {
      const base = latest?.session?.ended ? startOpen(latest, Date.now()).state : latest;
      assigned = assignCurrent(base, this.metaFromPayload(picked), {
        via: "site",
        enteredBody: true
      });
      return { state: assigned };
    });
    await this.markCurrentOpened(picked);
    await this.log("open_site", { siteId: site.id, articleUrl: picked.article.url });
    return {
      ...(await this.withConfiguredSources(picked)),
      marks: marksFor(assigned, picked.article.url),
      loop: assigned
    };
  }

  async accept() {
    let accepted;
    await this.store.mutate((current) => {
      accepted = acceptInvite(current, Date.now());
      return { state: accepted };
    });
    const url = accepted.current?.articleUrl;
    const payload = url ? await this.loadArticle(url, { resume: accepted.current?.via === "resume" }) : {
      site: null,
      article: null,
      readerArticle: null
    };
    await this.markCurrentOpened(payload);
    await this.log("accept_invite", { articleUrl: url, via: accepted.current?.via });
    return this.wrap("reading", await this.withConfiguredSources(payload), accepted);
  }

  async maybeAdoptLegacySeat(state) {
    if (isUnfinished(state) || state.pendingInvite?.articleUrl) return state;
    const seat = this.knowledgeDatabase?.getLatestReadingSeat?.();
    if (!seat?.articleUrl || seat.completedAt) return state;
    if (isOnSkipCooldown(state, seat.articleUrl)) {
      await this.log("adopt_legacy_seat_skipped", { articleUrl: seat.articleUrl });
      return state;
    }
    let adopted;
    await this.store.mutate((latest) => {
      if (isUnfinished(latest) || latest.pendingInvite?.articleUrl) {
        adopted = latest;
        return { state: latest };
      }
      adopted = assignCurrent(latest, {
        articleUrl: seat.articleUrl,
        articleTitle: seat.articleTitle,
        siteId: seat.siteId,
        siteTitle: seat.siteTitle,
        siteDomain: seat.siteDomain
      }, { via: "resume", enteredBody: true });
      return { state: adopted };
    });
    await this.log("adopt_legacy_seat", { articleUrl: seat.articleUrl });
    return adopted;
  }

  async pickAndInvite(state, { inviteKind, excludeCurrent = false } = {}) {
    const exclude = excludedUrls(state, Date.now());
    if (excludeCurrent && state.current?.articleUrl) exclude.push(state.current.articleUrl);
    const picked = await this.pickNext(exclude);
    if (!picked.article) {
      await this.log("invite_empty", { inviteKind });
      return this.wrap(
        inviteKind === "nextAfterCross" ? "emptyAfterCross" : "empty",
        await this.withConfiguredSources(picked),
        state
      );
    }
    const inviteReason = this.reasonFor(picked);
    const meta = { ...this.metaFromPayload(picked), inviteReason };
    let nextState;
    await this.store.mutate((latest) => {
      nextState = inviteKind === "nextAfterCross"
        ? setPendingInvite(latest, meta)
        : assignCurrent(latest, meta, { via: "invite", enteredBody: false });
      return { state: nextState };
    });
    await this.log("invite", { inviteKind, articleUrl: picked.article.url });
    return this.wrap("invite", await this.withConfiguredSources(picked), nextState, { inviteKind, inviteReason });
  }

  async pickNext(exclude) {
    if (!this.articlePrefetcher?.consume) {
      return {
        site: null,
        article: null,
        readerArticle: null,
        readerError: "Article picker is not ready",
        skippedSites: []
      };
    }
    return this.articlePrefetcher.consume({ excludeUrls: exclude });
  }

  async loadArticle(articleUrl, { resume = false } = {}) {
    const cached = await this.articleCache?.getArticle?.(articleUrl);
    const position = this.knowledgeDatabase?.getReadingPosition?.(articleUrl) || null;
    let readerArticle = cached?.readerArticle || null;
    let readerError = null;
    if (!readerArticle && this.extractReaderArticle) {
      try {
        readerArticle = await this.extractReaderArticle(articleUrl);
      } catch (error) {
        readerError = error.message;
      }
    }
    const site = cached?.site || {
      id: position?.siteId || "",
      title: position?.siteTitle || position?.siteDomain || "已保存的文章",
      domain: position?.siteDomain || "",
      url: articleUrl
    };
    const article = {
      ...(cached?.article || {}),
      title: readerArticle?.title || position?.articleTitle || cached?.article?.title || articleUrl,
      url: articleUrl,
      source: cached?.article?.source || "saved"
    };
    return {
      site,
      article,
      readerArticle,
      readerError,
      resume: resume ? position : null,
      unavailable: !readerArticle
    };
  }

  metaFromPayload(payload) {
    return {
      articleUrl: payload.article?.url || "",
      articleTitle: payload.readerArticle?.title || payload.article?.title || "",
      siteId: payload.site?.id || "",
      siteTitle: payload.site?.title || "",
      siteDomain: payload.site?.domain || "",
      source: payload.article?.source || ""
    };
  }

  reasonFor(payload) {
    const recent = this.recentShelfArticle();
    return buildInviteReason({
      siteTitle: payload.site?.title,
      siteDomain: payload.site?.domain,
      readingMinutes: estimateReadingMinutes(payload.readerArticle?.textContent || ""),
      recentTitle: recent?.articleTitle || "",
      sameSource: Boolean(
        recent &&
        payload.site &&
        (recent.siteId && recent.siteId === payload.site.id ||
          recent.siteDomain && recent.siteDomain === payload.site.domain)
      )
    });
  }

  recentShelfArticle() {
    const recent = this.knowledgeDatabase?.listShelf?.("recent", 5) || [];
    return recent[0] || null;
  }

  async persistCrossedSnapshot(loop, progress = {}) {
    const articleUrl = loop?.current?.articleUrl;
    if (!articleUrl || !this.knowledgeDatabase?.archiveCrossedReading) return null;
    try {
      const cached = await this.articleCache?.getArticle?.(articleUrl) || null;
      const position = this.knowledgeDatabase.getReadingPosition?.(articleUrl) || null;
      const maxScrollDepth = Math.max(
        Number(progress?.maxScrollDepth) || 0,
        Number(position?.maxScrollDepth) || 0,
        Number(progress?.progressPercent || position?.progressPercent || 0) / 100
      );
      const progressPercent = Math.max(
        Number(progress?.progressPercent) || 0,
        Number(position?.progressPercent) || 0,
        Math.round(maxScrollDepth * 100)
      );
      return this.knowledgeDatabase.archiveCrossedReading({
        cachedItem: cached || {
          site: {
            id: loop.current?.siteId || "",
            title: loop.current?.siteTitle || "",
            domain: loop.current?.siteDomain || ""
          },
          article: {
            url: articleUrl,
            title: loop.current?.articleTitle || articleUrl
          },
          readerArticle: null
        },
        progress: {
          articleUrl,
          articleTitle: loop.current?.articleTitle || articleUrl,
          siteId: loop.current?.siteId || progress?.siteId || position?.siteId || "",
          siteTitle: loop.current?.siteTitle || progress?.siteTitle || position?.siteTitle || "",
          siteDomain: loop.current?.siteDomain || progress?.siteDomain || position?.siteDomain || "",
          progressPercent,
          maxScrollDepth,
          activeMs: Math.max(Number(progress?.activeMs) || 0, Number(position?.activeMs) || 0)
        },
        crossedAt: Date.parse(loop.current?.crossedAt) || Date.now()
      });
    } catch (error) {
      await this.log("cross_snapshot_failed", { message: error.message || String(error) });
      return {
        snapshotSaved: false,
        offlineReadable: false,
        knowledgeStatus: "content_missing",
        contentLabel: "正文未保存",
        error: error.message || String(error)
      };
    }
  }

  wrap(mode, payload, loop, extras = {}) {
    const sites = extras.sites || payload?.sites || [];
    const hasConfiguredSources = extras.hasConfiguredSources ?? payload?.hasConfiguredSources ?? sites.length > 0;
    return {
      mode,
      site: payload?.site || null,
      article: payload?.article || null,
      readerArticle: payload?.readerArticle || null,
      readerError: payload?.readerError || null,
      resume: payload?.resume || null,
      skippedSites: payload?.skippedSites || [],
      unavailable: payload?.unavailable || false,
      sites,
      hasConfiguredSources: Boolean(hasConfiguredSources),
      configuredSiteCount: extras.configuredSiteCount ?? payload?.configuredSiteCount ?? sites.length,
      marks: marksFor(loop, payload?.article?.url || loop?.current?.articleUrl || extras.bookmark?.articleUrl),
      loop,
      ...extras
    };
  }

  async listConfiguredSites() {
    const store = this.siteStore || this.articlePrefetcher?.siteStore;
    if (!store?.listSites) return [];
    const sites = await store.listSites();
    return Array.isArray(sites) ? sites : [];
  }

  async withConfiguredSources(payload = {}) {
    const listed = await this.listConfiguredSites();
    const sites = (Array.isArray(payload?.sites) && payload.sites.length) ? payload.sites : listed;
    return {
      ...payload,
      sites,
      hasConfiguredSources: sites.length > 0 || listed.length > 0,
      configuredSiteCount: Math.max(sites.length, listed.length)
    };
  }

  async markCurrentOpened(payload) {
    if (!payload?.site || !payload?.article?.url) return;
    if (this.articlePrefetcher?.recordServed) {
      await this.articlePrefetcher.recordServed(payload.site, payload.article);
      return;
    }
    await this.historyStore?.markSiteVisited?.(payload.site);
    await this.historyStore?.markOpened?.(payload.site, payload.article);
  }

  async log(event, payload = {}) {
    const line = `${new Date().toISOString()} ${event} ${JSON.stringify(redactLogPayload(payload))}\n`;
    try {
      await fs.appendFile(this.logPath, line, "utf8");
    } catch {
      // Logging must never break the reading loop.
    }
    return line;
  }
}


function isReadablePickup(picked) {
  return Boolean(picked?.article?.url && picked?.site && picked?.readerArticle);
}

function redactUrl(value) {

  try {
    const url = new URL(String(value || ""));
    return `${url.protocol}//${url.host}/…`;
  } catch {
    return "(url)";
  }
}

function redactLogPayload(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const next = { ...payload };
  for (const key of Object.keys(next)) {
    if (/url/i.test(key) && typeof next[key] === "string") next[key] = redactUrl(next[key]);
  }
  return next;
}

function defaultLogPath() {

  return process.env.SUIYUE_LOOP_LOG_FILE || "/tmp/rr-pr1-isolated-loop.log";
}

module.exports = {
  ReadingLoopService,
  defaultLogPath,
  loopLogPath: path
};
