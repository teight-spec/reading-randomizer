const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { validateLocalArticle } = require("../src/main/services/inputValidation");
const { JSDOM } = require("jsdom");

module.exports = function ({test, fs, path, os, assert}) {
  test("local intake is idempotent across restarts, searchable, and has no AI or daily reading effects", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(),"suiyue-intake-unit-"));
    let db = new KnowledgeDatabase(tmp);
    const article = validateLocalArticle({ text:"临海港口\r\n\r\n暂停之前的问题 53%_。\r\n末段。",sourceUrl:"https://attribution.invalid/essay",extra:"discard" });
    try {
      assert.deepEqual(Object.keys(article).sort(), ["sourceUrl","text","title"]);
      assert.equal(article.title, "临海港口");
      const first = db.saveLocalArticle(article);
      const duplicate = db.saveLocalArticle({ ...article, title:"不覆盖已有标题" });
      assert.deepEqual(duplicate, { ...first, created:false });
      assert.equal(db.getArticle(first.id,{includeBody:false}).offlineReadable,true);
      assert.equal(db.getArticle(first.id,{includeBody:false}).originalUrl,article.sourceUrl);
      assert.equal(db.getStats().pending,0);
      assert.equal(db.getStats().localImports,1);
      assert.equal(db.getInsightsDataset().articles.length,0);
      assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM analysis_jobs").get().n,0);
      assert.throws(() => db.retryArticle(first.id), /local only/i);
      assert.equal(db.enqueueAnalysis(first.id),false);
      db.close(); db = new KnowledgeDatabase(tmp);
      const result = db.listLibraryPage({ query:"53%_",status:"local_only" }).articles;
      assert.equal(result.length,1);
      assert.equal(result[0].id,first.id);
      assert.equal(db.openSavedReread(first.id).text,"临海港口\n\n暂停之前的问题 53%_。\n末段。");
      const place = db.openSavedReread(first.id);
      db.saveRereadPlace(first.id,{revision:place.revision,offset:6});
      assert.equal(db.removeLocalArticle(first.id),true);
      assert.equal(db.getLibraryText(first.id),null);
      assert.equal(db.getLatestReread(),null);
      assert.equal(db.removeLocalArticle(first.id),false);
    } finally { db.close(); await fs.rm(tmp,{recursive:true, force:true}); }
  });

  test("local intake validates size and attribution without interpreting markup or requesting a URL", () => {
    assert.throws(() => validateLocalArticle({ text:"  \t\r\n  " }), /invalid/i);
    assert.throws(() => validateLocalArticle({ text:"文".repeat(200001) }), /invalid/i);
    assert.throws(() => validateLocalArticle({ text:"正文", sourceUrl:"file:///tmp/reference" }));
    assert.throws(() => validateLocalArticle({ text:"正文", sourceUrl:"https://reader:test@sample.invalid/" }));
    assert.equal(validateLocalArticle({ text:"正文文字 <书名> 🌊" }).text,"正文文字 <书名> 🌊");
  });

  test("intake preview does not write, and a failed explicit save retains the draft for retry", async () => {
    const source = await fs.readFile(path.join(__dirname,"../src/renderer/index.html"),"utf8");
    const {window:w} = new JSDOM(source,{runScripts:"outside-only"});
    const $ = selector => w.document.querySelector(selector);
    const dialog = $("#localIntakeDialog");
    dialog.showModal=()=>dialog.setAttribute("open","");
    dialog.close=()=>{dialog.removeAttribute("open");dialog.dispatchEvent(new w.Event("close"));};
    const seen=[];
    let attempts=0;
    try {
      for (const script of ["starterEssay","localRereader","documentFind","localIntake"])
        w.eval(await fs.readFile(path.join(__dirname,`../src/renderer/${script}.js`),"utf8"));
      w.LocalIntake.configure({
        save:async payload=>{ seen.push(payload); if(++attempts===1) throw new Error("Temporary I/O"); return {id:42,created:true}; },
        openSaved:async id=>seen.push(id)
      });
      w.LocalIntake.sample();
      assert.ok(dialog.querySelector("#localIntakeProse").textContent.includes("可以让人起身"));
      assert.equal(seen.length,0);
      $("#localIntakeAddOwn").click();
      $("#localIntakeText").value="https://not-fetched.invalid/page";
      $("#localIntakeForm").dispatchEvent(new w.Event("submit",{cancelable:true}));
      assert.match($("#localIntakeError").textContent,/不会打开网址/);
      assert.equal($("#localIntakeText").getAttribute("aria-invalid"),"true");
      const body="留住一段想法\n\n这是草稿里的 <题名>，并不是网页。";
      $("#localIntakeText").value=body;
      $("#localIntakeForm").dispatchEvent(new w.Event("submit",{cancelable:true}));
      assert.equal($("#localIntakeProse").textContent,body);
      assert.equal($("#localIntakeProse").querySelector("题名"),null);
      dialog.dispatchEvent(new w.Event("close")); // delayed event from previous run
      assert.equal($("#localIntakeProse").textContent,body);
      assert.equal(seen.length,0);
      $("#localIntakeKeep").click(); await new Promise(r=>setTimeout(r,10));
      assert.match($("#localIntakeNotice").textContent,/可以重试/);
      assert.equal($("#localIntakeText").value,body);
      $("#localIntakeKeep").click(); await new Promise(r=>setTimeout(r,10));
      assert.equal($("#localIntakeSaved").hidden,false);
      $("#localIntakeSaved").click(); await Promise.resolve();
      assert.equal(seen[2],42);
    } finally { w.close(); }
  });
};
