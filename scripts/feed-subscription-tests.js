module.exports = function registerFeedSubscriptionTests({ test, fs, path, assert, os }) {
  const http = require("node:http");
  const { SiteStore } = require("../src/main/services/siteStore");
  const { validateSitePayload } = require("../src/main/services/inputValidation");
  const { ArticlePipeline } = require("../src/main/services/articlePipeline");

  const NOT_ADDED = "这个订阅地址解析不出文章，订阅没有添加。";
  const ADDED = "订阅已添加。下一篇会从这些文章里挑一篇。";
  const ATTACHED = "订阅已加到已有来源。下一篇会从这些文章里挑一篇。";
  const ALREADY = "这个订阅已经在资料库里。";
  const WEBSITE_ADDED_FEED_KEPT = "网站已添加到资料库。这个订阅已经在别的来源上，没有再次挂上。";
  const WEBSITE_KEPT_FEED_KEPT = "这个网站已经在资料库里，订阅没有再次挂上。";

  async function withTempDir(prefix, fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    try {
      return await fn(dir);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  function storyItem(origin, slug) {
    return `<item><title>${slug}</title><link>${origin}/posts/${slug}</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item>`;
  }

  async function listen(handler) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    return {
      origin,
      close: () => new Promise((resolve) => server.close(resolve))
    };
  }

  test("site payload accepts a subscription URL without a homepage", () => {
    const feedOnly = validateSitePayload({
      title: "纸刊",
      url: "  ",
      folderPath: "文学板块",
      feedUrl: "https://paper.example/rss.xml"
    });
    assert.equal(feedOnly.url, "");
    assert.equal(feedOnly.feedUrl, "https://paper.example/rss.xml");
    assert.equal(feedOnly.title, "纸刊");
    assert.throws(
      () => validateSitePayload({ url: "", feedUrl: "" }),
      /请填写网站地址，或只粘贴一个订阅地址/
    );
    assert.throws(
      () => validateSitePayload({ url: "https://paper.example/", feedUrl: "ftp://paper.example/rss.xml" }),
      /Feed URL/
    );
  });

  test("a feed-only RSS or Atom URL is stored as an article source and enters the candidate pool", async () => {
    const stories = ["story-one", "story-two", "story-three", "story-four", "story-five"];
    const endpoint = await listen((req, res) => {
      const requestPath = new URL(req.url, "http://127.0.0.1").pathname;
      if (requestPath === "/rss.xml") {
        res.writeHead(200, { "Content-Type": "application/rss+xml" });
        res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Paper</title>${stories.map((slug) => storyItem(endpoint.origin, slug)).join("")}</channel></rss>`);
        return;
      }
      if (requestPath === "/atom.xml") {
        res.writeHead(200, { "Content-Type": "application/atom+xml" });
        res.end(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Paper</title><entry><title>Atom Story</title><link rel="alternate" href="${endpoint.origin}/posts/atom-story"/><updated>2026-12-01T00:00:00Z</updated></entry></feed>`);
        return;
      }
      res.writeHead(404);
      res.end("missing");
    });

    try {
      await withTempDir("feed-only-add-", async (dir) => {
        const store = new SiteStore(dir);
        const feedUrl = `${endpoint.origin}/rss.xml`;
        const site = await store.addSite({
          title: "纸刊",
          url: "",
          folderPath: "文学板块",
          feedUrl
        });
        assert.equal(site.url, feedUrl);
        assert.equal(site.subscriptionOutcome, "added");
        assert.equal(site.title, "纸刊");
        assert.equal(site.folderPath, "文学板块");
        assert.deepEqual(site.articleSources, [{ type: "feed", url: feedUrl, title: "订阅" }]);
        assert.equal(site.articleSources[0].guessed, undefined);

        const reloaded = await new SiteStore(dir).listSites();
        assert.equal(reloaded.length, 1);
        assert.equal(JSON.stringify(reloaded[0].articleSources), JSON.stringify(site.articleSources));

        const candidates = await new ArticlePipeline().getCandidates(reloaded[0], {
          limit: 12,
          timeoutMs: 8000,
          enabledStages: ["feed-sitemap"]
        });
        assert.equal(candidates.some((article) => article.url === `${endpoint.origin}/posts/story-one`), true);

        const atom = await store.addSite({
          title: "",
          url: "",
          feedUrl: `${endpoint.origin}/atom.xml`
        });
        assert.equal(atom.url, `${endpoint.origin}/atom.xml`);
        assert.equal(atom.articleSources[0].url, `${endpoint.origin}/atom.xml`);
        assert.equal(atom.articleSources.length, 1);
      });
    } finally {
      await endpoint.close();
    }
  });

  test("a homepage plus a parsable subscription keeps the homepage and only that feed", async () => {
    const endpoint = await listen((req, res) => {
      if (new URL(req.url, "http://127.0.0.1").pathname === "/rss.xml") {
        const items = ["alpha-story", "beta-story", "gamma-story", "delta-story", "epsilon-story"]
          .map((slug) => storyItem(endpoint.origin, slug))
          .join("");
        res.writeHead(200, { "Content-Type": "application/rss+xml" });
        res.end(`<?xml version="1.0"?><rss version="2.0"><channel>${items}</channel></rss>`);
        return;
      }
      res.writeHead(404);
      res.end("missing");
    });
    try {
      await withTempDir("feed-with-home-", async (dir) => {
        const store = new SiteStore(dir);
        const homepage = "https://paper.example/";
        const feedUrl = `${endpoint.origin}/rss.xml`;
        const site = await store.addSite({
          title: "纸刊",
          url: homepage,
          feedUrl
        });
        assert.equal(site.url, homepage);
        assert.deepEqual(site.articleSources, [{ type: "feed", url: feedUrl, title: "订阅" }]);
        const candidates = await new ArticlePipeline().getCandidates(site, {
          limit: 8,
          timeoutMs: 8000,
          enabledStages: ["feed-sitemap"]
        });
        assert.equal(candidates.some((article) => article.url === `${endpoint.origin}/posts/alpha-story`), true);
      });
    } finally {
      await endpoint.close();
    }
  });

  test("an unparsable subscription is not added", async () => {
    const endpoint = await listen((req, res) => {
      const requestPath = new URL(req.url, "http://127.0.0.1").pathname;
      if (requestPath === "/page") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body><p>Not a feed</p></body></html>");
        return;
      }
      if (requestPath === "/empty.xml") {
        res.writeHead(200, { "Content-Type": "application/rss+xml" });
        res.end("<?xml version=\"1.0\"?><rss version=\"2.0\"><channel><title>Empty</title></channel></rss>");
        return;
      }
      if (requestPath === "/home.xml") {
        res.writeHead(200, { "Content-Type": "application/rss+xml" });
        res.end(`<?xml version="1.0"?><rss version="2.0"><channel><item><title>Home</title><link>${endpoint.origin}/</link></item></channel></rss>`);
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("missing");
    });

    try {
      await withTempDir("feed-reject-", async (dir) => {
        const store = new SiteStore(dir);
        const badFeeds = [
          `${endpoint.origin}/page`,
          `${endpoint.origin}/empty.xml`,
          `${endpoint.origin}/home.xml`,
          `${endpoint.origin}/missing.xml`
        ];
        for (const feedUrl of badFeeds) {
          await assert.rejects(
            () => store.addSite({ title: "不会加入", url: "", feedUrl }),
            (error) => error.message === NOT_ADDED
          );
        }
        await assert.rejects(
          () => store.addSite({
            title: "首页也不该留下",
            url: "https://paper.example/",
            feedUrl: `${endpoint.origin}/empty.xml`
          }),
          (error) => error.message === NOT_ADDED
        );
        assert.equal((await store.listSites()).length, 0);
        const raw = await fs.readFile(path.join(dir, "sites.json"), "utf8");
        assert.equal(raw.includes("不会加入"), false);
        assert.equal(raw.includes("首页也不该留下"), false);
        assert.equal(raw.includes("verification"), false);
      });
    } finally {
      await endpoint.close();
    }
  });

  test("the same normalized address attaches a new feed once and reports a duplicate", async () => {
    const endpoint = await listen((req, res) => {
      if (new URL(req.url, "http://127.0.0.1").pathname === "/rss.xml") {
        const items = ["alpha-story", "beta-story", "gamma-story", "delta-story", "epsilon-story"]
          .map((slug) => storyItem(endpoint.origin, slug))
          .join("");
        res.writeHead(200, { "Content-Type": "application/rss+xml" });
        res.end(`<?xml version="1.0"?><rss version="2.0"><channel>${items}</channel></rss>`);
        return;
      }
      res.writeHead(404);
      res.end("missing");
    });
    try {
      await withTempDir("feed-same-address-", async (dir) => {
        const store = new SiteStore(dir);
        const homepage = "https://paper.example/magazine";
        const feedUrl = `${endpoint.origin}/rss.xml`;
        const created = await store.addSite({ title: "纸刊", url: homepage });
        assert.equal(created.subscriptionOutcome, "website");
        assert.equal(created.articleSources.some((source) => source.url === feedUrl), false);

        const attached = await store.addSite({
          title: "另一名字",
          url: "https://paper.example/magazine#issue",
          feedUrl: feedUrl
        });
        assert.equal(attached.subscriptionOutcome, "attached");
        assert.equal(attached.id, created.id);
        assert.equal(attached.url, homepage);
        assert.equal(attached.articleSources.filter((source) => source.url === feedUrl).length, 1);
        assert.deepEqual(
          attached.articleSources.find((source) => source.url === feedUrl),
          { type: "feed", url: feedUrl, title: "订阅" }
        );

        const candidates = await new ArticlePipeline().getCandidates(attached, {
          limit: 8,
          timeoutMs: 8000,
          enabledStages: ["feed-sitemap"]
        });
        assert.equal(candidates.some((article) => article.url === `${endpoint.origin}/posts/alpha-story`), true);

        const again = await store.addSite({
          url: "HTTPS://paper.example/magazine",
          feedUrl: `${feedUrl}#latest`
        });
        assert.equal(again.subscriptionOutcome, "already");
        assert.equal(again.id, created.id);
        const saved = JSON.parse(await fs.readFile(path.join(dir, "sites.json"), "utf8"));
        assert.equal(saved.sites.length, 1);
        assert.equal(saved.sites[0].articleSources.filter((source) => source.url === feedUrl).length, 1);
        assert.equal(JSON.stringify(saved).includes("subscriptionOutcome"), false);
        assert.equal(saved.sites[0].title, "纸刊");
      });
    } finally {
      await endpoint.close();
    }
  });

  test("adding the same feed-only subscription again does not create a second source", async () => {
    const endpoint = await listen((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/rss+xml" });
      res.end(`<?xml version="1.0"?><rss version="2.0"><channel><item><title>Only Story</title><link>${endpoint.origin}/posts/only-story</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item><item><title>Second Story</title><link>${endpoint.origin}/posts/second-story</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item><item><title>Third Story</title><link>${endpoint.origin}/posts/third-story</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item><item><title>Fourth Story</title><link>${endpoint.origin}/posts/fourth-story</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item><item><title>Fifth Story</title><link>${endpoint.origin}/posts/fifth-story</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`);
    });
    try {
      await withTempDir("feed-only-duplicate-", async (dir) => {
        const store = new SiteStore(dir);
        const feedUrl = `${endpoint.origin}/rss.xml`;
        const first = await store.addSite({ title: "纸刊", url: "", feedUrl });
        assert.equal(first.subscriptionOutcome, "added");
        const second = await store.addSite({ url: "", feedUrl: `${feedUrl}#again` });
        assert.equal(second.subscriptionOutcome, "already");
        assert.equal(second.id, first.id);
        assert.equal((await store.listSites()).length, 1);
        assert.equal(second.articleSources.filter((source) => source.url === feedUrl).length, 1);
      });
    } finally {
      await endpoint.close();
    }
  });

  test("a subscription already listed on another source is not added as its own source", async () => {
    const endpoint = await listen((req, res) => {
      if (new URL(req.url, "http://127.0.0.1").pathname === "/rss.xml") {
        const items = ["alpha-story", "beta-story", "gamma-story", "delta-story", "epsilon-story"]
          .map((slug) => storyItem(endpoint.origin, slug))
          .join("");
        res.writeHead(200, { "Content-Type": "application/rss+xml" });
        res.end(`<?xml version="1.0"?><rss version="2.0"><channel>${items}</channel></rss>`);
        return;
      }
      res.writeHead(404);
      res.end("missing");
    });
    try {
      await withTempDir("feed-cross-source-", async (dir) => {
        const store = new SiteStore(dir);
        const homepage = "https://paper.example/magazine";
        const feedUrl = `${endpoint.origin}/rss.xml`;
        const created = await store.addSite({ title: "纸刊", url: homepage, feedUrl });
        assert.equal(created.url, homepage);
        assert.equal(created.articleSources.filter((source) => source.url === feedUrl).length, 1);

        const duplicate = await store.addSite({ title: "重复", url: "", feedUrl: `${feedUrl}#again` });
        assert.equal(duplicate.subscriptionOutcome, "already");
        assert.equal(duplicate.id, created.id);
        assert.equal(duplicate.url, homepage);

        const fresh = await store.addSite({
          title: "新站",
          url: "https://fresh.example/journal",
          feedUrl
        });
        assert.equal(fresh.subscriptionOutcome, "website-added-feed-kept");
        assert.equal(fresh.url, "https://fresh.example/journal");
        assert.equal(fresh.title, "新站");
        assert.equal(fresh.articleSources.some((source) => source.url === feedUrl), false);
        assert.notEqual(fresh.id, created.id);

        const other = await store.addSite({ title: "另一站", url: "https://other.example/" });
        const copied = await store.addSite({
          url: "https://other.example/#top",
          feedUrl: feedUrl
        });
        assert.equal(copied.subscriptionOutcome, "existing-feed-kept");
        assert.equal(copied.id, other.id);
        assert.equal(copied.url, "https://other.example/");

        const saved = JSON.parse(await fs.readFile(path.join(dir, "sites.json"), "utf8"));
        assert.equal(saved.sites.length, 3);
        assert.equal(saved.sites.some((site) => site.url === feedUrl), false);
        const paper = saved.sites.find((site) => site.url === homepage);
        const added = saved.sites.find((site) => site.id === fresh.id);
        const elsewhere = saved.sites.find((site) => site.id === other.id);
        assert.equal(paper.articleSources.filter((source) => source.url === feedUrl).length, 1);
        assert.equal(added.articleSources.some((source) => source.url === feedUrl), false);
        assert.equal(elsewhere.articleSources.some((source) => source.url === feedUrl), false);
        assert.equal(paper.title, "纸刊");
        assert.equal(added.title, "新站");
        assert.equal(JSON.stringify(saved).includes("subscriptionOutcome"), false);
      });
    } finally {
      await endpoint.close();
    }
  });

  test("a bad subscription is not attached to an existing same-address source", async () => {
    const endpoint = await listen((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>Not a feed</body></html>");
    });
    try {
      await withTempDir("feed-existing-reject-", async (dir) => {
        const store = new SiteStore(dir);
        const created = await store.addSite({ title: "纸刊", url: "https://paper.example/magazine" });
        const before = JSON.parse(await fs.readFile(path.join(dir, "sites.json"), "utf8"));
        await assert.rejects(
          () => store.addSite({ url: "https://paper.example/magazine", feedUrl: `${endpoint.origin}/page` }),
          (error) => error.message === NOT_ADDED
        );
        const after = JSON.parse(await fs.readFile(path.join(dir, "sites.json"), "utf8"));
        assert.equal(after.sites.length, 1);
        assert.equal(after.sites[0].id, created.id);
        assert.equal(JSON.stringify(after.sites[0].articleSources), JSON.stringify(before.sites[0].articleSources));
      });
    } finally {
      await endpoint.close();
    }
  });

  test("adding a website without a subscription does not fetch a feed", async () => {
    await withTempDir("homepage-only-", async (dir) => {
      const store = new SiteStore(dir);
      const site = await store.addSite({
        title: "只有首页",
        url: "https://homepage-only.invalid/magazine",
        feedUrl: ""
      });
      assert.equal(site.url, "https://homepage-only.invalid/magazine");
      assert.equal(site.articleSources.some((source) => source.guessed === true), true);
      assert.equal((await store.listSites()).length, 1);
    });
  });

  test("the add-source form can submit only a subscription URL and shows the rejection", async () => {
    const html = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
    assert.match(html, /id="addSiteForm"/);
    assert.match(html, /网站地址（可留空）/);
    assert.match(html, /订阅地址（可只填此项）/);
    assert.match(html, /只粘贴 RSS \/ Atom 订阅地址/);
    assert.equal(/<input id="siteUrlInput"[^>]*required/.test(html), false);
    assert.equal(/<input id="siteFeedInput"[^>]*required/.test(html), false);

    const { JSDOM } = require("jsdom");
    const dom = new JSDOM(`<!doctype html><body>
      <input id="siteFolderInput">
      <input id="siteTitleInput">
      <input id="siteUrlInput">
      <input id="siteFeedInput">
    </body>`, { url: "file:///suiyue-feed-form.html", runScripts: "outside-only" });
    const window = dom.window;
    const calls = [];
    const statuses = [];
    window.ReaderUtils = {
      compactTitle: (value) => value,
      escapeHtml: (value) => String(value ?? ""),
      faviconLabel: () => "纸",
      hostFromUrl: (value) => value,
      normalizeComparableUrl: (value) => value
    };
    window.readerApi = {
      addSite: async (payload) => {
        calls.push(payload);
        if (payload.feedUrl.includes("broken")) {
          throw new Error(`Error invoking remote method 'sites:add': ${NOT_ADDED}`);
        }
        if (payload.feedUrl.includes("attach-me")) return { id: "existing", subscriptionOutcome: "attached" };
        if (payload.feedUrl.includes("kept-new")) return { id: "fresh", subscriptionOutcome: "website-added-feed-kept" };
        if (payload.feedUrl.includes("kept-existing")) return { id: "existing", subscriptionOutcome: "existing-feed-kept" };
        if (payload.feedUrl.includes("already-there")) return { id: "existing", subscriptionOutcome: "already" };
        return { id: "added", subscriptionOutcome: payload.url ? "website" : "added" };
      },
      getSiteTree: async () => [],
      listSiteCategories: async () => []
    };
    window.eval(await fs.readFile(path.join(__dirname, "..", "src", "renderer", "librarySourcesUi.js"), "utf8"));
    window.LibrarySourcesUI.configure({ setStatus: (message) => statuses.push(message) });

    const feedInput = window.document.getElementById("siteFeedInput");
    const urlInput = window.document.getElementById("siteUrlInput");
    feedInput.value = " https://paper.example/broken.xml ";
    urlInput.value = "  ";
    window.document.getElementById("siteTitleInput").value = "纸刊";
    await window.LibrarySourcesUI.addSite({ preventDefault() {} });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "");
    assert.equal(calls[0].feedUrl, "https://paper.example/broken.xml");
    assert.equal(calls[0].title, "纸刊");
    assert.deepEqual(statuses, [NOT_ADDED]);
    assert.equal(feedInput.value, " https://paper.example/broken.xml ");
    assert.equal(window.document.getElementById("siteTitleInput").value, "纸刊");

    feedInput.value = "https://paper.example/rss.xml";
    urlInput.value = "";
    await window.LibrarySourcesUI.addSite({ preventDefault() {} });
    assert.equal(calls[1].url, "");
    assert.equal(calls[1].feedUrl, "https://paper.example/rss.xml");
    assert.equal(statuses.at(-1), ADDED);
    assert.equal(feedInput.value, "");
    assert.equal(urlInput.value, "");

    feedInput.value = "https://paper.example/rss.xml";
    urlInput.value = "https://paper.example/";
    await window.LibrarySourcesUI.addSite({ preventDefault() {} });
    assert.equal(calls[2].url, "https://paper.example/");
    assert.equal(calls[2].feedUrl, "https://paper.example/rss.xml");
    assert.equal(statuses.at(-1), "网站已添加到资料库。");

    feedInput.value = "https://paper.example/attach-me.xml";
    urlInput.value = "";
    await window.LibrarySourcesUI.addSite({ preventDefault() {} });
    assert.equal(statuses.at(-1), ATTACHED);
    assert.equal(statuses.includes(ADDED), true);
    assert.equal(statuses.at(-1) === ADDED, false);

    feedInput.value = "https://paper.example/already-there.xml";
    urlInput.value = "";
    await window.LibrarySourcesUI.addSite({ preventDefault() {} });
    assert.equal(calls.at(-1).url, "");
    assert.equal(statuses.at(-1), ALREADY);

    feedInput.value = "https://paper.example/kept-new.xml";
    urlInput.value = "https://fresh.example/journal";
    await window.LibrarySourcesUI.addSite({ preventDefault() {} });
    assert.equal(statuses.at(-1), WEBSITE_ADDED_FEED_KEPT);
    assert.equal(statuses.at(-1).includes("这个订阅已经在资料库里。"), false);

    feedInput.value = "https://paper.example/kept-existing.xml";
    urlInput.value = "https://other.example/";
    await window.LibrarySourcesUI.addSite({ preventDefault() {} });
    assert.equal(statuses.at(-1), WEBSITE_KEPT_FEED_KEPT);
    dom.window.close();
  });
};
