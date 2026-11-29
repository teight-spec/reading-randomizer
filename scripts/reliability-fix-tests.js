module.exports = function registerReliabilityFixTests({ test, fs, path, assert, os }) {
  const {
    assignCurrent,
    createState,
    recordSkip,
    startOpen,
    isUnfinished
  } = require("../src/main/services/readingLoopState");
  const { ReadingLoopService } = require("../src/main/services/readingLoopService");
  const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
  const { HistoryStore, urlsWithinOpenedCooldown } = require("../src/main/services/historyStore");
  const { ArticlePrefetcher } = require("../src/main/services/articlePrefetcher");
  const { closeKnowledgeOnQuit } = require("../src/main/services/closeKnowledgeOnQuit");
  const {
    resolveRestoreTarget,
    resolveRestoreTargetFromResume
  } = require("../src/renderer/readingAnchor");
  const {
    classifyNextReadingOutcome,
    decideLoopPickupView,
    MESSAGES
  } = require("../src/renderer/nextReadingSession");
  const knowledgeCopy = require("../src/renderer/knowledgeCopy");

  const articleA = {
    articleUrl: "https://example.com/a",
    articleTitle: "Article A",
    siteId: "atlantic",
    siteTitle: "The Atlantic",
    siteDomain: "theatlantic.com"
  };
  const articleB = {
    articleUrl: "https://example.com/b",
    articleTitle: "Article B",
    siteId: "economist",
    siteTitle: "The Economist",
    siteDomain: "economist.com"
  };

  function payloadFor(meta, extras = {}) {
    return {
      site: {
        id: meta.siteId,
        title: meta.siteTitle,
        domain: meta.siteDomain,
        url: `https://${meta.siteDomain}/`
      },
      article: { title: meta.articleTitle, url: meta.articleUrl, source: meta.siteTitle },
      readerArticle: {
        title: meta.articleTitle,
        url: meta.articleUrl,
        content: extras.content || `<p>${meta.articleTitle} body</p>`,
        textContent: extras.textContent || `${meta.articleTitle} body `.repeat(80)
      },
      readerError: null,
      skippedSites: extras.skippedSites || [],
      sites: extras.sites
    };
  }

  function makeService({ dir, queue, knowledgeDatabase, historyStore, siteStore, consumeCalls, opened }) {
    const marked = opened || [];
    return new ReadingLoopService({
      userDataPath: dir,
      historyStore: historyStore || {
        async unmarkOpened() {},
        async markOpened(site, article) {
          marked.push(article.url);
        },
        async markSiteVisited() {}
      },
      siteStore: siteStore || {
        async listSites() {
          return [{ id: "atlantic", title: "The Atlantic" }];
        }
      },
      articlePrefetcher: {
        async consume({ excludeUrls = [] } = {}) {
          if (consumeCalls) consumeCalls.push([...excludeUrls]);
          const next = queue.find((item) => !excludeUrls.includes(item.article.url));
          if (next) queue.splice(queue.indexOf(next), 1);
          return next || {
            site: null,
            article: null,
            readerArticle: null,
            readerError: "No valid article passed extraction filters",
            skippedSites: [],
            sites: [{ id: "atlantic" }]
          };
        }
      },
      articleCache: {
        async getArticle(url) {
          return payloadFor(
            [articleA, articleB].find((item) => item.articleUrl === url) || articleA
          );
        }
      },
      knowledgeDatabase: knowledgeDatabase || {
        getReadingPosition() {
          return { progressPercent: 42, maxScrollDepth: 0.42, activeMs: 12000, anchor: { kind: "percentage", progressPercent: 42 } };
        },
        listShelf() {
          return [];
        }
      },
      logPath: path.join(dir, "loop.log")
    });
  }

  test("restore helper passes the saved anchor as the second argument, not as a layout field", () => {
    const layout = {
      paragraphs: [
        { top: 0, height: 200, textLength: 80 },
        { top: 200, height: 400, textLength: 120 },
        { top: 600, height: 400, textLength: 100 }
      ],
      scrollHeight: 2000,
      clientHeight: 800
    };
    const resume = {
      anchor: {
        kind: "paragraph",
        paragraphIndex: 2,
        charOffset: 50,
        paragraphCount: 3,
        progressPercent: 47
      }
    };
    const expected = resolveRestoreTarget(layout, resume.anchor);
    const viaHelper = resolveRestoreTargetFromResume(layout, resume);
    const buggyCall = resolveRestoreTarget({ ...layout, anchor: resume.anchor });
    assert.equal(expected.mode, "paragraph");
    assert.equal(viaHelper.scrollTop, expected.scrollTop);
    assert.equal(viaHelper.paragraphIndex, 2);
    assert.ok(expected.scrollTop > 600);
    assert.equal(buggyCall.mode, "percentage");
    assert.equal(buggyCall.scrollTop, 0);
    assert.notEqual(viaHelper.scrollTop, buggyCall.scrollTop);
  });

  test("skipFailed and empty-pool results with configured sources are not classified as no_sources", () => {
    const emptyPool = classifyNextReadingOutcome({
      result: {
        mode: "skipFailed",
        site: null,
        article: null,
        readerArticle: null,
        readerError: "No valid article passed extraction filters",
        sites: [{ id: "s1" }],
        hasConfiguredSources: true
      }
    });
    assert.equal(emptyPool.kind, "unavailable");
    assert.match(emptyPool.message, /暂时没有合适的文章|超时/);
    assert.doesNotMatch(emptyPool.message, /导入书签/);

    const missingSitesFlag = classifyNextReadingOutcome({
      result: {
        mode: "empty",
        site: null,
        article: null,
        readerArticle: null,
        readerError: "No valid article passed extraction filters",
        sites: [],
        hasConfiguredSources: true,
        configuredSiteCount: 2
      }
    });
    assert.equal(missingSitesFlag.kind, "unavailable");
    assert.doesNotMatch(missingSitesFlag.message, /导入书签/);

    const skipView = decideLoopPickupView({
      mode: "skipFailed",
      keptCurrent: true,
      site: null,
      article: null,
      readerArticle: null,
      readerError: "No valid article passed extraction filters",
      hasConfiguredSources: true,
      configuredSiteCount: 1
    }, { hasCurrentArticle: true, action: "skip" });
    assert.equal(skipView.showImportGuide, false);
    assert.equal(skipView.keepCurrent, true);
    assert.equal(skipView.notice.kind, "unavailable");
    assert.doesNotMatch(skipView.notice.message, /导入书签/);

    const emptyOpen = decideLoopPickupView({
      mode: "empty",
      site: null,
      article: null,
      readerArticle: null,
      readerError: "No valid article passed extraction filters",
      hasConfiguredSources: true,
      configuredSiteCount: 1
    }, { hasCurrentArticle: false, action: "open" });
    assert.equal(emptyOpen.showImportGuide, false);
    assert.doesNotMatch(emptyOpen.notice.message, /导入书签/);

    const trulyNone = decideLoopPickupView({
      mode: "empty",
      site: null,
      article: null,
      readerArticle: null,
      readerError: "No reading sources yet.",
      sites: [],
      hasConfiguredSources: false,
      configuredSiteCount: 0
    }, { hasCurrentArticle: false, action: "open" });
    assert.equal(trulyNone.showImportGuide, true);
    assert.equal(trulyNone.notice.message, MESSAGES.no_sources);
  });

  test("prefetch prepareNext and start do not mark a candidate opened until it is accepted", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rr-fix-prefetch-"));
    const site = { id: "local", title: "Local", url: "https://example.com/", domain: "example.com" };
    const article = { title: "Only One", url: "https://example.com/articles/only.html" };
    const store = new HistoryStore(dir);
    const marked = [];
    const original = store.markOpened.bind(store);
    store.markOpened = async (s, a, now) => {
      marked.push(a.url);
      return original(s, a, now);
    };
    const readerArticle = { title: article.title, content: "<p>hello</p>".repeat(20), textContent: "hello ".repeat(80) };
    const prefetcher = new ArticlePrefetcher({
      historyStore: store,
      siteStore: { async listActiveSites() { return [site]; } },
      articleCache: {
        async getAnyReady() {
          return { site, article, readerArticle };
        },
        async getArticle() {
          return { site, article, readerArticle };
        }
      },
      extractReaderArticle: async () => readerArticle
    });

    await prefetcher.start();
    assert.deepEqual(marked, []);
    const first = await prefetcher.consume({ excludeUrls: ["https://example.com/skipped"] });
    assert.equal(first.article.url, article.url);
    assert.deepEqual(marked, []);
    const historyAfterPrepare = await store.load();
    assert.equal(
      urlsWithinOpenedCooldown(historyAfterPrepare.openedArticles, Date.now()).includes(article.url),
      false
    );

    const second = await prefetcher.consume({ excludeUrls: ["https://example.com/skipped"] });
    assert.equal(second.article.url, article.url);
    assert.deepEqual(marked, []);

    await prefetcher.recordServed(site, article);
    const historyAfterOpen = await store.load();
    assert.equal(
      urlsWithinOpenedCooldown(historyAfterOpen.openedArticles, Date.now()).includes(article.url),
      true
    );
  });

  test("loop wrap includes configured sources, and accept is what marks the article opened", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rr-fix-accept-opened-"));
    const opened = [];
    const queue = [payloadFor(articleA, { sites: [{ id: "atlantic" }] })];
    const service = makeService({ dir, queue, opened });
    const invited = await service.open();
    assert.equal(invited.mode, "invite");
    assert.equal(invited.hasConfiguredSources, true);
    assert.ok(invited.sites.length > 0);
    assert.deepEqual(opened, []);
    await service.accept();
    assert.deepEqual(opened, [articleA.articleUrl]);
  });

  test("opening after 先到这里 saves a fresh session so the first skip works", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rr-fix-session-"));
    const { ReadingLoopStore } = require("../src/main/services/readingLoopStore");
    const store = new ReadingLoopStore(dir);
    await store.save({
      version: 1,
      current: null,
      pendingInvite: null,
      pendingBookmark: null,
      marksByUrl: {},
      skipped: [{ articleUrl: articleA.articleUrl, articleTitle: articleA.articleTitle, skippedAt: "2026-11-29T05:06:02.938Z", dayKey: "2026-11-29" }],
      session: { openId: "open-old", openedAt: "2026-11-29T05:06:01.771Z", skipCount: 2, ended: true }
    });
    const queue = [payloadFor(articleB, { sites: [{ id: "economist" }] })];
    const service = makeService({ dir, queue });
    const invited = await service.open();
    assert.equal(invited.mode, "invite");
    assert.equal(invited.loop.session.ended, false);
    assert.notEqual(invited.loop.session.openId, "open-old");
    assert.equal(invited.loop.session.skipCount, 0);
    const saved = await service.getState();
    assert.equal(saved.session.ended, false);
    assert.equal(saved.session.skipCount, 0);

    await service.accept();
    const skipped = await service.skip();
    assert.notEqual(skipped.mode, "noop");
    assert.ok(skipped.mode === "end" || skipped.mode === "replace" || skipped.mode === "skipFailed");
    if (skipped.mode === "end") {
      assert.equal(skipped.loop.skipped.some((item) => item.articleUrl === articleB.articleUrl), true);
    }
  });

  test("a stale ended session with an unfinished article does not no-op skip, and a true no-op is visible", () => {
    const now = Date.parse("2026-11-29T14:00:00+09:00");
    const unfinished = assignCurrent(createState(), articleA, { via: "invite", now, enteredBody: true });
    unfinished.session = { openId: "open-old", openedAt: "2026-11-29T05:06:01.771Z", skipCount: 2, ended: true };
    const skipped = recordSkip(unfinished, now);
    assert.equal(skipped.decision, "replace");
    assert.equal(isUnfinished(skipped.state), false);
    assert.equal(skipped.skippedUrl, articleA.articleUrl);
    assert.equal(skipped.state.session.ended, false);
    assert.equal(skipped.state.session.skipCount, 1);

    const empty = recordSkip(createState(), now);
    assert.equal(empty.decision, "noop");
    const view = decideLoopPickupView({ mode: "noop", loop: empty.state }, { hasCurrentArticle: false, action: "skip" });
    assert.equal(view.showImportGuide, false);
    assert.equal(Boolean(view.notice && view.notice.message), true);
  });

  test("knowledge empty copy follows the crossing rule and does not mention the old three-minute threshold", async () => {
    assert.equal(knowledgeCopy.emptyTitle, "完成的阅读会出现在这里。");
    assert.match(knowledgeCopy.emptyBody, /过线|收口/);
    assert.doesNotMatch(knowledgeCopy.emptyBody, /三分钟|180|0\.9/);
    const html = await fs.readFile(path.join(__dirname, "../src/renderer/index.html"), "utf8");
    const ui = await fs.readFile(path.join(__dirname, "../src/renderer/knowledgeUi.js"), "utf8");
    assert.match(html, /滑到文末并在收口上继续向前，过线后才会收录/);
    assert.doesNotMatch(html, /三分钟/);
    assert.match(ui, /KnowledgeCopy/);
    assert.doesNotMatch(ui, /三分钟/);
  });

  test("crossing archives the real scroll depth from the session, not 0%", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rr-fix-depth-"));
    const database = new KnowledgeDatabase(dir);
    const cachedItem = payloadFor(articleA, {
      content: "<p>Keep this text.</p>".repeat(8),
      textContent: "Keep this text. ".repeat(40)
    });
    database.recordProgress({
      sessionId: "session-depth-1",
      articleUrl: articleA.articleUrl,
      articleTitle: articleA.articleTitle,
      siteId: articleA.siteId,
      siteTitle: articleA.siteTitle,
      siteDomain: articleA.siteDomain,
      startedAt: new Date().toISOString(),
      activeMs: 20000,
      maxScrollDepth: 0.91,
      bottomDwellMs: 1000,
      progressPercent: 88,
      anchor: { kind: "percentage", progressPercent: 88 }
    }, cachedItem);
    const position = database.getReadingPosition(articleA.articleUrl);
    assert.ok(position.maxScrollDepth >= 0.91);
    assert.ok(position.progressPercent >= 88);

    const queue = [payloadFor(articleA), payloadFor(articleB)];
    const service = makeService({ dir, queue, knowledgeDatabase: database });
    await service.open();
    await service.accept();
    const afterCross = await service.cross();
    assert.equal(afterCross.snapshot.snapshotSaved, true);
    const stored = database.getArticle(afterCross.snapshot.articleId);
    assert.ok(Number(stored.maxScrollDepth) >= 0.91, `expected depth >= 0.91, got ${stored.maxScrollDepth}`);
    database.close();
  });

  test("progress flush finishes before the knowledge database closes, and a hung flush still closes after timeout", async () => {
    const events = [];
    const first = await closeKnowledgeOnQuit({
      timeoutMs: 200,
      flush: async () => {
        events.push("flush-start");
        await new Promise((resolve) => setTimeout(resolve, 20));
        events.push("flush-done");
      },
      close: async () => {
        events.push("close");
      }
    });
    assert.equal(first.flushed, true);
    assert.deepEqual(events, ["flush-start", "flush-done", "close"]);

    const hung = [];
    const started = Date.now();
    const second = await closeKnowledgeOnQuit({
      timeoutMs: 50,
      flush: () => new Promise(() => {
        hung.push("flush-hangs");
      }),
      close: () => {
        hung.push("close");
      }
    });
    assert.equal(second.flushed, false);
    assert.equal(second.flushError && /progress-flush-timeout/.test(second.flushError.message), true);
    assert.ok(Date.now() - started < 500);
    assert.ok(hung.includes("close"));

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rr-fix-closed-db-"));
    const database = new KnowledgeDatabase(dir);
    database.recordProgress({
      sessionId: "session-close-1",
      articleUrl: articleA.articleUrl,
      articleTitle: articleA.articleTitle,
      siteId: articleA.siteId,
      startedAt: new Date().toISOString(),
      activeMs: 10,
      maxScrollDepth: 0.2,
      progressPercent: 20
    }, payloadFor(articleA));
    database.close();
    const ignored = database.recordProgress({
      sessionId: "session-close-1",
      articleUrl: articleA.articleUrl,
      articleTitle: articleA.articleTitle,
      siteId: articleA.siteId,
      startedAt: new Date().toISOString(),
      activeMs: 20,
      maxScrollDepth: 0.3,
      progressPercent: 30
    }, payloadFor(articleA));
    assert.equal(ignored.ignored, true);
    assert.equal(ignored.reason, "closed");
  });
};
