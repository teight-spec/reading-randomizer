const { JSDOM } = require("jsdom");
const { asRange, buildIndex, matchIndex } = require("../src/renderer/documentFind");

module.exports = function ({ test, fs, path, assert }) {
  test("document lookup maps a literal across styled text and spaces without changing nodes", () => {
    const { window } = new JSDOM('<main><h1>Outside</h1><div id="body"><p>秋日<strong>的</strong>海上　灯塔</p><p>ECHO <a href="https://example.invalid">and</a><br> 🌊</p><p>echo&nbsp;and 🌊</p><span hidden>Outside</span></div></main>');
    try {
      const root = window.document.getElementById("body");
      const html = root.innerHTML, index = buildIndex(root);
      const find = term => matchIndex(index, term);
      assert.equal(find("Outside").offsets.length, 0);
      assert.equal(find("秋日的海上 灯塔").offsets.length, 1);
      const hit = find("echo  \n and 🌊");
      assert.equal(hit.offsets.length, 2);
      assert.equal(asRange(index, hit.offsets[0], hit.query.length).toString(), "ECHO and 🌊");
      assert.equal(asRange(index, hit.offsets[1], hit.query.length).toString(), "echo\u00A0and 🌊");
      assert.equal(root.innerHTML, html);
    } finally { window.close(); }
  });

  test("document lookup bounds indexing and result counts and never clips a surrogate pair", () => {
    const { window } = new JSDOM('<div><p>abc🌊123456</p><p>A A A A A A</p></div>');
    try {
      const root = window.document.querySelector("div");
      assert.deepEqual(buildIndex(root, { maxChars: 4 }).text, "abc");
      assert.equal(buildIndex(root, { maxChars: 5 }).partial, true);
      assert.equal(buildIndex(root,{ maxNodes: 2 }).partial, true);
      assert.deepEqual(matchIndex(buildIndex(root),"A",2),{query:"a",offsets:[0,12],extra:true});
    } finally { window.close(); }
  });

  test("IME waits for committed text; keyboard lookup returns to the opener and exits before the reader", async () => {
    const html = await fs.readFile(path.join(__dirname,"../src/renderer/index.html"),"utf8");
    const dom = new JSDOM(html,{runScripts:"outside-only"});
    const w = dom.window, d = w.document, $ = (id) => d.getElementById(id);
    try {
      w.eval(await fs.readFile(path.join(__dirname,"../src/renderer/documentFind.js"),"utf8"));
      const scroller = $("readerModeView"), content = $("readerArticle");
      content.innerHTML = "<p>海风从西边来。海风又停了。</p>";
      let captures = 0;
      const accepted = [];
      const find = w.DocumentFind.configure({ slot:$("articleFindSlot"),toggle:$("articleFindToggle"),scroll:scroller,
        onStart: () => { captures++; }, onStop: state => accepted.push(state) });
      find.setBody(content);
      scroller.scrollTop = 120;
      const key = (el, key, extra) => el.dispatchEvent(new w.KeyboardEvent("keydown",{bubbles:true,cancelable:true,key,...extra}));
      scroller.focus();
      assert.equal(key(scroller,"f",{metaKey:true}),false);
      const field = $("articleFind");
      assert.equal(d.activeElement,field);
      assert.equal(captures,1);
      field.dispatchEvent(new w.CompositionEvent("compositionstart"));
      field.value = "海风";
      field.dispatchEvent(new w.InputEvent("input",{isComposing:true}));
      await new Promise(r => setTimeout(r,55));
      assert.equal($("articleHits").textContent,"");
      field.dispatchEvent(new w.CompositionEvent("compositionend"));
      await new Promise(r => setTimeout(r,65));
      assert.equal($("articleHits").textContent,"1 / 2");
      assert.equal($("articleLive").textContent,"第 1 处，共 2 处");
      assert.equal(key(field,"Enter"),false);
      assert.equal($("articleHits").textContent,"2 / 2");
      find.setBody(content);
      assert.deepEqual(accepted,[false]);
      assert.equal(field.value,"");
      assert.equal(scroller.scrollTop,120);
      scroller.focus();
      key(scroller,"f",{metaKey:true});
      assert.equal(key(field,"Escape"),false);
      assert.equal(d.activeElement,scroller);
      assert.equal($("articleFindToggle").getAttribute("aria-expanded"),"false");
      assert.equal(content.textContent,"海风从西边来。海风又停了。");
    } finally { w.close(); }
  });

  test("Today lets the first Command-F search the rendered body while the origin inspection is pending", async () => {
    const dir = path.join(__dirname, "../src/renderer");
    const dom = new JSDOM(await fs.readFile(path.join(dir, "index.html"), "utf8"),
      { runScripts: "outside-only", pretendToBeVisual: true, url: "https://reader.invalid/" });
    const w = dom.window, d = w.document, $ = id => d.getElementById(id);
    let inspectStarted = false, releaseInspection;
    const inspection = new Promise(resolve => { releaseInspection = resolve; });
    const article = { title: "独立于原文检查", url: "https://fixture.invalid/day" };
    const site = { id: "site", title: "fixture", url: "https://fixture.invalid/", domain: "fixture.invalid" };
    w.readerApi = {
      getSiteTree: async () => [], listBypassSources: async () => [],
      getReaderSettings: async () => ({}),
      openReadingLoop: async () => ({ mode: "resume", site, article,
        readerArticle: { ...article, textContent: "早潮和晚潮。", content: "<p>早潮和晚潮。</p>" } }),
      inspectArticle: () => { inspectStarted = true; return inspection; }
    };
    function shortcut() {
      return d.activeElement.dispatchEvent(new w.KeyboardEvent("keydown", {
        key: "f", code: "KeyF", metaKey: true, bubbles: true, cancelable: true
      }));
    }
    try {
      for (const name of ["readingAnchor", "documentFind", "nextReadingSession", "readerUtils", "app"]) {
        w.eval(await fs.readFile(path.join(dir, name + ".js"), "utf8"));
      }
      for (let n = 0; !inspectStarted && n < 40; n++) await new Promise(resolve => setImmediate(resolve));
      assert.equal(inspectStarted, true, $("status").textContent);
      assert.equal(d.querySelector(".document-prose").textContent, "早潮和晚潮。");
      assert.equal($("nextButton").disabled, false, "next is not blocked by background origin inspection");
      $("readerModeView").focus();
      assert.equal(shortcut(), false, "the first shortcut is consumed; no retry is needed");
      assert.equal(d.activeElement, $("articleFind"));
      assert.equal($("articleFindSlot").hidden, false);
      releaseInspection({ outcome: "no_paywall", paywalled: false });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal($("nextButton").disabled, false);
      assert.equal(d.activeElement, $("articleFind"), "a late probe cannot steal the reader’s focus");
      $("articleDone").click();
      assert.equal(d.activeElement, $("readerModeView"));
      $("readerModeView").classList.add("hidden");
      assert.equal(shortcut(), true, "a hidden daily reader must not consume global find");
      assert.equal($("articleFindSlot").hidden, true);
    } finally {
      releaseInspection({ outcome: "no_paywall" });
      w.close();
    }
  });

  test("live progress flushes the pre-lookup anchor and excludes lookup depth and dwell", async () => {
    const dom = new JSDOM("<article></article>", { runScripts:"outside-only",pretendToBeVisual:true });
    const w = dom.window, scroll = w.document.querySelector("article"), writes = [];
    try {
      w.eval(await fs.readFile(path.join(__dirname,"../src/renderer/readingTracker.js"),"utf8"));
      Object.defineProperties(scroll,{scrollHeight:{value:10_000},clientHeight:{value:300}});
      w.readerApi={saveReadingProgress:async payload=>{ writes.push(payload); return {}; }};
      const progress = w.ReaderProgressTracker;
      progress.configure({scrollElement:scroll,isReaderVisible:()=>true,getContext:()=>({articleUrl:"https://example.invalid/article"}),
        getAnchor:()=>({kind:"percentage",progressPercent:scroll.scrollTop/100})});
      scroll.scrollTop = 500;
      progress.start();
      const before = progress.getProgressSnapshot();
      progress.pauseForLookup(before.anchor);
      scroll.scrollTop=9700;
      progress.tick();
      await progress.flush();
      assert.equal(progress.canCountScroll(),false);
      assert.equal(writes[0].progressPercent, 5);
      assert.equal(writes[0].maxScrollDepth, before.maxScrollDepth);
      assert.equal(writes[0].bottomDwellMs, 0);
      progress.resumeAfterLookup(true);
      await progress.flush();
      assert.equal(writes.at(-1).progressPercent,97);
      assert.equal(writes.at(-1).maxScrollDepth,before.maxScrollDepth);
      assert.equal(progress.canCountScroll(),false);
      scroll.scrollTop=9800;
      progress.updateScrollDepth();
      assert.equal(progress.canCountScroll(),false, "Resize is not reading");
      progress.recordScrollIntent();
      scroll.scrollTop=9900;
      progress.updateScrollDepth();
      assert.equal(progress.canCountScroll(),true);
      assert.ok(progress.getProgressSnapshot().maxScrollDepth > before.maxScrollDepth);
      await progress.stop();
    } finally { w.close(); }
  });
};
