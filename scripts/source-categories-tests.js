module.exports = function registerSourceCategoryTests({ test, fs, path, assert, os }) {
  const { SiteStore, DEFAULT_SOURCE_CATEGORIES } = require("../src/main/services/siteStore");

  async function withTempDir(prefix, fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    try {
      return await fn(dir);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  test("SiteStore consolidates fragmented legacy categories into clean sections", async () => {
    await withTempDir("site-categories-migrate-", async (dir) => {
      await fs.writeFile(path.join(dir, "sites.json"), JSON.stringify({
        onboardingCompleted: true,
        sites: [
          { id: "s1", title: "Booker", url: "https://thebookerprizes.com/", folderPath: "文学奖项" },
          { id: "s2", title: "Granta", url: "https://granta.com/", folderPath: "文学杂志" },
          { id: "s3", title: "JSTOR", url: "https://jstor.org/", folderPath: "文学与学术" },
          { id: "s4", title: "Vogue", url: "https://www.vogue.com/", folderPath: "时尚杂志" },
          { id: "s5", title: "GQ", url: "https://www.gq.com/", folderPath: "男性风尚" },
          { id: "s6", title: "The New Yorker", url: "https://www.newyorker.com/", folderPath: "思想评论" },
          { id: "s7", title: "The Economist", url: "https://www.economist.com/", folderPath: "新闻时事" },
          { id: "s8", title: "Sight and Sound", url: "https://www.bfi.org.uk/", folderPath: "影评" },
          { id: "s9", title: "Pitchfork", url: "https://pitchfork.com/", folderPath: "乐评" },
          { id: "s10", title: "WIRED", url: "https://www.wired.com/", folderPath: "科学科技" },
          { id: "s11", title: "arXiv", url: "https://arxiv.org/", folderPath: "百科与文库" },
          { id: "s12", title: "Substack", url: "https://substack.com/", folderPath: "博客与平台" }
        ]
      }), "utf8");

      const store = new SiteStore(dir);
      const tree = await store.getTree();
      const summary = Object.fromEntries(tree.map((folder) => [folder.name, folder.sites.length]));
      assert.deepEqual(summary, {
        "文学板块": 3,
        "时尚板块": 2,
        "时事与评论": 2,
        "影音评论": 2,
        "科技与文库": 2,
        "博客与平台": 1
      });
      assert.deepEqual(tree.map((folder) => folder.name), [
        "文学板块",
        "时尚板块",
        "时事与评论",
        "影音评论",
        "科技与文库",
        "博客与平台"
      ]);
    });
  });

  test("SiteStore preserves user-selected and custom categories across reloads", async () => {
    await withTempDir("site-categories-edit-", async (dir) => {
      const store = new SiteStore(dir);
      const site = await store.addSite({
        title: "Vogue",
        url: "https://www.vogue.com/",
        folderPath: "时尚板块"
      });

      const updated = await store.updateSite(site.id, { folderPath: "文学板块" });
      assert.equal(updated.folderPath, "文学板块");
      assert.equal(updated.categoryEditedByUser, true);

      await store.updateSite(site.id, { folderPath: "我的精选" });
      const reloaded = new SiteStore(dir);
      const loadedSite = await reloaded.getSite(site.id);
      assert.equal(loadedSite.folderPath, "我的精选");
      assert.equal(loadedSite.categoryEditedByUser, true);

      const categories = await reloaded.listCategories();
      for (const expected of DEFAULT_SOURCE_CATEGORIES) {
        assert.equal(categories.includes(expected), true);
      }
      assert.equal(categories.includes("我的精选"), true);
    });
  });

  test("library view renders a right-side category selector that updates a site's category", async () => {
    const { JSDOM } = require("jsdom");
    const html = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
    const dom = new JSDOM(html, {
      url: "file:///suiyue-library-category-test.html",
      runScripts: "outside-only",
      pretendToBeVisual: true
    });
    const window = dom.window;
    const document = window.document;

    let sites = [
      {
        id: "site-vogue",
        title: "Vogue",
        url: "https://www.vogue.com/",
        domain: "vogue.com",
        folderPath: "时尚板块",
        articleSources: [{ type: "feed", url: "https://www.vogue.com/feed/rss", title: "Latest" }],
        paused: false
      },
      {
        id: "site-granta",
        title: "Granta",
        url: "https://granta.com/",
        domain: "granta.com",
        folderPath: "文学板块",
        articleSources: [],
        paused: false
      }
    ];
    const updates = [];

    function buildTree() {
      const map = new Map();
      for (const site of sites) {
        if (!map.has(site.folderPath)) map.set(site.folderPath, { name: site.folderPath, sites: [] });
        map.get(site.folderPath).sites.push(site);
      }
      return [...map.values()];
    }

    window.readerApi = {
      getSiteTree: async () => buildTree(),
      listSites: async () => sites,
      listSiteCategories: async () => [...DEFAULT_SOURCE_CATEGORIES],
      updateSite: async (siteId, patch) => {
        updates.push({ siteId, patch });
        const target = sites.find((item) => item.id === siteId);
        if (target && patch.folderPath) target.folderPath = patch.folderPath;
        return target;
      },
      listBypassSources: async () => [],
      listShelf: async () => ({ later: [], recent: [] }),
      getCacheUsage: async () => ({ totalBytes: 0 }),
      getKnowledgeStats: async () => ({ total: 0 }),
      getOnboardingState: async () => ({ show: false }),
      getResumeOffer: async () => null,
      getKnowledgeSettings: async () => ({
        model: "qwen/qwen3.6-27b",
        source: "none",
        configured: false,
        secureStorageAvailable: true,
        translationConsent: true,
        readerPreferences: { fontSize: 20, width: 720 }
      }),
      getNextReading: async () => ({ site: null, article: null, readerArticle: null, sites })
    };

    const utilsSource = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "readerUtils.js"), "utf8");
    window.eval(utilsSource);
    const presentationSource = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "translatePresentation.js"), "utf8");
    window.eval(presentationSource);
    const librarySource = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "librarySourcesUi.js"), "utf8");
    window.eval(librarySource);
    const sessionSource = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "nextReadingSession.js"), "utf8");
    window.eval(sessionSource);
    const cacheSource = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "boundedCache.js"), "utf8");
    window.eval(cacheSource);
    const appSource = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
    window.eval(appSource);

    await new Promise((resolve) => setTimeout(resolve, 60));
    const select = document.querySelector('[data-site-category-select][data-site-id="site-vogue"]');
    assert.ok(select, "right-side category selector should be rendered on the source card");
    assert.equal(select.value, "时尚板块");

    select.value = "文学板块";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 60));

    assert.equal(updates.length, 1);
    assert.equal(updates[0].siteId, "site-vogue");
    assert.equal(updates[0].patch.folderPath, "文学板块");
    const updatedSelect = document.querySelector('[data-site-category-select][data-site-id="site-vogue"]');
    assert.equal(updatedSelect.value, "文学板块");

    updatedSelect.value = "__custom__";
    updatedSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const customInput = document.querySelector('[data-site-category-input][data-site-id="site-vogue"]');
    assert.ok(customInput, "selecting custom option should show an inline category input");
    customInput.value = "设计专栏";
    const saveButton = document.querySelector('[data-site-action="save-custom-category"][data-site-id="site-vogue"]');
    saveButton.click();
    await new Promise((resolve) => setTimeout(resolve, 60));

    assert.equal(updates.length, 2);
    assert.equal(updates[1].patch.folderPath, "设计专栏");
    dom.window.close();
  });
};
