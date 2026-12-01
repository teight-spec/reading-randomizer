const { JSDOM } = require("jsdom");
const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { seed, term, timestamp, ending, archiveBody } = require("../tests/fixtures/rereading");
const local = require("../src/renderer/localRereader");
const find = require("../src/renderer/documentFind");
module.exports = function ({test, fs, path, assert, os}) {
  async function fixture(run) {
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),"suiyue-reread-ui-"));
    const db=new KnowledgeDatabase(dir); seed(db);
    const html=await fs.readFile(path.join(__dirname,"../src/renderer/index.html"),"utf8");
    const dom=new JSDOM(html,{runScripts:"outside-only"});
    const w=dom.window, $=s=>w.document.querySelector(s);
    const calls={read:[],open:[],save:[]}, statuses=[];
    const api=w.readerApi={
      listKnowledgeCategories:async()=>db.listCategories(), listLibraryPage:async f=>db.listLibraryPage(f),
      getKnowledgeStats:async()=>db.getStats(),getLibraryOverview:async id=>db.getArticle(id,{includeBody:false}),
      openSavedReread:async id=>{calls.read.push(id);return db.openSavedReread(id);},
      getLatestReread:async()=>db.getLatestReread(),
      saveRereadPlace:async(id,place)=>db.saveRereadPlace(id,place),
      openExternalArticle:async url=>calls.open.push(url),
      updateKnowledgeArticle:async(id,p)=>{calls.save.push(id);return db.updateMetadata(id,p,{includeBody:false});}
    };
    try {
      for(const name of ["knowledgeCopy","localRereader","documentFind","knowledgeUi"]) w.eval(await fs.readFile(path.join(__dirname,`../src/renderer/${name}.js`),"utf8"));
      w.KnowledgeUI.configure({setStatus:msg=>statuses.push(msg)}); await w.KnowledgeUI.open();
      await run({db,w,$,ui:w.KnowledgeUI,call:calls,api,statuses});
    } finally {w.close(); db.close(); await fs.rm(dir,{recursive:true,force:true});}
  }
  async function settle(check) {
    for(let i=0;i<50;i++){if(check()) return; await new Promise(resolve=>setTimeout(resolve,10));}
    assert.fail("Fixture UI state did not settle");
  }
  test("reader preserves all archived characters, including newlines, emoji and literal markup",()=>fixture(async({w,$})=>{
    const text="🌊".repeat(601)+"alpha\n\n<strong>标签</strong>\n 渔船ECHO FIN。", node=$("#rereaderBody");
    local.mount(node,text);
    assert.equal(node.textContent,text); assert.equal(node.querySelector("strong"),null);
    const index=find.buildIndex(node);
    assert.equal(find.matchIndex(index,"🎏").offsets.length,0);
    const found = find.matchIndex(index,"ECHO fin");
    assert.equal(found.offsets.length,1);
    assert.equal(find.asRange(index,found.offsets[0],found.query.length).toString(),"ECHO FIN");
    for(const span of local.passages(text)) assert.ok(!/[\uD800-\uDBFF]$/.test(text.slice(span.start,span.end)));
    assert.equal(node.textContent,text);
    const boundary="X".repeat(759)+"aaa"+"X".repeat(40); local.mount(node,boundary);
    // Do not insert a space inside an otherwise exact phrase split for layout.
    assert.equal(node.textContent,boundary);
    const across = find.buildIndex(node, {plainText:true});
    const cut = find.matchIndex(across,"aaa");
    assert.equal(cut.offsets.length,1);
    assert.equal(find.asRange(across,cut.offsets[0],cut.query.length).toString(),"aaa");
  }));
  test("open library, go beyond row 100, reread a late phrase offline and return to the same context",()=>fixture(async({w,$,ui,call})=>{
    const list=$("#knowledgeList");
    while($("[data-knowledge-next]")) await ui.loadMore();
    assert.equal(list.querySelectorAll("[data-knowledge-id]").length,137);
    await ui.select(1); list.scrollTop=322;
    assert.deepEqual(call.read,[]); assert.deepEqual(call.open,[]);
    $('[data-knowledge-action="read"]').click(); await settle(()=>!$("#knowledgeRereader").hidden);
    assert.equal($("#rereaderBody").textContent,archiveBody);
    assert.equal($("#rereaderBody").querySelector("样本"),null);
    assert.equal($("#rereaderBody").textContent.endsWith(ending),true);
    $("#rereaderFindToggle").click(); $("#rereaderFind").value=term; $("#rereaderFind").dispatchEvent(new w.Event("input"));
    await settle(()=>$("#rereaderHits").textContent==="1 / 2");
    assert.equal($("#rereaderHits").textContent,"1 / 2");
    $("#rereaderNext").click(); assert.equal($("#rereaderHits").textContent,"2 / 2");
    $("#closeRereader").click();
    assert.equal($("#knowledgeRereader").hidden,true);
    assert.equal(list.querySelectorAll("[data-knowledge-id]").length,137); assert.equal(list.scrollTop,322);
    assert.equal($('[aria-current="true"]').dataset.knowledgeId,"1");
    assert.equal(w.document.activeElement,$('[data-knowledge-action="read"]'));
    assert.deepEqual(call.read,[1]); assert.deepEqual(call.open,[]);
    $("#knowledgeSearchInput").value=term; await ui.refresh();
    assert.ok($(".knowledge-match").textContent.includes(term));
    $('[data-knowledge-action="read"]').click(); await settle(()=>!$("#knowledgeRereader").hidden);
    assert.equal($("#rereaderHits").textContent,"1 / 2");
    $("#rereaderScroll").dispatchEvent(new w.KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
    assert.equal($("#rereaderFindSlot").hidden,true);
    assert.equal($("#knowledgeRereader").hidden,false);
    $("#rereaderScroll").dispatchEvent(new w.KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
    assert.equal($("#knowledgeSearchInput").value,term);
    assert.equal(list.querySelectorAll("[data-knowledge-id]").length,1);
  }));
  test("late overview, body and search responses never take a newer selection or edit the wrong record",()=>fixture(async({ui,api,$,call,w})=>{
    const overview=api.getLibraryOverview; let done;
    api.getLibraryOverview=async id=>{if(id===1) await new Promise(r=>done=r); return overview(id);};
    const late=ui.select(1); await ui.select(3); done(); await late; api.getLibraryOverview=overview;
    assert.equal($("#knowledgeMetadataForm").dataset.articleId,"3");
    $("#knowledgeMetadataForm").dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true})); await settle(()=>call.save.length===1);
    assert.deepEqual(call.save,[3]); await settle(()=>$("#knowledgeMetadataForm") && $("#knowledgeMetadataForm").dataset.articleId==="3" && $("[data-knowledge-id]"));
    const body=api.openSavedReread; let ready; api.openSavedReread=async id=>{await new Promise(r=>ready=r); return body(id);};
    await ui.select(3); $('[data-knowledge-action="read"]').click(); await settle(()=>typeof ready==="function"); await ui.select(2); ready();
    await new Promise(r=>setTimeout(r,0)); assert.equal($("#knowledgeRereader").hidden,true);
    assert.equal($('[data-knowledge-action="read"]'),null);
    assert.ok($("#knowledgeDetail").textContent.includes("正文未保存"));
    const pg=api.listLibraryPage; let delayed; api.listLibraryPage=async f=>{if(f.query==="旧") await new Promise(r=>delayed=r); return pg(f);};
    $("#knowledgeSearchInput").value="旧"; const a=ui.refresh(); $("#knowledgeSearchInput").value=term; const b=ui.refresh(); await b; delayed(); await a;
    assert.equal($("#knowledgeMetadataForm").dataset.articleId,"1"); assert.equal($(".knowledge-row").dataset.knowledgeId,"1");
  }));
  test("transient page, article and next-page errors can be retried without touching archive records",()=>fixture(async({ui,api,$,call})=>{
    const page=api.listLibraryPage, overview=api.getLibraryOverview;
    api.listLibraryPage=async()=>{throw new Error("local I/O paused");};
    await ui.run(()=>ui.refresh()); assert.ok($("[data-library-retry]")); assert.equal($("#knowledgeMetadataForm"),null);
    api.listLibraryPage=page; $("[data-library-retry]").click(); await settle(()=>!!$("#knowledgeMetadataForm"));
    api.listLibraryPage=async()=>{throw new Error("temporary timeout");}; await ui.run(()=>ui.loadMore()); assert.equal($("[data-knowledge-next]").disabled,false);
    api.listLibraryPage=page; await ui.loadMore();assert.equal($("#knowledgeList").querySelectorAll("[data-knowledge-id]").length,80);
    api.getLibraryOverview=async()=>{throw new Error("unavailable");}; await ui.run(()=>ui.select(133));
    assert.ok($("[data-overview-retry]")); api.getLibraryOverview=overview;$("[data-overview-retry]").click();
    await settle(()=>$("#knowledgeMetadataForm")?.dataset.articleId==="133"); assert.deepEqual(call.save,[]);assert.deepEqual(call.open,[]);
  }));
  test("recall uses the same local reader and can persist a new position after a highlight",()=>fixture(async({db,ui,$,w,call})=>{
    const snapshot=db.openSavedReread(1);
    db.saveRereadPlace(1,{revision:snapshot.revision,offset:556});
    assert.equal(await ui.openArticleInRereader(1,term),true);
    assert.equal($("#rereaderHits").textContent,"1 / 2");
    await ui.flushPlace(); assert.equal(db.openSavedReread(1).savedOffset,556);
    $("#rereaderKeep").click();
    const scroll=$("#rereaderScroll");
    scroll.scrollTop=200;
    const p=$("#rereaderBody p:nth-child(3)");
    Object.defineProperty(p,"getBoundingClientRect",{value:()=>({top:10,bottom:90})});
    const all=Array.from($("#rereaderBody").querySelectorAll("p"));
    all.slice(0,2).forEach(node=>{Object.defineProperty(node,"getBoundingClientRect",{value:()=>({top:-99,bottom:0})});});
    all.slice(3).forEach(node=>{Object.defineProperty(node,"getBoundingClientRect",{value:()=>({top:100,bottom:200})});});
    await ui.flushPlace();
    assert.notEqual(db.openSavedReread(1).savedOffset,556);
    $("#closeRereader").click(); assert.ok($("#knowledgeRereader").hidden);
    assert.deepEqual(call.open,[]);
  }));
  test("metadata-only results start at the top without fabricated matches, unavailable and empty searches remain usable",()=>fixture(async({ui,$})=>{
    $("#knowledgeSearchInput").value="Writer 2";await ui.refresh();await ui.select(20);
    assert.equal($(".knowledge-match"),null);$('[data-knowledge-action="read"]').click();
    await settle(()=>!$("#knowledgeRereader").hidden);
    assert.equal($("#rereaderFindSlot").hidden,true); assert.equal($("#rereaderHits").textContent,"");
    $("#closeRereader").click();$("#knowledgeSearchInput").value="不存在的词";await ui.refresh();
    assert.equal($(".knowledge-row"),null);assert.ok($("#knowledgeDetail").textContent.includes("筛选"));
    $("#knowledgeSearchInput").value="";await ui.refresh();assert.ok($(".knowledge-row"));
  }));
};
