/* Exercise real Electron IPC and renderer with a synthetic, offline profile. */
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { createState } = require("../src/main/services/readingLoopState");
const { seed, term, timestamp } = require("../tests/fixtures/rereading");

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "suiyue-consumer-check-"));
const profile = path.join(fixture, "profile");
fs.mkdirSync(profile);
process.env.HOME = process.env.USERPROFILE = fixture;
for (const key of ["GROQ_API_KEY", "DEEPL_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY",
  "GOOGLE_CLOUD_TRANSLATE_API_KEY", "GOOGLE_TRANSLATE_API_KEY", "LIBRETRANSLATE_URL"]) delete process.env[key];
process.env.READER_DISABLE_BACKGROUND_WARMUP = "1";
process.env.SUIYUE_LOOP_LOG_FILE = path.join(fixture, "reader.log");
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.setPath("home", fixture);
app.setAppLogsPath(path.join(fixture, "logs"));
app.commandLine.appendSwitch("use-mock-keychain");
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
const db = new KnowledgeDatabase(profile);
seed(db);
db.saveRereadPlace(1, { revision:db.openSavedReread(1).revision, offset:556 });
db.close();
const url = "https://sample.invalid/notes/1";
const state = createState();
state.marksByUrl[url] = [{id:"synthetic-mark", quote:term, note:"测试观测点", createdAt:timestamp}];
fs.writeFileSync(path.join(profile,"reading-loop.json"), JSON.stringify(state));
fs.writeFileSync(path.join(profile,"sites.json"), JSON.stringify({sites:[],onboardingCompleted:true}));

let stage = "startup";
const timeout = setTimeout(() => { console.error(stage+" timed out"); app.exit(1); }, 22_000);
const wait = ms => new Promise(resolve=>setTimeout(resolve, ms));
app.once("browser-window-created", (_event, win) => {
  win.hide();
  win.once("show", () => win.hide());
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once("did-finish-load", async () => {
    const js = script => win.webContents.executeJavaScript(script);
    const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    async function until(condition) {
      for (let n=0;n<100;n++) {
        if (await js(condition)) return;
        await wait(30);
      }
      throw new Error("Condition not met: " + condition);
    }
    try {
      await until("!!window.KnowledgeUI?.elements");
      stage = "open the silent review view";
      assert.equal(await js("Boolean(document.querySelector('#insightsBadge') || document.querySelector('#sidebarStreakPill'))"), false);
      await click("#insightsButton");
      await until("document.querySelector('.recall-card')?.dataset.recallCardId==='mark:synthetic-mark'");
      await until("document.querySelectorAll('#insightsFootprintsSlot .footprint-row').length > 0");
      await click('[data-recall-action="card"]');
      await until("!document.querySelector('#quoteCardModal').classList.contains('hidden')");
      assert.equal(await js("document.querySelector('#quoteCardQuoteInput').value"), term);
      const poster = await js(`(()=>{const c=document.querySelector('#quoteCardCanvas');return {size:[c.width,c.height],signature:c.toDataURL('image/png').startsWith('data:image/png;base64,iVBOR')};})()`);
      assert.ok(poster.size[0]>650 && poster.size[1]>600 && poster.signature);
      await click("#closeQuoteCardModal");
      await until("document.querySelector('#quoteCardModal').classList.contains('hidden')");
      stage = "revisit a saved quote offline";
      await click('[data-recall-action="reread"]');
      await until("document.querySelector('#rereaderHits').textContent==='1 / 2'");
      assert.equal(await js("[...(CSS.highlights.get('suiyue-find-current') || [])][0]?.toString()"), term);
      assert.equal(await js("document.querySelector('#closeRereader').textContent"), "← 返回回顾");
      assert.ok(await js("document.querySelector('#rereaderScroll').scrollTop") > 1000);
      await click("#rereaderNext");
      await until("document.querySelector('#rereaderHits').textContent==='2 / 2'");
      assert.equal(await js("window.readerApi.openSavedReread(1).then(r=>r.savedOffset)"),556);
      await js("document.querySelector('#rereaderScroll').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));");
      await until("document.querySelector('#rereaderFindSlot').hidden && !document.querySelector('#knowledgeRereader').hidden");
      await js("document.querySelector('#rereaderScroll').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));");
      await until("!document.querySelector('#insightsView').classList.contains('hidden') && document.activeElement.dataset.recallAction==='reread'");
      stage = "feedback updates the local review queue once";
      await js(`(()=>{const b=document.querySelector('[data-recall-action="remembered"]');b.click();b.click();})()`);
      await until("document.querySelector('.recall-card')?.dataset.recallCardId!=='mark:synthetic-mark'");
      const insight = await js("window.readerApi.getReadingInsights()");
      assert.equal(insight.recallSummary.reviewedTodayCount,1);
      assert.equal(insight.milestones.totalFinished,137);
      stage = "speech blocks remote default in the production renderer";
      const speech = await js(`(()=>{let calls=[];
        const voiceList=[{name:'Remote default',lang:'en-US',default:true,localService:false}];
        Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>voiceList,cancel(){},speak:u=>calls.push(u.voice?.localService)}});
        Object.defineProperty(window,'SpeechSynthesisUtterance',{value:function(t){this.text=t;}});
        const article=document.createElement('article'),p=document.createElement('p');p.textContent='This text belongs to the test fixture only.';
        article.append(p);const denied=window.VoiceReader.start(article)===false;
        voiceList.push({name:'Mock offline',lang:'en-US',localService:true});
        const allowed=window.VoiceReader.start(article)===true; window.VoiceReader.stop({silent:true});
        return {denied,allowed,calls};})()`);
      assert.deepEqual(speech,{denied:true,allowed:true,calls:[true]});
      const external = await js("performance.getEntriesByType('resource').filter(r=>/^https?:/.test(r.name)).length");
      assert.equal(external,0);
      console.log(JSON.stringify({platform:process.platform,electron:process.versions.electron,poster,offlineHits:2,
        savedPlacePreserved:true,returnedToRecallWithFocus:true,reviewedCount:1,speech,external},null,2));
      clearTimeout(timeout);
      app.quit();
    } catch (error) {
      clearTimeout(timeout);
      console.error(stage,error);
      app.exit(1);
    }
  });
});
require("../src/main/main");
