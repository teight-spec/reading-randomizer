/* Production Electron main/preload/renderer. Two fresh processes, no website or AI calls. */
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const term = "海港识别码 58%_";
const title = "晚潮在窗下";
const body = [title, ...Array.from({length:110}, (_,i) =>
  `第 ${i+1} 段。从港口出发的小船，在暮色中沿堤岸打了个转。我们用一支笔记下天色、潮位和来往的时间。`),
  `${term} 在本页末段。它只存在于合成馆藏中。`].join("\n\n");
const sourceUrl = "https://attribution.invalid/late-tide";
function chromePath(home) {
  if (process.platform === "darwin") return path.join(home,"Library","Application Support","Google","Chrome","Default","Bookmarks");
  if (process.platform === "win32") return path.join(home,"AppData","Local","Google","Chrome","User Data","Default","Bookmarks");
  return path.join(home,".config","google-chrome","Default","Bookmarks");
}
if (!process.versions.electron) {
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),"suiyue-first-value-"));
  const profile=path.join(fixture,"profile");
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(fixture,"fixture.json"),JSON.stringify({key:"first-value-check-v1"}));
  const bookmarks=chromePath(fixture);
  fs.mkdirSync(path.dirname(bookmarks),{recursive:true});
  // First run must succeed even while the mock file is unparseable.
  fs.writeFileSync(bookmarks,"{incomplete local test");
  const env={...process.env,SUIYUE_FIRST_VALUE_FIXTURE:fixture,READER_DISABLE_BACKGROUND_WARMUP:"1"};
  for(const key of ["GROQ_API_KEY","DEEPL_API_KEY","OPENAI_API_KEY","ANTHROPIC_API_KEY",
    "GOOGLE_CLOUD_TRANSLATE_API_KEY","GOOGLE_TRANSLATE_API_KEY","LIBRETRANSLATE_URL"]) delete env[key];
  for (const mode of ["capture","reopen"]) {
    const run=spawnSync(require("electron"),["--use-mock-keychain",__filename],{
      env:{...env,SUIYUE_FIRST_VALUE_MODE:mode},stdio:"inherit",timeout:32_000
    });
    if(run.error) throw run.error;
    assert.equal(run.status,0,mode+" did not pass");
    const db=new KnowledgeDatabase(profile);
    assert.equal(db.getStats().localImports,1);
    assert.equal(db.getStats().total,1);
    assert.equal(db.getStats().pending,0);
    assert.equal(db.getInsightsDataset().articles.length,0);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM analysis_jobs").get().n,0);
    const [article]=db.listLibraryPage({query:term}).articles;
    assert.equal(article.title,title);
    assert.equal(article.originalUrl,sourceUrl);
    assert.equal(db.getLibraryText(article.id),body);
    db.close();
  }
  const result=fs.readFileSync(path.join(fixture,"result.json"),"utf8");
  if (process.env.SUIYUE_FIRST_VALUE_REPORT) fs.writeFileSync(process.env.SUIYUE_FIRST_VALUE_REPORT,result);
  console.log(result);
  fs.rmSync(fixture,{recursive:true,force:true});
} else {
  const {app}=require("electron");
  const fixture=process.env.SUIYUE_FIRST_VALUE_FIXTURE, mode=process.env.SUIYUE_FIRST_VALUE_MODE;
  assert.equal(path.dirname(fixture),os.tmpdir());
  assert.ok(path.basename(fixture).startsWith("suiyue-first-value-"));
  assert.equal(JSON.parse(fs.readFileSync(path.join(fixture,"fixture.json"),"utf8")).key,"first-value-check-v1");
  assert.ok(["capture","reopen"].includes(mode));
  const profile=path.join(fixture,"profile");
  process.env.HOME=process.env.USERPROFILE=fixture;
  process.env.SUIYUE_LOOP_LOG_FILE=path.join(fixture,"loop.log");
  app.setPath("userData",profile);
  app.setPath("sessionData",profile);
  app.setPath("home",fixture);
  app.setAppLogsPath(path.join(fixture,"logs"));
  app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
  let stage="boot";
  const timeout=setTimeout(()=>{console.error(stage+" timed out");app.exit(1);},25_000);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  app.once("browser-window-created",(_event,win)=>{
    win.hide(); win.once("show",()=>win.hide()); win.webContents.setBackgroundThrottling(false);
    if(mode==="capture") win.setSize(980,680);
    win.webContents.once("did-finish-load",async()=>{
      const js=code=>win.webContents.executeJavaScript(code);
      const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
      async function until(check) {
        for(let n=0;n<120;n++){if(await js(check))return;await wait(30);}
        throw new Error("Condition not met: "+check);
      }
      async function picture(name) {
        const dir = process.env.SUIYUE_FIRST_VALUE_SCREENSHOTS;
        if (!dir) return;
        let timer;
        try {
          await wait(120);
          const image = await Promise.race([
            win.webContents.capturePage(undefined,{stayHidden:true}),
            new Promise(resolve=>{ timer=setTimeout(()=>resolve(null),1500); })
          ]);
          if (image && !image.isEmpty()) {
            fs.mkdirSync(dir,{recursive:true});
            fs.writeFileSync(path.join(dir,name+".png"),image.toPNG());
          }
        } catch { /* screenshot is optional evidence, never a test gate */ }
        finally { clearTimeout(timer); }
      }
      try {
        if(mode==="capture") {
          stage="unconfigured first launch";
          await until("!document.querySelector('#onboardingView').classList.contains('hidden')");
          assert.equal(await js("window.readerApi.getOnboardingState().then(r=>r.folders)"),undefined);
          assert.equal(await js("document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight"),true);
          assert.equal(await js("getComputedStyle(document.querySelector('.topbar')).display"),"none");
          await picture("01-welcome");
          await click('#onboardingStepWelcome [data-local-intake="sample"]');
          await until("document.querySelector('#localIntakeDialog').open && !document.querySelector('#localIntakePreview').hidden");
          assert.match(await js("document.querySelector('#localIntakeHeading-preview').textContent"),/把长椅留给傍晚/);
          assert.match(await js("document.querySelector('#localIntakeProse').textContent"),/让人起身/);
          assert.equal((await js("window.readerApi.getKnowledgeStats()")).total,0);
          assert.equal(await js("document.querySelector('#localIntakeKeep').hidden"),true);
          assert.equal(await js("document.activeElement.id"),"localIntakeHeading-preview");
          assert.equal(await js("document.querySelector('#localIntakeDialog').getBoundingClientRect().width<innerWidth"),true);
          await picture("02-sample");
          await click("#localIntakeClose");
          stage="bookmarks only on request";
          fs.writeFileSync(chromePath(fixture),JSON.stringify({roots:{bookmark_bar:{type:"folder",name:"仅测试书签",children:[{type:"url",name:"示例文章",url:"https://bookmark.invalid/article"}]}}}));
          await click("#onboardingStartButton");
          await until("!document.querySelector('#onboardingStepFolders').classList.contains('hidden') && document.querySelector('#bookmarkFolderTree').textContent.includes('仅测试书签')");
          assert.equal((await js("window.readerApi.getOnboardingState()")).siteCount,0);
          await click('#onboardingStepFolders [data-onboarding-back="true"]');
          stage="your own text, preview then explicit save";
          await click('#onboardingStepWelcome [data-local-intake="compose"]');
          await js("document.querySelector('#localIntakeText').value='https://only-a-link.invalid';");
          await click('#localIntakeForm button[type="submit"]');
          assert.match(await js("document.querySelector('#localIntakeError').textContent"),/不会打开网址/);
          await js(`document.querySelector('#localIntakeText').value=${JSON.stringify(body)};
            document.querySelector('#localIntakeSource').value=${JSON.stringify(sourceUrl)};`);
          await click('#localIntakeForm button[type="submit"]');
          await until("!document.querySelector('#localIntakePreview').hidden");
          assert.equal(await js("document.querySelector('#localIntakeHeading-preview').textContent"),title);
          await picture("03-preview");
          assert.equal((await js("window.readerApi.getKnowledgeStats()")).total,0);
          await js("const b=document.getElementById('localIntakeKeep');b.click();b.click();");
          await until("!document.querySelector('#localIntakeSaved').hidden");
          assert.equal((await js("window.readerApi.getKnowledgeStats()")).localImports,1);
          assert.match(await js("document.querySelector('#issueNumber').textContent"),/第 1 期/);
          await click("#localIntakeSaved");
          await until("!document.querySelector('#knowledgeRereader').hidden");
          assert.equal(await js("document.querySelector('#rereaderTitle').textContent"),title);
        } else {
          stage="offline rediscovery after restart";
          await until("!document.querySelector('#knowledgeView').classList.contains('hidden') && !!document.querySelector('[data-knowledge-id]')");
          assert.equal(await js("document.querySelector('#onboardingView').classList.contains('hidden')"),true);
          await js(`(()=>{const i=document.querySelector('#knowledgeSearchInput');i.value=${JSON.stringify(term)};i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
          await until("document.querySelector('.knowledge-match mark')?.textContent.includes('58%_')");
          await click('[data-knowledge-action="read"]');
          await until("document.querySelector('#rereaderHits').textContent==='1 / 1'");
          assert.ok(await js("document.querySelector('#rereaderScroll').scrollTop")>2000);
          assert.equal(await js("[...(CSS.highlights.get('suiyue-find-current') || [])][0]?.toString()"),term);
          await click("#closeRereader");
          assert.equal(await js("document.querySelector('#knowledgeSearchInput').value"),term);
          await click('[data-knowledge-action="remove-local"]');
          await until("!document.querySelector('[data-local-remove-confirmation]').hidden");
          await click('[data-knowledge-action="cancel-remove-local"]');
          assert.equal(await js("document.querySelector('[data-local-remove-confirmation]').hidden"),true);
          assert.match(await js("document.querySelector('#issueNumber').textContent"),/第 1 期/);
          const external=await js("performance.getEntriesByType('resource').filter(r=>/^https?:/.test(r.name)).length");
          assert.equal(external,0);
          fs.writeFileSync(path.join(fixture,"result.json"),JSON.stringify({
            platform:process.platform,electron:process.versions.electron,offlineSample:true,bookmarksOptIn:true,
            previewBeforeSave:true,restarted:true,hit:term,localCopies:1,realCompletionCount:0,analysisJobs:0,externalResources:external
          },null,2));
        }
        clearTimeout(timeout); app.quit();
      } catch(error){clearTimeout(timeout);console.error(stage,error);app.exit(1);}
    });
  });
  require("../src/main/main");
}
