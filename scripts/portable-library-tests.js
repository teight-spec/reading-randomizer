module.exports = function registerPortableLibraryTests({ test, fs, path, assert, os }) {
  const { DatabaseSync } = require("node:sqlite");
  const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
  const { createBackupController, makeBackup, parseBackup, writeNewBackup, MAX_BYTES } = require("../src/main/services/portableLibrary");
  const savedAt = "2026-11-02T10:30:00.000Z";
  const placeAt = "2026-11-03T12:40:00.000Z";
  const sourceUrl = "https://references.invalid/grounded";
  const text = "石桥与夜灯。\n\n这是 🌒 合成词句：泥痕和苔藓。";
  const offset = text.indexOf("泥痕");
  function seeded(source) {
    const first = source.saveLocalArticle({ title: "雨后的石桥", text, sourceUrl });
    source.db.prepare("UPDATE articles SET completed_at = ? WHERE id = ?").run(savedAt, first.id);
    const revision = source.openSavedReread(first.id).revision;
    source.saveRereadPlace(first.id, { revision, offset });
    source.db.prepare("UPDATE reread_places SET updated_at = ? WHERE article_id = ?").run(placeAt, first.id);
    return first;
  }
  async function withDatabases(callback) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "suiyue-portability-test-"));
    const source = new KnowledgeDatabase(path.join(root, "source"), { DatabaseSyncImpl: DatabaseSync });
    const destination = new KnowledgeDatabase(path.join(root, "destination"), { DatabaseSyncImpl: DatabaseSync });
    try { await callback(root, source, destination); }
    finally { source.close(); destination.close(); await fs.rm(root, { recursive: true, force: true }); }
  }
  const dialogTo = (filePath) => async (_window, options) => {
    assert.match(options.defaultPath, /^随阅正文备份-/);
    return { canceled: false, filePath };
  };

  test("explicit portable backup writes a private file and restores the exact text, date, attribution and place", async () => {
    await withDatabases(async (root, source, dest) => {
      const archive = path.join(root, "offline-backup.json");
      const original = seeded(source);
      source.db.prepare("INSERT INTO articles (canonical_url, original_url, title, completed_at, created_at, updated_at, knowledge_status) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        "https://unavailable.invalid/", "https://unavailable.invalid/", "仅有书目信息", savedAt, savedAt, savedAt, "content_missing");
      await fs.writeFile(path.join(root, "source", "secure-settings.json"), '{"secret":"not a part of the backup"}');
      const exporter = createBackupController({ database: source, saveDialog: dialogTo(archive) });
      assert.deepEqual(await exporter.export(), { count: 1, omitted: 1, name: "offline-backup.json" });
      const bytes = await fs.readFile(archive);
      assert.equal((await fs.stat(archive)).mode & 0o777, 0o600);
      assert.equal(bytes.includes("not a part"), false);
      assert.equal(bytes.includes("仅有书目信息"), false);
      const entry = parseBackup(bytes).entries[0];
      assert.deepEqual(entry, { title: "雨后的石桥", text, sourceUrl, savedAt, place: { offset, savedAt: placeAt } });
      source.removeLocalArticle(original.id);
      const restore = createBackupController({ database: dest });
      const preview = restore.prepare(bytes);
      assert.deepEqual([preview.added, preview.skipped, preview.titles], [1, 0, ["雨后的石桥"]]);
      assert.equal(dest.getStats().total, 0);
      assert.deepEqual(restore.apply(preview.token), { added: 1, skipped: 0 });
      assert.equal(restore.apply(preview.token).error, "expired");
      const [row] = dest.listLibraryPage({ query: "泥痕和苔藓" }).articles;
      assert.equal(row.completedAt, savedAt);
      assert.equal(row.originalUrl, sourceUrl);
      assert.equal(dest.openSavedReread(row.id).text, text);
      assert.equal(dest.openSavedReread(row.id).savedOffset, offset);
      assert.equal(dest.getStats().localImports, 1);
      assert.equal(dest.getInsightsDataset().articles.length, 0);
      assert.equal(dest.db.prepare("SELECT COUNT(*) AS count FROM analysis_jobs").get().count, 0);
      assert.equal(dest.getLatestReread().updatedAt, placeAt);
    });
  });

  test("portable backup restores the article without exporting or deleting private marks", async () => {
    const { ReadingLoopStore } = require("../src/main/services/readingLoopStore");
    const { addMarkToState, marksFor } = require("../src/main/services/readingMarks");
    await withDatabases(async (root, source, dest) => {
      seeded(source);
      const sourceMarks = new ReadingLoopStore(path.join(root, "source"));
      const destMarks = new ReadingLoopStore(path.join(root, "destination"));
      const quote = "泥痕和苔藓";
      const note = "合成私密批注：不要导出";
      await sourceMarks.mutate((state) => addMarkToState(state, sourceUrl, { quote, note }));
      assert.equal(marksFor(await sourceMarks.load(), sourceUrl)[0].note, note);
      const before = await fs.readFile(sourceMarks.filePath);
      const file = path.join(root, "notes-scope.json");
      const exporter = createBackupController({ database: source, saveDialog: dialogTo(file) });
      assert.equal((await exporter.export()).count, 1);
      const bytes = await fs.readFile(file);
      assert.equal(bytes.includes(note), false);
      const importer = createBackupController({ database: dest });
      assert.deepEqual(importer.apply(importer.prepare(bytes).token), { added: 1, skipped: 0 });
      const [article] = dest.listLibraryPage({ query: quote }).articles;
      assert.equal(dest.openSavedReread(article.id).savedOffset, offset);
      assert.deepEqual(marksFor(await destMarks.load(), sourceUrl), []);
      assert.deepEqual(await fs.readFile(sourceMarks.filePath), before);
    });
  });

  test("duplicated recovery preserves the reader's current article and position, but keeps distinct attributions", async () => {
    await withDatabases(async (_root, source, dest) => {
      seeded(source);
      source.restorePortableArticles([{ title: "同文另一个出处", text, sourceUrl: "https://another.invalid/edition", savedAt, place: null }]);
      const existing = dest.saveLocalArticle({ title: "保留我的题目", text, sourceUrl });
      dest.saveRereadPlace(existing.id, { revision: dest.openSavedReread(existing.id).revision, offset: 2 });
      const { bytes } = makeBackup(source.iteratePortableArticles());
      const c = createBackupController({ database: dest });
      let preview = c.prepare(bytes);
      assert.deepEqual([preview.added, preview.skipped], [1, 1]);
      assert.deepEqual(c.apply(preview.token), { added: 1, skipped: 1 });
      preview = c.prepare(bytes);
      assert.deepEqual([preview.added, preview.skipped], [0, 2]);
      assert.deepEqual(c.apply(preview.token), { added: 0, skipped: 2 });
      assert.equal(dest.getArticle(existing.id).title, "保留我的题目");
      assert.equal(dest.openSavedReread(existing.id).savedOffset, 2);
      assert.equal(dest.getStats().total, 2);
    });
  });

  test("a cancelled, mismatched or damaged backup never reaches the database", async () => {
    await withDatabases(async (_root, source, dest) => {
      seeded(source);
      const { bytes } = makeBackup(source.iteratePortableArticles());
      const c = createBackupController({ database: dest });
      const preview = c.prepare(bytes);
      c.clear();
      assert.equal(c.apply(preview.token).error, "expired");
      assert.equal(c.prepare(Buffer.from([0x90, 0xff])).error, "invalid");
      const damaged = JSON.parse(bytes.toString());
      damaged.entries[0].text += "转码错误";
      assert.equal(c.prepare(Buffer.from(JSON.stringify(damaged))).error, "checksum");
      damaged.version = 20;
      assert.equal(c.prepare(Buffer.from(JSON.stringify(damaged))).error, "version");
      assert.equal(c.prepare(new Uint8Array(MAX_BYTES + 1)).error, "too-large");
      assert.equal(dest.getStats().total, 0);
    });
  });

  test("a failed multi-article restoration rolls back and the same preview can retry", async () => {
    await withDatabases(async (_root, source, dest) => {
      seeded(source);
      source.saveLocalArticle({ title: "第二篇", text: "另一篇只有这一句。", sourceUrl });
      const { bytes } = makeBackup(source.iteratePortableArticles());
      const c = createBackupController({ database: dest });
      dest.db.exec(`CREATE TRIGGER stop_synthetic_restore BEFORE INSERT ON articles WHEN NEW.title = '第二篇'
        BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`);
      const preview = c.prepare(bytes);
      assert.deepEqual(c.apply(preview.token), { error: "restore" });
      assert.equal(dest.getStats().total, 0);
      assert.equal(dest.db.prepare("SELECT COUNT(*) AS count FROM reread_places").get().count, 0);
      dest.db.exec("DROP TRIGGER stop_synthetic_restore");
      assert.deepEqual(c.apply(preview.token), { added: 2, skipped: 0 });
    });
  });

  test("backup write refuses to clobber and cancelling the native chooser writes no file", async () => {
    await withDatabases(async (root, source) => {
      seeded(source);
      const dir = path.join(root, "Export");
      await fs.mkdir(dir, { mode: 0o755 });
      const archive = path.join(dir, "untouched.json");
      await fs.writeFile(archive, "existing data");
      await assert.rejects(writeNewBackup(archive, Buffer.from("new data")), { code: "exists" });
      assert.equal(await fs.readFile(archive, "utf8"), "existing data");
      assert.equal((await fs.stat(dir)).mode & 0o777, 0o755);
      const c = createBackupController({ database: source, saveDialog: async () => ({ canceled: true }) });
      assert.equal((await c.export()).cancelled, true);
      assert.deepEqual(await fs.readdir(dir), ["untouched.json"]);
    });
  });
};
