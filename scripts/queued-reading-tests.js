module.exports = function registerQueuedReadingTests({ test, fs, path, os, assert }) {
  const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
  const { createQueuedReading } = require("../src/main/services/queuedReading");
  async function withDatabase(fn) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "suiyue-queue-test-"));
    const db = new KnowledgeDatabase(root);
    try { await fn(db, root); }
    finally { db.close(); await fs.rm(root, { recursive: true, force: true }); }
  }
  const url = "https://example.invalid/sea-tower?edition=2";
  const fixture = {
    title: "桥旁的灯", textContent: "临海，只听到灯的电流声。",
    content: '<p>临海，只听到灯的电流声。</p><figure><img src="https://picture.invalid/photo.png"><figcaption>灯的剪影</figcaption></figure><a href="/other">资料</a>'
  };

  test("queue capture removes known tracking without editing or reordering a duplicate", async () => {
    await withDatabase(async (db) => {
      assert.deepEqual(db.captureShelfLink({ articleUrl: url + "&utm_source=test#section", articleTitle: "先读第二版" }),
        { created: true, articleUrl: url });
      assert.equal(db.listShelf("recent").length, 0);
      assert.equal(db.getStats().total, 0);
      db.recordProgress({ sessionId: "shelf:test", articleUrl: url, articleTitle: "先读第二版", progressPercent: 34,
        anchor: { kind: "paragraph", paragraphIndex: 3, charOffset: 4, paragraphCount: 10, progressPercent: 34 } });
      const before = db.listShelf("later");
      assert.equal(db.captureShelfLink({ articleUrl: url + "&utm_medium=clipboard", articleTitle: "不该覆盖" }).created, false);
      assert.deepEqual(db.listShelf("later"), before);
      assert.equal(db.getLatestReadingSeat(), null);
      assert.equal(db.getResumeOffer(), null);
      assert.equal(db.getReadingPosition(url).anchor.paragraphIndex, 3);
    });
  });

  test("queue open coalesces requests, strips remote media and works on a new DB connection", async () => {
    await withDatabase(async (db, root) => {
      db.captureShelfLink({ articleUrl: url });
      const requested = [];
      const reader = createQueuedReading({ database: db, extract: async (uri) => { requested.push(uri); return fixture; } });
      assert.deepEqual(await reader.open(url, { offline: true }), { reason: "needs-network" });
      assert.deepEqual(requested, []);
      const replies = await Promise.all([reader.open(url), reader.open(url)]);
      assert.deepEqual(requested, [url]);
      assert.deepEqual(replies[0], replies[1]);
      assert.equal(replies[0].offlineCopy, true);
      assert.doesNotMatch(replies[0].readerArticle.content, /<img|picture\.invalid/);
      assert.match(replies[0].readerArticle.content, /<figcaption>灯的剪影/);
      const reopened = new KnowledgeDatabase(root);
      try {
        const local = createQueuedReading({ database: reopened, extract: async () => { requested.push("unexpected"); } });
        assert.equal((await local.open(url, { offline: true })).readerArticle.textContent, fixture.textContent);
        assert.equal(reopened.listShelf("later")[0].offlineCopy, true);
        assert.deepEqual(requested, [url]);
      } finally { reopened.close(); }
      db.removeFromShelf("recent", url);
      assert.notEqual(db.getQueuedCopy(url), null);
      db.removeFromShelf("later", url);
      assert.equal(db.getQueuedCopy(url), null);
    });
  });

  test("queue failure leaves saved links intact; link-only items can use a matching library URL", async () => {
    await withDatabase(async (db) => {
      const reader = createQueuedReading({ database: db, extract: async () => { throw new Error("synthetic failure"); } });
      assert.deepEqual(await reader.open(url), { reason: "unlisted" });
      db.captureShelfLink({ articleUrl: url, articleTitle: "读完前不移除" });
      const shelf = db.listShelf("later");
      assert.deepEqual(await reader.open(url), { reason: "unavailable" });
      assert.deepEqual(db.listShelf("later"), shelf);
      const archive = db.saveLocalArticle({ title: "原文仍在", text: "合成留存正文。", sourceUrl: url });
      assert.equal(db.listShelf("later")[0].archivedId, archive.id);
      assert.deepEqual(await reader.open(url, { offline: true }), { archivedId: archive.id });
      db.removeFromShelf("later", url);
      assert.equal(db.getArticle(archive.id).title, "原文仍在");
    });
  });

  test("restoring an older body at the same URL preserves the downloaded queue copy and each reading place", async () => {
    await withDatabase(async (db, root) => {
      const earlier = "旧版本开头。此处只有旧版正文。";
      db.captureShelfLink({ articleUrl: url });
      const firstOpen = createQueuedReading({ database: db, extract: async () => fixture });
      assert.equal((await firstOpen.open(url)).offlineCopy, true);
      db.recordProgress({ sessionId: "shelf:edition-b", articleUrl: url, articleTitle: fixture.title, progressPercent: 30,
        anchor: { kind: "paragraph", paragraphIndex: 0, charOffset: 3, paragraphCount: 3, progressPercent: 30 } });
      const before = await firstOpen.open(url, { offline: true });
      assert.equal(before.readerArticle.textContent, fixture.textContent);
      const place = db.getReadingPosition(url);
      assert.equal(place.anchor.charOffset, 3);
      assert.equal(db.restorePortableArticles([{ sourceUrl: url, title: "旧版本", text: earlier,
        savedAt: "2026-01-01T00:00:00.000Z", place: { offset: 6, savedAt: "2026-01-02T00:00:00.000Z" } }]).added, 1);
      const archiveId = db.listShelf("later")[0].archivedId;
      assert.ok(archiveId);
      db.close();
      const reopened = new KnowledgeDatabase(root);
      let requests = 0;
      try {
        const local = createQueuedReading({
          database: reopened,
          cache: { getArticle: async () => { requests++; } },
          extract: async () => { requests++; throw new Error("unexpected network request"); }
        });
        const result = await local.open(url, { offline: true });
        assert.equal(result.readerArticle.textContent, fixture.textContent);
        assert.equal(result.resume.anchor.charOffset, 3);
        assert.equal(result.offlineCopy, true);
        const archive = [...reopened.iteratePortableArticles()].find((row) => row.sourceUrl === url);
        assert.equal(archive.text, earlier);
        assert.equal(archive.offset, 6);
        assert.equal(requests, 0);
      } finally { reopened.close(); }
    });
  });

  test("an oversized queue copy and capacity limit do not evict saved work", async () => {
    await withDatabase(async (db) => {
      for (let i = 0; i < 200; i++) db.captureShelfLink({ articleUrl: "https://example.invalid/notes/" + i });
      assert.deepEqual(db.captureShelfLink({ articleUrl: url }), { error: "queue-full" });
      assert.equal(db.listShelf("later", 200).length, 200);
      const first = "https://example.invalid/notes/0";
      const tooLarge = { readerArticle: { content: "<p>文字</p>", textContent: "a".repeat(2 * 1024 * 1024) } };
      assert.deepEqual(db.saveQueuedCopy(first, tooLarge), { saved: false, reason: "size" });
      assert.equal(db.getQueuedCopy(first), null);
      assert.equal(db.findShelfArticle(first).articleUrl, first);
    });
  });
};
