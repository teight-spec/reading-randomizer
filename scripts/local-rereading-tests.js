const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { validateKnowledgeFilters } = require("../src/main/services/inputValidation");
const { seed, term, timestamp, archiveBody } = require("../tests/fixtures/rereading");
module.exports = function ({test, fs, path, assert, os}) {
  async function withLibrary(fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "suiyue-local-library-"));
    const db = new KnowledgeDatabase(dir);
    try { await fn(db, seed(db)); } finally { db.close(); await fs.rm(dir, { recursive: true, force: true }); }
  }
  test("library keyset includes every older row once across timestamp ties and new arrivals", () => withLibrary((db, insert) => {
    let page = db.listLibraryPage({limit:40}), ids = page.articles.map(a => a.id);
    insert(138, timestamp);
    while (page.before) {
      page = db.listLibraryPage({limit:40, before:page.before});
      ids.push(...page.articles.map(a => a.id));
    }
    assert.deepEqual(ids, Array.from({length:137}, (_, i)=>137-i));
    assert.equal(db.listLibraryPage().articles[0].id, 138);
    assert.throws(() => validateKnowledgeFilters({before:{id:0,completedAt:timestamp}}));
    assert.throws(() => validateKnowledgeFilters({before:{id:1,completedAt:""}}));
  }));
  test("library literal search separates body excerpts from metadata and paginates filtered results", () => withLibrary((db) => {
    for (const q of [term, "%", "_", "LABEL", "<样本>"]) {
      const p = db.listLibraryPage({query:q}); assert.deepEqual(p.articles.map(a=>a.id),[1]);
      assert.ok(p.articles[0].bodyExcerpt.toLowerCase().includes(q.toLowerCase()));
    }
    assert.equal(db.listLibraryPage({query:"writer 1",limit:1}).articles[0].bodyExcerpt,null);
    assert.equal(db.listLibraryPage({query:"潮汐季刊", limit:1}).before.id,137);
    db.updateMetadata(1, {categorySlug:"science-environment",tags:["沿海调研"]});
    assert.equal(db.listLibraryPage({query:"沿海调研",category:"science-environment"}).articles[0].bodyExcerpt,null);
    assert.deepEqual(db.listLibraryPage({query:term,status:"content_missing"}).articles,[]);
  }));
  test("library projections do not ship full text or HTML until explicitly requested", () => withLibrary((db) => {
    const p = db.listLibraryPage({query:term}).articles[0], v=db.getArticle(1,{includeBody:false});
    const saved = db.updateMetadata(1, {tags:["读过"]}, {includeBody:false});
    for(const value of [p,v,saved]) {assert.ok(!("contentHtml" in value)); assert.ok(!("contentText" in value)); assert.ok(!JSON.stringify(value).includes("秋潮观察手记。".repeat(30)));}
    assert.equal(db.getLibraryText(1),archiveBody);
    assert.equal(db.getLibraryText(2),null);
    assert.equal(db.getLibraryText(123456789),null);
    assert.equal(db.getArticle(2,{includeBody:false}).offlineReadable,false);
  }));
};
