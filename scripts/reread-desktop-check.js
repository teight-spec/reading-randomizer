// Run with Electron, not Node. Data, bookmarks, caches and API configuration
// are isolated. Opens only the production renderer; no website or AI endpoint.
const {app}=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const {KnowledgeDatabase}=require("../src/main/services/knowledgeDatabase");
const {seed, ending}=require("../tests/fixtures/rereading");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"suiyue-desktop-check-"));
const profile=path.join(tmp,"profile"), evidence=process.env.SUIYUE_QA_OUTPUT ? path.resolve(process.env.SUIYUE_QA_OUTPUT) : path.join(tmp,"evidence");
fs.mkdirSync(profile);fs.mkdirSync(evidence,{recursive:true});
process.env.HOME=tmp;process.env.USERPROFILE=tmp;
for(const key of ["GROQ_API_KEY","OPENAI_API_KEY","DEEPL_API_KEY","ANTHROPIC_API_KEY","GOOGLE_CLOUD_TRANSLATE_API_KEY","GOOGLE_TRANSLATE_API_KEY","LIBRETRANSLATE_URL"]) delete process.env[key];
process.env.READER_DISABLE_BACKGROUND_WARMUP="1";process.env.SUIYUE_LOOP_LOG_FILE=path.join(tmp,"reading-loop.log");
app.setPath("userData",profile);app.setPath("sessionData",profile);app.setPath("home",tmp);
app.setAppLogsPath(path.join(tmp,"logs"));
app.commandLine.appendSwitch("use-mock-keychain");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
const db=new KnowledgeDatabase(profile);seed(db);db.close();
fs.writeFileSync(path.join(profile,"sites.json"),JSON.stringify({sites:[],onboardingCompleted:true,selectedBookmarkFolders:[]}));
const timeout=setTimeout(()=>fail(new Error("desktop scenario timed out")),35000);
let stage="startup";
function fail(error){console.error(stage,error);clearTimeout(timeout);app.exit(1);}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.once("browser-window-created",(_ev,win)=>{
  win.hide();win.webContents.setBackgroundThrottling(false);
  win.once("show",()=>win.hide());
  win.webContents.once("did-finish-load",async()=>{
    try{
      const js=expression=>win.webContents.executeJavaScript(expression);
      const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
      async function waitFor(condition) {
        for(let i=0;i<120;i++){if(await js(condition))return;await pause(35);}
        throw new Error("Condition not met: "+condition);
      }
      // macOS can stop producing compositor frames for hidden windows. A
      // screenshot is optional evidence, not a reason to hang the IPC test.
      const screenshots=[];
      let capturesAvailable=true;
      async function capture() {
        let timer;
        try {
          return await Promise.race([
            win.webContents.capturePage(undefined,{stayHidden:true}),
            new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("hidden compositor unavailable")),2000);})
          ]);
        } finally { clearTimeout(timer); }
      }
      async function picture(name) {
        if (!capturesAvailable) return;
        try {
          await capture(); await pause(550); const img=await capture();
          if (!img.isEmpty()) { fs.writeFileSync(path.join(evidence,name+".png"),img.toPNG()); screenshots.push(name); }
        } catch(error) { capturesAvailable=false; console.warn("Skipped optional screenshot:",error.message); }
      }
      stage="initial collection"; await waitFor("!!window.KnowledgeUI?.elements"); await js('if (!window.KnowledgeUI.isOpen()) document.querySelector("#knowledgeButton").click();');
      await waitFor("document.querySelectorAll('[data-knowledge-id]').length===40");
      for(const n of [80,120,137]){await click("[data-knowledge-next]");await waitFor(`document.querySelectorAll('[data-knowledge-id]').length===${n}`);}
      stage="archived selection";await click('[data-knowledge-id="1"]');await waitFor("document.querySelector('#knowledgeMetadataForm')?.dataset.articleId==='1'");
      await click('[data-knowledge-action="read"]');await waitFor("!document.getElementById('knowledgeRereader').hidden");
      assert.ok((await js("document.querySelector('#rereaderBody').textContent")).endsWith(ending));
      await click("#closeRereader");assert.equal(await js("document.querySelectorAll('[data-knowledge-id]').length"),137);
      stage="literal full-text search";await js(`(function(){let e=document.querySelector('#knowledgeSearchInput');e.value=${JSON.stringify("青岬")};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await waitFor("document.querySelectorAll('[data-knowledge-id]').length===1 && !!document.querySelector('.knowledge-match')");
      await waitFor("document.querySelector('#knowledgeMetadataForm')?.dataset.articleId==='1' && document.querySelector('.knowledge-match mark')?.textContent==='青岬'"); await picture("library-match"); await click('[data-knowledge-action="read"]');await waitFor("document.querySelector('#rereaderHits').textContent==='1 / 2'");
      const scrolled=await js("document.getElementById('rereaderScroll').scrollTop"); assert.ok(scrolled>0,"late hit is actually scrolled into view");
      await click("#rereaderNext");await waitFor("document.querySelector('#rereaderHits').textContent==='2 / 2'");await picture("offline-hit");
      const measure=async()=>js(`(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};};return {viewport:[innerWidth,innerHeight], scrollPane:rect(document.querySelector('#rereaderScroll')), mark:rect([...(CSS.highlights.get('suiyue-find-current') || [])][0]), documentWide:document.documentElement.scrollWidth>innerWidth}})()`);
      const metrics=await measure();
      assert.ok(!metrics.documentWide);assert.ok(metrics.mark.y>=metrics.scrollPane.y && metrics.mark.y<metrics.scrollPane.y+metrics.scrollPane.h);
      win.setSize(980,680);await waitFor("innerWidth===980");
      await click("#rereaderPrev");await waitFor("document.querySelector('#rereaderHits').textContent==='1 / 2'");
      const compact=await measure();assert.ok(!compact.documentWide);assert.ok(compact.scrollPane.h>=400);
      assert.equal(await js("getComputedStyle(document.querySelector('.topbar')).display"),"none");
      assert.ok(!(await js("document.querySelector('#status').classList.contains('visible') && document.querySelector('#status').textContent.includes('来源')")));
      await picture("compact-offline-hit");
      await click("#closeRereader");assert.equal(await js("document.querySelector('#knowledgeSearchInput').value"),"青岬");
      // Product iframe/renderer resource activity should remain local.
      const external=await js("performance.getEntriesByType('resource').map(r=>r.name).filter(url=>/^https?:/.test(url))");
      assert.deepEqual(external,[]);
      const report={electron:process.versions.electron,platform:process.platform,articlesReached:137,bodyHits:2,scrolled,externalRendererResources:external.length,screenshots,metrics,compact};
      fs.writeFileSync(path.join(evidence,"desktop.json"),JSON.stringify(report,null,2));console.log(JSON.stringify(report));clearTimeout(timeout);app.exit(0);
    }catch(error){fail(error);}
  });
});
require("../src/main/main");
