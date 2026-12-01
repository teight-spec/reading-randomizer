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

  test("explicit keep preserves a downloaded edition, its source and a confirmed position across portable backup", async () => {
    const { makeBackup, parseBackup } = require("../src/main/services/portableLibrary");
    await withDatabase(async db => {
      const source = "https://paper.invalid/essay", text = "第一段。\r\n🌊站台回忆。\r\n句尾。";
      const old = "更早的一版。\n独立段落。", title = "海岸信";
      db.captureShelfLink({ articleUrl: source, articleTitle: title });
      let gets = 0;
      const reader = createQueuedReading({ database: db, extract: async () => {
        gets++;
        return { title, byline: "林", content: "<p>第一段。</p><p>🌊站台回忆。</p><p>句尾。</p>", textContent: text };
      } });
      assert.equal(db.keepQueuedCopy(source, "0".repeat(64)).reason, "unavailable");
      const read = await reader.open(source);
      assert.equal(gets, 1);
      assert.deepEqual([...db.iteratePortableArticles()], [], "opening alone doesn't collect or complete it");
      const oldId = db.saveLocalArticle({ title: "旧版", text: old, sourceUrl: source }).id;
      const older = db.openSavedReread(oldId);
      assert.equal(db.saveRereadPlace(oldId, { revision: older.revision, offset: 4 }).saved, true);
      assert.equal(db.keepQueuedCopy(source, "0".repeat(64)).reason, "changed");
      assert.equal(db.getStats().total, 1);
      const kept = db.keepQueuedCopy(source, read.copyRevision, { passage: "🌊站台回忆。", within: 2 });
      assert.notEqual(kept.id, oldId); assert.equal(kept.created, true); assert.equal(kept.placeKept, true);
      const asKept = db.openSavedReread(kept.id);
      assert.equal(asKept.text, text); assert.equal(asKept.savedOffset, text.indexOf("站台"));
      assert.equal(db.saveRereadPlace(kept.id, { revision: asKept.revision, offset: 2 }).saved, true);
      assert.deepEqual(db.keepQueuedCopy(source, read.copyRevision, { passage: "句尾。", within: 1 }),
        { id: kept.id, created: false }, "keeping twice never rewinds an independent reread");
      assert.equal(db.openSavedReread(oldId).savedOffset, 4);
      assert.equal(db.openSavedReread(kept.id).savedOffset, 2);
      assert.equal(db.getArticle(kept.id).author, "林");
      assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM analysis_jobs").get().n, 0);
      assert.equal(db.getResumeOffer(), null);
      assert.equal(gets, 1);
      const bundle = makeBackup(db.iteratePortableArticles());
      const entries = parseBackup(bundle.bytes).entries;
      assert.equal(entries.length, 2);
      assert.ok(entries.every(row => row.sourceUrl === source));
      await withDatabase(async restored => {
        assert.equal(restored.restorePortableArticles(entries).added, 2);
        const pair = [...restored.iteratePortableArticles()].map(x => [x.text, x.offset]);
        assert.deepEqual(new Map(pair), new Map([[old,4],[text,2]]));
      });
    });
  });

  test("keep compares both origin and line-ending-normalized text without inventing places", async () => {
    await withDatabase(async db => {
      const chapter = "一\r\n回看。\r\n回看。\r\n🌊纸灯。";
      const assertNoPlace = async (source, locator) => {
        db.captureShelfLink({ articleUrl: source });
        const read = await createQueuedReading({ database: db, extract: async () =>
          ({ title: "纸灯", content: "<p>回看。</p>", textContent: chapter }) }).open(source);
        const result = db.keepQueuedCopy(source, read.copyRevision, locator);
        assert.equal(result.created, true);
        assert.equal(result.placeKept, false);
        assert.equal(db.openSavedReread(result.id).savedOffset, null);
      };
      const base = "https://paper.invalid/day/";
      await assertNoPlace(base+"repeat", { passage: "回看。", within: 1 });
      await assertNoPlace(base+"unmatched", { passage: "不存在", within: 1 });
      await assertNoPlace(base+"percent", { progressPercent: 77 });
      await assertNoPlace(base+"surrogate", { passage: "🌊纸灯。", within: 1 });
      await assertNoPlace(base+"out", { passage: "🌊纸灯。", within: 99 });
      assert.equal(db.countPortableArticles().ready, 5, "identical words from different sources are distinct");
      const source = base+"same";
      db.captureShelfLink({ articleUrl: source });
      const read = await createQueuedReading({ database: db, extract: async () =>
        ({ title: "新标题", content: "<p>回看。</p>", textContent: chapter }) }).open(source);
      const imported = db.saveLocalArticle({ title: "相同正文", text: chapter.replaceAll("\r\n", "\n"), sourceUrl: source });
      assert.deepEqual(db.keepQueuedCopy(source, read.copyRevision, { passage: "🌊纸灯。", within: 2 }),
        { id: imported.id, created: false });
      assert.equal(db.getArticle(imported.id).title, "相同正文");
      assert.equal(db.openSavedReread(imported.id).savedOffset, null);
      assert.equal(db.countPortableArticles().ready, 6);
    });
  });

  test("legacy queue metadata cannot break the backup; no body changes, including significant whitespace", async () => {
    const { makeBackup, parseBackup } = require("../src/main/services/portableLibrary");
    const { createHash } = require("node:crypto");
    await withDatabase(async db => {
      const text = "  原文。\r\n带空白 🌊  ", revision = createHash("sha256").update(text).digest("hex");
      const fixtures = [
        ["\0  ", "  备用标题  ", "备用标题"], ["\0  ", "\0", "legacy.invalid"],
        ["旧\0标题", null, "旧 标题"], ["甲".repeat(599) + "🌊尾", null, "甲".repeat(599)]
      ];
      for (const [n,[raw, fallback, expected]] of fixtures.entries()) {
        const url = "https://legacy.invalid/day/" + n;
        db.captureShelfLink({ articleUrl: url });
        db.saveQueuedCopy(url, { site: { title: "来源" }, article: { url, title: fallback },
          readerArticle: { url, title: raw, textContent: text, content: "<p>原文。</p>" } });
        const kept = db.keepQueuedCopy(url, revision);
        assert.equal(kept.created, true); assert.equal(db.getArticle(kept.id).title, expected);
      }
      const bundle = parseBackup(makeBackup(db.iteratePortableArticles()).bytes);
      assert.deepEqual(bundle.entries.map(e => e.title), fixtures.map(f => f[2]));
      assert.ok(bundle.entries.every(e => e.text === text));
    });
  });

  test("backup preview and restore agree with keep on source and normalized paragraphs, in either order", async () => {
    await withDatabase(async db => {
      const savedAt="2026-01-01T00:00:00.000Z", stored="第一段。\r\n第二段。", sourceUrl="https://local.invalid/restore";
      db.captureShelfLink({articleUrl:sourceUrl});
      const read=await createQueuedReading({database:db, extract:async()=>({title:"原题",content:"<p>第一段。</p>",textContent:stored})}).open(sourceUrl);
      const kept=db.keepQueuedCopy(sourceUrl,read.copyRevision,{passage:"第二段。",within:1});
      const copy={title:"别盖原题",sourceUrl,text:stored.replaceAll("\r\n","\n"),savedAt,place:{offset:2,savedAt}};
      const distinct={...copy,text:copy.text+"附记"};
      const other={...copy,sourceUrl:"https://another.invalid/same-words"};
      const batch=[copy,distinct,{...distinct,text:distinct.text.replaceAll("\n","\r")},other];
      assert.deepEqual([db.previewPortableArticles(batch).added,db.previewPortableArticles(batch).skipped],[2,2]);
      assert.deepEqual(db.restorePortableArticles(batch),{added:2,skipped:2});
      assert.equal(db.getArticle(kept.id).title,"原题");
      assert.equal(db.openSavedReread(kept.id).savedOffset, stored.indexOf("第二段。")+1);
      assert.equal(db.openSavedReread(kept.id).text, stored);
      assert.equal(db.countPortableArticles().ready,3);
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
