/* End-to-end: two real Electron processes, one synthetic archive, no network. */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { seed } = require("../tests/fixtures/rereading");
const section = 212;
const parts = Array.from({ length:512 }, (_, i) =>
  "云岬第" + String(i + 1).padStart(4,"0") + "节。🌊 城市和港口之间，灯光像是在彼此辨认。"
  + " 两个人走到堤岸边，等潮水带走今天留下的脚印。".repeat(3));
const body = [...parts, "孤灯已熄。终点仍在远方。"].join("\n\n");
const firstCharacter = body.indexOf(parts[section - 1]);
const cleanEnv = env => {
  const safe = { ...env, READER_DISABLE_BACKGROUND_WARMUP: "1" };
  for (const key of ["GROQ_API_KEY","OPENAI_API_KEY","DEEPL_API_KEY","ANTHROPIC_API_KEY",
    "GOOGLE_CLOUD_TRANSLATE_API_KEY","GOOGLE_TRANSLATE_API_KEY","LIBRETRANSLATE_URL"]) delete safe[key];
  return safe;
};

if (!process.versions.electron) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "suiyue-continue-"));
  const profile = path.join(fixture,"profile");
  const db = new KnowledgeDatabase(profile);
  seed(db);
  db.db.prepare("UPDATE articles SET content_text=?, content_hash=? WHERE id=1")
    .run(body, createHash("sha256").update(body).digest("hex"));
  db.close();
  fs.writeFileSync(path.join(profile,"sites.json"),JSON.stringify({sites:[],onboardingCompleted:true}));
  fs.writeFileSync(path.join(fixture,"synthetic.json"), JSON.stringify({fixture:"suiyue-reread-check-v1"}));
  for (const phase of ["read","restore"]) {
    const run = spawnSync(require("electron"), ["--use-mock-keychain", __filename], {
      timeout:35_000, stdio:"inherit", env:cleanEnv({ ...process.env, SUIYUE_FIXTURE:fixture, SUIYUE_PHASE:phase })
    });
    if (run.error) throw run.error;
    assert.equal(run.status,0);
    const reopen = new KnowledgeDatabase(profile);
    const place = reopen.openSavedReread(1);
    reopen.close();
    assert.ok(place.savedOffset >= firstCharacter && place.savedOffset < firstCharacter + parts[section-1].length, JSON.stringify({offset:place.savedOffset,firstCharacter}));
  }
  const report = fs.readFileSync(path.join(fixture, "result.json"), "utf8");
  if (process.env.SUIYUE_CONTINUATION_EVIDENCE) fs.writeFileSync(process.env.SUIYUE_CONTINUATION_EVIDENCE,report);
  console.log(report);
  fs.rmSync(fixture,{recursive:true,force:true});
} else {
  const { app } = require("electron");
  const fixture = process.env.SUIYUE_FIXTURE;
  const phase = process.env.SUIYUE_PHASE;
  assert.ok(fixture && path.dirname(fixture) === os.tmpdir() && path.basename(fixture).startsWith("suiyue-continue-"));
  assert.equal(JSON.parse(fs.readFileSync(path.join(fixture,"synthetic.json"),"utf8")).fixture,"suiyue-reread-check-v1");
  assert.ok(["read","restore"].includes(phase));
  const profile = path.join(fixture,"profile");
  process.env.HOME = process.env.USERPROFILE = fixture;
  process.env.SUIYUE_LOOP_LOG_FILE = path.join(fixture,"loop.log");
  app.setPath("userData",profile);
  app.setPath("sessionData",profile);
  app.setPath("home",fixture);
  app.setAppLogsPath(path.join(fixture,"logs"));
  app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");

  let stage = "boot";
  const timeout = setTimeout(() => { console.error(stage + " timed out"); app.exit(1); },25_000);
  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
  app.once("browser-window-created", (_event, win) => {
    win.hide();
    win.once("show",()=>win.hide());
    win.webContents.setBackgroundThrottling(false);
    if (phase === "restore") win.setSize(980,680);
    win.webContents.once("did-finish-load", async () => {
      const js = script => win.webContents.executeJavaScript(script);
      const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
      const filter = value => js(`(()=>{const input=document.querySelector('#knowledgeSearchInput'); input.value=${JSON.stringify(value)}; input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      async function until(script) {
        for(let i=0;i<100;i++){ if(await js(script)) return; await wait(30); }
        throw new Error("Condition not met: " + script);
      }
      const result = await (async () => {
        await until("!!window.KnowledgeUI?.elements");
        await js('if (!window.KnowledgeUI.isOpen()) document.querySelector("#knowledgeButton").click();');
        await until("document.querySelectorAll('[data-knowledge-id]').length===40");
        const scrollOpen = "document.getElementById('rereaderScroll')";
        const title = "追着潮汐的灯塔";
        const view = "!document.querySelector('#knowledgeRereader').hidden";
        if (phase === "read") {
          stage = "scroll and close immediately";
          await filter(title);
          await until("document.querySelector('#knowledgeMetadataForm')?.dataset.articleId==='1'");
          await click('[data-knowledge-action="read"]');
          await until(view);
          assert.equal(await js(scrollOpen + ".scrollTop"),0);
          const y = await js(`(()=>{const sc=${scrollOpen}, p=document.querySelector('#rereaderBody p:nth-child(${section})');sc.scrollTop+=p.getBoundingClientRect().top-sc.getBoundingClientRect().top-10;return sc.scrollTop;})()`);
          assert.ok(y>4000);
          return { close: true };
        }
        stage = "restore at a different width";
        await until("innerWidth===980 && !document.querySelector('#knowledgeContinue').hidden");
        assert.match(await js("document.querySelector('#knowledgeContinue').textContent"),/追着潮汐的灯塔/);
        await click("#knowledgeContinue");
        await until(view);
        const before = (await js("window.readerApi.openSavedReread(1)")).savedOffset;
        assert.ok(before > 0);
        const layout = await js(`(()=>{const sc=${scrollOpen}, p=document.querySelector('#rereaderBody p:nth-child(${section})'), edge=sc.getBoundingClientRect().top, r=p.getBoundingClientRect();return {width:innerWidth,start:r.top-edge,end:r.bottom-edge,scroll:sc.scrollTop};})()`);
        assert.ok(layout.start < 45 && layout.end > 5, JSON.stringify(layout));
        assert.equal(await js("document.activeElement.id"),"rereaderScroll");
        await js("document.getElementById('rereaderScroll').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));");
        await until("document.querySelector('#knowledgeRereader').hidden && document.activeElement.id==='knowledgeContinue'");

        stage = "find near end without changing last place";
        await filter("孤灯已熄");
        await until("document.querySelector('.knowledge-match mark')?.textContent==='孤灯已熄' && !!document.querySelector('[data-knowledge-action=continue]')");
        await click('[data-knowledge-action="read"]');
        await until(view);
        assert.equal(await js("document.querySelector('#rereaderHits').textContent"),"1 / 1");
        assert.ok(await js(scrollOpen + ".scrollTop") > layout.scroll);
        await click("#closeRereader");
        await filter(title);
        await until("!!document.querySelector('[data-knowledge-action=start]')");
        await click('[data-knowledge-action="start"]');
        await until(view);
        assert.equal(await js(scrollOpen + ".scrollTop"),0);
        await js("window.KnowledgeUI.flushPlace()");
        assert.equal((await js("window.readerApi.openSavedReread(1)")).savedOffset, before);
        const external = await js("performance.getEntriesByType('resource').filter(r=>/^https?:/.test(r.name)).length");
        assert.equal(external,0);
        fs.writeFileSync(path.join(fixture,"result.json"), JSON.stringify({
          platform:process.platform, electron:process.versions.electron, paragraphs:parts.length,
          restarted:true, gracefulCloseFlushed:true, originalWidth:1280, restoredWidth:layout.width,
          savedOffset:before, restoredSection:section, sectionTop:layout.start,
          searchAndFromStartPreserveOffset:true, externalRendererResources:external
        },null,2));
        return { close:false };
      })().catch(error => { console.error(stage,error); app.exit(1); return null; });
      if (!result) return;
      clearTimeout(timeout);
      if (result.close) { win.once("closed",()=>app.quit()); win.close(); if (!win.isDestroyed()) win.close(); }
      else app.quit();
    });
  });
  require("../src/main/main");
}
