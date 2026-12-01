module.exports = function registerAuditFixesTests({ test, fs, path, assert, os }) {
  test("feedDiscovery discovers alternate and fallback feeds on clean responses without anti-bot", async () => {
    const http = require("node:http");
    const server = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end('<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head><body>Hello</body></html>');
        return;
      }
      if (req.url === "/fallback-site" || req.url === "/fallback-site/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body>No alternate link</body></html>");
        return;
      }
      if (req.url === "/feed") {
        res.writeHead(200, { "Content-Type": "application/rss+xml" });
        res.end("<rss><channel><item><title>Story</title><link>https://example.com/story</link></item></channel></rss>");
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const { discoverFeeds, DiscoveryStatus } = require("../src/main/services/feedDiscovery");
      const withAlternate = await discoverFeeds(`http://127.0.0.1:${port}/`);
      assert.equal(withAlternate.status, DiscoveryStatus.FOUND);
      assert.deepEqual(withAlternate.feeds, [`http://127.0.0.1:${port}/rss.xml`]);

      const { discoverFeeds: discoverFresh } = require("../src/main/services/feedDiscovery");
      const fallbackOnly = await discoverFresh(`http://127.0.0.1:${port}/fallback-site`);
      assert.equal(fallbackOnly.status, DiscoveryStatus.FOUND);
      assert.equal(fallbackOnly.feeds.includes(`http://127.0.0.1:${port}/rss.xml`), true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("feedReader tolerates malformed Atom entry links without aborting valid entries", async () => {
    const http = require("node:http");
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/atom+xml" });
      res.end(`<?xml version="1.0" encoding="utf-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <title>Bad Entry</title>
            <link rel="alternate" href="http://[invalid-host"/>
          </entry>
          <entry>
            <title>Good Entry</title>
            <link rel="alternate" href="/posts/good-story"/>
            <updated>2026-12-01T00:00:00Z</updated>
          </entry>
        </feed>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const { readFeed } = require("../src/main/services/feedReader");
      const entries = await readFeed(`http://127.0.0.1:${port}/atom.xml`);
      assert.equal(entries.length, 2);
      assert.equal(entries[0].url, "");
      assert.equal(entries[1].url, `http://127.0.0.1:${port}/posts/good-story`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("inputValidation validates reading loop cross, mark, and bookmark payloads", () => {
    const {
      validateLoopCrossPayload,
      validateReadingMarkPayload,
      validateResolveBookmarkPayload
    } = require("../src/main/services/inputValidation");

    const cross = validateLoopCrossPayload({
      articleUrl: "https://example.com/story#top",
      activeMs: 12_000,
      maxScrollDepth: 0.95,
      progressPercent: 95,
      injected: "drop-me"
    });
    assert.equal(cross.articleUrl, "https://example.com/story");
    assert.equal(cross.injected, undefined);
    assert.throws(() => validateLoopCrossPayload("bad"), /must be an object/);

    const mark = validateReadingMarkPayload({
      articleUrl: "https://example.com/story",
      quote: "A memorable sentence.",
      note: "Worth keeping",
      paragraphIndex: 2,
      charOffset: 10
    });
    assert.equal(mark.quote, "A memorable sentence.");
    assert.equal(mark.paragraphIndex, 2);
    assert.throws(() => validateReadingMarkPayload({ quote: "" }), /required/);
    assert.throws(() => validateReadingMarkPayload({ quote: "ok", articleUrl: "javascript:alert(1)" }), /HTTP or HTTPS/);

    assert.deepEqual(validateResolveBookmarkPayload(undefined), { action: "dismiss" });
    assert.deepEqual(validateResolveBookmarkPayload({ action: "view" }), { action: "view" });
    assert.throws(() => validateResolveBookmarkPayload({ action: "delete-all" }), /Unsupported bookmark action/);
  });

  test("KnowledgeAnalysisQueue ignores in-flight completion after stop and database close", async () => {
    const { KnowledgeAnalysisQueue } = require("../src/main/services/knowledgeAnalysisQueue");
    let resolveAnalyze;
    let completeCalls = 0;
    let failCalls = 0;
    let open = true;
    const queue = new KnowledgeAnalysisQueue({
      settingsStore: { getGroqApiKey: async () => "test-key-with-valid-length" },
      database: {
        isOpen: () => open,
        claimNextJob: () => ({ id: 1, article_id: 42, title: "T", content_text: "Body" }),
        completeAnalysis: () => { completeCalls += 1; },
        failJob: () => { failCalls += 1; }
      },
      analyzer: {
        analyze: () => new Promise((resolve) => {
          resolveAnalyze = resolve;
        })
      },
      pollIntervalMs: 60_000
    });

    const runPromise = queue.processOne();
    await new Promise((resolve) => setTimeout(resolve, 10));
    queue.stop();
    open = false;
    resolveAnalyze({
      analysis: { thesis: "t", keyPoints: ["a", "b"], evidence: [], whyItMatters: "w", tags: [], entities: [] },
      metadata: { model: "m", promptVersion: "v1", sampled: false }
    });
    const result = await runPromise;
    assert.equal(result.processed, false);
    assert.equal(result.reason, "stopped");
    assert.equal(completeCalls, 0);
    assert.equal(failCalls, 0);
  });

  test("ReadingLoopStore recovers corrupted JSON and ReadingLoopService serializes concurrent marks and uses userDataPath log", async () => {
    const { ReadingLoopStore } = require("../src/main/services/readingLoopStore");
    const { ReadingLoopService } = require("../src/main/services/readingLoopService");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reader-loop-resilience-"));
    const store = new ReadingLoopStore(dir);
    await fs.writeFile(store.filePath, "{\"broken\": ", "utf8");
    const recovered = await store.load();
    assert.equal(recovered.version, 1);
    assert.equal(recovered.current, null);
    const files = await fs.readdir(dir);
    assert.equal(files.some((name) => name.includes("reading-loop.json.corrupt-")), true);

    const prevEnvLog = process.env.SUIYUE_LOOP_LOG_FILE;
    delete process.env.SUIYUE_LOOP_LOG_FILE;
    try {
      const service = new ReadingLoopService({
        userDataPath: dir,
        articlePrefetcher: {
          async consume() {
            return {
              site: { id: "s1", title: "Site", domain: "example.com" },
              article: { title: "Story", url: "https://example.com/story" },
              readerArticle: { title: "Story", url: "https://example.com/story", content: "<p>One. Two.</p>", textContent: "One. Two." }
            };
          }
        },
        articleCache: { async getArticle() { return null; } },
        knowledgeDatabase: { listShelf() { return []; }, getReadingPosition() { return null; } },
        siteStore: { async listSites() { return [{ id: "s1", title: "Site" }]; } }
      });
      assert.equal(service.logPath, path.join(dir, "reading-loop.log"));

      await service.open();
      await service.accept();
      await Promise.all([
        service.saveMark({ articleUrl: "https://example.com/story", quote: "First quote." }),
        service.saveMark({ articleUrl: "https://example.com/story", quote: "Second quote." })
      ]);
      const finalState = await service.getState();
      const quotes = (finalState.marksByUrl["https://example.com/story"] || []).map((item) => item.quote);
      assert.deepEqual(quotes.sort(), ["First quote.", "Second quote."]);
    } finally {
      if (prevEnvLog !== undefined) process.env.SUIYUE_LOOP_LOG_FILE = prevEnvLog;
    }
  });

  test("corrupted reading loop recovery happens once and does not replace a queued update", async () => {
    const { ReadingLoopStore } = require("../src/main/services/readingLoopStore");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "suiyue-loop-recovery-order-"));
    const store = new ReadingLoopStore(dir);
    try {
      await fs.writeFile(store.filePath, "{incomplete");
      const recover = store.recoverCorruptedState.bind(store);
      let calls = 0;
      store.recoverCorruptedState = () => { calls += 1; return recover(); };
      await Promise.all([
        store.load(), store.load(),
        store.mutate(state => ({ state: { ...state, chosenTitle: "未来的潮汐" } })),
        store.load(), store.load()
      ]);
      assert.equal(calls, 1);
      assert.equal((await store.load()).chosenTitle, "未来的潮汐");
      assert.equal((await fs.readdir(dir)).filter(name => name.includes(".corrupt-")).length, 1);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });

  test("RequestGovernor bounds cache size and staggers concurrent same-domain requests", async () => {
    const http = require("node:http");
    const requestTimes = [];
    const server = http.createServer((req, res) => {
      requestTimes.push(Date.now());
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(req.url);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const { RequestGovernor } = require("../src/main/services/requestGovernor");
      const governor = new RequestGovernor({ minIntervalMs: 80, maxRetries: 0, maxCacheEntries: 3 });
      await Promise.all([
        governor.request(`http://127.0.0.1:${port}/one`, { source: "test" }),
        governor.request(`http://127.0.0.1:${port}/two`, { source: "test" }),
        governor.request(`http://127.0.0.1:${port}/three`, { source: "test" }),
        governor.request(`http://127.0.0.1:${port}/four`, { source: "test" })
      ]);
      assert.equal(governor.cache.size, 3);
      assert.equal(requestTimes.length, 4);
      assert.ok(requestTimes[3] - requestTimes[0] >= 180, `expected staggered requests, got delta ${requestTimes[3] - requestTimes[0]}ms`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("readingMarks applyMarksToHtml skips tag attributes and htmlSanitizer strips svg titles", () => {
    const { applyMarksToHtml } = require("../src/main/services/readingMarks");
    const { sanitizeArticleHtml } = require("../src/main/services/htmlSanitizer");

    const html = '<figure><img src="https://example.com/a.jpg" alt="Target phrase"><p>Target phrase appears here.</p></figure>';
    const marked = applyMarksToHtml(html, [{ id: "m1", quote: "Target phrase" }]);
    assert.match(marked, /alt="Target phrase"/);
    assert.match(marked, /<p><mark class="reading-inline-mark" data-mark-id="m1">Target phrase<\/mark> appears here\.<\/p>/);

    const sanitized = sanitizeArticleHtml('<svg><title>Icon</title><script>evil()</script></svg><p>Real body.</p>', "https://example.com/");
    assert.doesNotMatch(sanitized, /Icon|evil|<svg|<title/i);
    assert.match(sanitized, /<p>Real body\.<\/p>/);
  });

  test("bookmarks reader excludes non-http(s) URLs during collection", async () => {
    const { readChromeBookmarks } = require("../src/main/services/bookmarks");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reader-bookmarks-scheme-"));
    const bookmarksPath = path.join(dir, "Bookmarks");
    await fs.writeFile(bookmarksPath, JSON.stringify({
      roots: {
        bookmark_bar: {
          type: "folder",
          name: "书签栏",
          children: [
            {
              type: "folder",
              name: "English",
              children: [
                { type: "url", name: "Safe", url: "https://example.com/article" },
                { type: "url", name: "Bookmarklet", url: "javascript:alert(1)" },
                { type: "url", name: "Internal", url: "chrome://settings" }
              ]
            }
          ]
        }
      }
    }), "utf8");
    const result = await readChromeBookmarks({ bookmarksPath, targetFolders: ["English"] });
    assert.deepEqual(result.sites.map((site) => site.url), ["https://example.com/article"]);
  });
};
