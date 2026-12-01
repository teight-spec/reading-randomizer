const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { validateRereadPlace } = require("../src/main/services/inputValidation");
const { trackPlace, codePointStart } = require("../src/renderer/localRereader");
const { seed, archiveBody } = require("../tests/fixtures/rereading");

module.exports = function ({ test, fs, os, path, assert }) {
  async function withLibrary(run) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "suiyue-reread-place-"));
    const db = new KnowledgeDatabase(dir);
    try { seed(db); await run(db, dir); }
    finally { if (db.isOpen()) db.close(); await fs.rm(dir, { recursive:true, force:true }); }
  }
  test("archives persist private independent positions across database reopen, without changing the daily library", () => withLibrary((db, dir) => {
    const stats = db.getStats(), before = db.openSavedReread(1);
    assert.match(before.revision, /^[0-9a-f]{64}$/);
    assert.equal(before.savedOffset, null);
    assert.equal(db.openSavedReread(2), null);
    for (const offset of [0, 28, 117]) assert.equal(db.saveRereadPlace(1, { revision:before.revision, offset }).saved, true);
    assert.equal(db.getArticle(1, { includeBody:false }).hasRereadPlace, true);
    const other = db.openSavedReread(3);
    db.saveRereadPlace(3, { revision:other.revision, offset:4 });
    assert.equal(db.getLatestReread().id, 3);
    assert.deepEqual(db.getStats(), stats);
    db.close();
    const reopened = new KnowledgeDatabase(dir);
    try {
      assert.equal(reopened.openSavedReread(1).savedOffset, 117);
      assert.equal(reopened.openSavedReread(3).savedOffset, 4);
      assert.equal(reopened.saveRereadPlace(3, { revision:other.revision, offset:0 }).saved, true);
      assert.equal(reopened.getLatestReread().id, 1);
      assert.equal(reopened.openSavedReread(3).savedOffset, null);
      assert.deepEqual(reopened.db.prepare("PRAGMA table_info(reread_places)").all().map(c=>c.name),
        ["article_id","revision","text_offset","updated_at"]);
    } finally { reopened.close(); }
  }));
  test("unavailable bodies, invalid positions and same-size legacy repairs do not resurrect stale places", () => withLibrary((db) => {
    const snap = db.openSavedReread(1);
    assert.equal(db.saveRereadPlace(1, { revision:snap.revision, offset:3000000 }).reason, "invalid");
    assert.equal(db.saveRereadPlace(2, { revision:snap.revision, offset:1 }).reason, "stale");
    const valid = validateRereadPlace({ revision:snap.revision, offset:9, omitted:"not persisted" });
    assert.deepEqual(valid,{revision:snap.revision,offset:9});
    for(const value of [null, "1", -1, Number.NaN, 1.3]) assert.throws(() => validateRereadPlace({revision:snap.revision,offset:value}));
    assert.throws(() => validateRereadPlace({revision:"unknown",offset:1}));
    db.saveRereadPlace(1, valid);
    const changed = "秋" + archiveBody.slice(1);
    db.db.prepare("UPDATE articles SET content_text=? WHERE id=1").run(changed);
    assert.equal(db.openSavedReread(1).savedOffset, null);
    assert.equal(db.getLatestReread(), null);
    assert.equal(db.saveRereadPlace(1, valid).reason, "stale");
    assert.equal(db.openSavedReread(1).text, changed);
  }));
  test("300 scroll events coalesce; programmatic search and open don't advance a saved spot", async () => {
    const scroll = new EventTarget();
    let measured = 0;
    scroll.scrollTop = 0;
    const writes = [];
    const tracker = trackPlace({ scroll, delay:10_000, initial:100, readOffset:() => { measured++; return scroll.scrollTop; },
      save:async value=>{ writes.push(value); return {saved:true}; } });
    tracker.pause();
    scroll.scrollTop = 830;
    scroll.dispatchEvent(new Event("scroll"));
    await tracker.flush();
    assert.equal(measured,0);
    tracker.resume();
    for (let i=1;i<=300;i++) {scroll.scrollTop = 830 + i; scroll.dispatchEvent(new Event("scroll"));}
    assert.equal(measured,0, "hot scroll path never measures DOM geometry");
    await tracker.flush();
    assert.deepEqual(writes,[1130]);
    tracker.pause();
    scroll.scrollTop = 0;
    tracker.resume();
    await tracker.dispose();
    assert.deepEqual(writes,[1130]);
    assert.equal(codePointStart("A🌊B",2),1);
  });
  test("checkpoint writes are ordered, failed offsets are retried without disrupting reading", async () => {
    const scroll = new EventTarget();
    scroll.scrollTop = 0;
    const captured = [], failures = [];
    let release;
    const tracker = trackPlace({ scroll, readOffset:() => scroll.scrollTop,
      save: async (offset) => {
        captured.push(offset);
        if (captured.length === 1) return new Promise(resolve => { release = resolve; });
        return {saved:true};
      },
      onError: (error) => failures.push(error.message)
    });
    scroll.scrollTop=55;
    const write1=tracker.flush();
    await Promise.resolve();
    release({saved:false,reason:"temporary"});
    await write1;
    assert.deepEqual(failures,["temporary"]);
    await tracker.flush();
    scroll.scrollTop=91;
    await tracker.dispose();
    assert.deepEqual(captured,[55,55,91]);
  });
};
