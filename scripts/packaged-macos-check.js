// Exercise the actual app bundle, not `electron .`. DevTools uses inherited pipes only, not a listening port.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { setTimeout: sleep } = require("node:timers/promises");
const { DatabaseSync } = require("node:sqlite");
const { ArticleCache } = require("../src/main/services/articleCache");
const { assignCurrent, createState } = require("../src/main/services/readingLoopState");
const { SiteStore } = require("../src/main/services/siteStore");
const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { createBackupController } = require("../src/main/services/portableLibrary");
const manifest = require("../package.json");
const currentMatch = "[...(CSS.highlights.get('suiyue-find-current') || [])][0]?.toString()";

const title = "盐渍海风与站台";
const phrase = "青石标记 Φ-773";
const body = [title, ...Array.from({ length: 45 }, (_, index) =>
  `第 ${index + 1} 段。这是合成正文。列车停在海边，站台上没有人说话。读者只能听见信号机和皮鞋声。`),
  `在这里找得到独一份的 ${phrase}，这是可离线回看的文字。`].join("\n\n");

async function until(label, condition, limit = 16_000) {
  const start = Date.now();
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() - start > limit) throw new Error(`Timed out: ${label}`);
    await sleep(75);
  }
}

function mac(command, args) {
  return execFileSync(`/usr/bin/${command}`, args, { encoding: "utf8", timeout: 60_000 }).trim();
}

function startApp(executable, profile, fixture, { cdp = true } = {}) {
  const args = [`--user-data-dir=${profile}`, "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"];
  if (cdp) args.push("--remote-debugging-pipe");
  const child = spawn(executable, args, {
    cwd: fixture.root,
    env: { PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8", HOME: fixture.home, CFFIXED_USER_HOME: fixture.home,
      TMPDIR: fixture.tmp, READER_DISABLE_BACKGROUND_WARMUP: "1" },
    stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"]
  });
  let logs = "", buffer = "", nextId = 0;
  const pending = new Map();
  function append(value) { logs = (logs + value).slice(-64_000); }
  child.stdout.setEncoding("utf8").on("data", append);
  child.stderr.setEncoding("utf8").on("data", append);
  const done = once(child, "exit").then(([code, signal]) => ({ code, signal }));
  // Observe even if process creation fails before the first check awaits it.
  done.catch(() => {});
  function rejectPending(error) {
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  }
  child.on("exit", () => rejectPending(new Error("Bundled app exited")));
  child.on("error", rejectPending);
  child.stdio[3].on("error", rejectPending);
  child.stdio[4].on("error", rejectPending);
  child.stdio[4].setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\0")) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      const entry = pending.get(message.id);
      if (!entry) continue;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
    }
  });
  function call(method, params = {}, sessionId) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Bundled app quit before ${method}`);
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`No response to ${method}`));
      }, 8_000);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); }
      });
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    });
  }
  return { child, done, call, logs: () => logs };
}

async function quit(app, graceful = true) {
  if (app.child.exitCode !== null || app.child.signalCode !== null) return app.done;
  app.child.kill("SIGTERM");
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; app.child.kill("SIGKILL"); }, 6_000);
  try {
    const result = await app.done;
    if (graceful) assert.ok(!timedOut && result.code === 0, `Failed to quit normally: ${JSON.stringify(result)}`);
    return result;
  } finally { clearTimeout(timeout); }
}

const pages = async (app) => (await app.call("Target.getTargets")).targetInfos.filter(({ type, url }) =>
  type === "page" && url.includes("/app.asar/src/renderer/index.html"));

async function connect(app) {
  const page = await until("main window from packaged app.asar", async () => (await pages(app))[0]);
  const { sessionId } = await app.call("Target.attachToTarget", { targetId: page.targetId, flatten: true });
  const command = (method, params) => app.call(method, params, sessionId);
  const js = async (expression) => {
    const result = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = (label, expression, timeout) => until(label, () => js(expression), timeout);
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const press = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    const nativeVirtualKeyCode = { Enter: 36, Tab: 48, Escape: 53, f: 3, g: 5 }[key];
    const event = { key, code, windowsVirtualKeyCode, nativeVirtualKeyCode, modifiers };
    await command("Input.dispatchKeyEvent", { type: modifiers & 4 ? "rawKeyDown" : "keyDown", ...event, ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
    await command("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  };
  async function selectFile(selector, file) {
    const { root } = await command("DOM.getDocument", { depth: 0 });
    const { nodeId } = await command("DOM.querySelector", { nodeId: root.nodeId, selector });
    assert.ok(nodeId, "File chooser input is present");
    await command("DOM.setFileInputFiles", { nodeId, files: [file] });
  }
  await wait("bundled renderer and sandboxed preload", "document.readyState === 'complete' && !!window.readerApi");
  async function find(prefix, query) {
    await command("Emulation.setFocusEmulationEnabled", { enabled: true });
    await press("f", "KeyF", 70, 4);
    await wait("physical shortcut focuses current document search", 'document.activeElement.id===' + JSON.stringify(prefix + "Find"));
    await command("Input.insertText", { text: query });
  }
  return { command, js, wait, click, press, selectFile, page, find };
}

async function waitExit(app, label, limit = 7_000) {
  let timer;
  try {
    return await Promise.race([app.done, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), limit);
    })]);
  } finally { clearTimeout(timer); }
}

async function main() {
  assert.equal(process.platform, "darwin", "The release gate requires macOS.");
  const arch = process.arch === "arm64" ? "mac-arm64" : "mac";
  const supplied = path.resolve(process.argv[2] || path.join("dist", arch, `${manifest.productName}.app`));
  assert.ok(/\.(app|dmg)$/.test(supplied), "Pass a local .app or .dmg to npm run test:packaged-macos.");
  // Make the macOS singleton socket paths short even when the runner's TMPDIR is very long.
  const root = await fs.mkdtemp("/tmp/suiyue-native-release-");
  const fixture = { root, home: path.join(root, "empty-home"), tmp: path.join(root, "tmp") };
  const profile = path.join(root, "data"), temporaryApps = path.join(root, "Applications copy");
  const applications = new Set();
  let stage = "preflight", mount = null;
  let queueFixtureServer = null;
  try {
    await Promise.all([fixture.home, fixture.tmp, profile, temporaryApps].map((folder) => fs.mkdir(folder, { mode: 0o700 })));
    let source = supplied;
    if (supplied.endsWith(".dmg")) {
      const mountPoint = path.join(root, "Mounted Installer");
      await fs.mkdir(mountPoint);
      mac("hdiutil", ["verify", supplied]);
      mac("hdiutil", ["attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mountPoint, supplied]);
      mount = mountPoint;
      assert.equal(await fs.readlink(path.join(mount, "Applications")), "/Applications");
      source = path.join(mount, `${manifest.productName}.app`);
    }

    stage = "mount/copy, identity and signatures";
    let appPath = path.join(temporaryApps, `${manifest.productName}.app`);
    mac("ditto", [source, appPath]);
    if (mount) { mac("hdiutil", ["detach", mount]); mount = null; }
    mac("codesign", ["--verify", "--deep", "--strict", appPath]);
    const info = path.join(appPath, "Contents", "Info.plist");
    const readPlist = (key) => mac("plutil", ["-extract", key, "raw", info]);
    assert.equal(readPlist("CFBundleIdentifier"), manifest.build.appId);
    assert.equal(readPlist("CFBundleShortVersionString"), manifest.version);
    const executableName = readPlist("CFBundleExecutable");
    assert.equal(executableName, manifest.productName);
    const bundleBinary = () => path.join(appPath, "Contents", "MacOS", executableName);
    await fs.access(path.join(appPath, "Contents", "Resources", "app.asar"));
    assert.equal(await fs.stat(path.join(appPath, "Contents", "Resources", "app-update.yml")).catch(() => null), null);

    function open(directory = profile, options) {
      const entry = startApp(bundleBinary(), directory, fixture, options);
      applications.add(entry);
      return entry;
    }
    stage = "clean first launch and explicit offline save";
    const first = open();
    let page = await connect(first);
    await page.wait("welcome without account, settings, or network", "!document.querySelector('#onboardingView').classList.contains('hidden')");
    assert.ok(!first.logs().includes('"channel":"knowledge:settings"'), "Do not probe secure storage in first-run UI");
    assert.ok(await page.js("!document.querySelector('#drawer').open && document.documentElement.scrollWidth <= innerWidth"));
    await page.command("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.js("document.querySelector('[data-local-intake=sample]').focus()");
    await page.press("Enter", "Enter", 13);
    await page.wait("starter has the same hidden-until-open lookup", "!document.querySelector('#intakeFindToggle').hidden && document.querySelector('#intakeFindSlot').hidden");
    await page.find("intake", "背朝马路");
    await page.wait("starter finds a literal passage", currentMatch + " === '背朝马路'");
    await page.press("Escape", "Escape", 27);
    await page.wait("first Esc closes search, not the article", "document.querySelector('#localIntakeDialog').open && document.querySelector('#intakeFindSlot').hidden");
    assert.equal(await page.js("document.querySelector('#intakeFind').value"), "");
    await page.press("Escape", "Escape", 27);
    await page.wait("second Esc returns focus to the starter button", "!document.querySelector('#localIntakeDialog').open && document.activeElement.dataset.localIntake==='sample'");
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 0);
    await page.click('#onboardingStepWelcome [data-local-intake="compose"]');
    await page.js(`document.querySelector('#localIntakeText').value=${JSON.stringify(body)}`);
    await page.click('#localIntakeForm button[type="submit"]');
    await page.wait("local preview", "!document.querySelector('#localIntakePreview').hidden");
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 0);
    await page.click("#localIntakeKeep");
    await page.wait("save confirmed", "!document.querySelector('#localIntakeSaved').hidden");
    await page.click("#localIntakeSaved");
    await page.wait("offline text opened", `document.querySelector('#rereaderTitle').textContent === ${JSON.stringify(title)}`);

    stage = "keyboard navigation and single-owner persistence";
    await page.command("Emulation.setFocusEmulationEnabled", { enabled: true });
    assert.equal(await page.js("document.querySelector('#sourceManagerButton').focus(); document.activeElement.id"), "sourceManagerButton");
    await page.press("Enter", "Enter", 13);
    await page.wait("settings focus", "document.querySelector('#drawer').open && document.activeElement.id === 'drawerTitle'");
    const ax = await page.command("Accessibility.getFullAXTree");
    assert.ok(ax.nodes.some(({ role, name, ignored }) => !ignored && role?.value === "dialog" && name?.value === "设置"));
    const reached = new Set();
    for (let i = 0; i < 12; i++) {
      await page.press("Tab", "Tab", 9);
      const focus = await page.js(`(() => {
        const active = document.activeElement;
        return { inDialog: document.querySelector('#drawer').contains(active), name: active.id || active.getAttribute('aria-label') || active.tagName };
      })()`);
      assert.equal(focus.inDialog, true, `Tab escaped settings to ${focus.name}`);
      reached.add(focus.name);
    }
    assert.ok(reached.has("墨夜主题") && reached.has("增大字号") && reached.has("closeDrawerButton"), [...reached].join(", "));
    await page.press("Escape", "Escape", 27);
    await page.wait("settings returned focus to opener", "!document.querySelector('#drawer').open && document.activeElement.id === 'sourceManagerButton'");
    const secondSameProfile = open(profile, { cdp: false });
    assert.deepEqual(await waitExit(secondSameProfile, "same profile's duplicate launch forwards activation"), { code: 0, signal: null });
    assert.equal((await pages(first)).length, 1);

    stage = "normal window close flushes pending preferences and reopens";
    await page.click("#sourceManagerButton");
    await page.js(`(() => {
      const drawer = document.querySelector('#drawer');
      for (const selector of ['[data-reader-step="font-plus"]', '[data-reader-step="width-plus"]', '[data-theme-choice="ink"]']) drawer.querySelector(selector).click();
      drawer.close();
      window.close();
    })()`);
    await until("window closes normally", async () => (await pages(first)).length === 0);
    const settingsFile = path.join(profile, "secure-settings.json");
    const resultingSettings = await until("queued reader preferences are durable after close", async () => {
      const contents = await fs.readFile(settingsFile, "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      });
      const parsed = contents && JSON.parse(contents);
      return parsed?.readerTheme === "ink" && parsed;
    });
    assert.deepEqual([resultingSettings.readerFontSize, resultingSettings.readerWidth, resultingSettings.readerTheme, resultingSettings.translationConsent], [21, 800, "ink", false]);
    const reopen = open(profile, { cdp: false });
    assert.deepEqual(await waitExit(reopen, "dock reopen returns to the same running process"), { code: 0, signal: null });
    page = await connect(first);
    await page.wait("reopened window sees the saved entry", "!document.querySelector('#knowledgeView').classList.contains('hidden') && !!document.querySelector('[data-knowledge-id]')");
    assert.equal(await page.js("document.documentElement.dataset.theme"), "ink");
    await quit(first);

    stage = "move installed app and recover a saved article without network";
    const moved = path.join(root, "Replacement location", `${manifest.productName}.app`);
    await fs.mkdir(path.dirname(moved));
    await fs.rename(appPath, moved);
    appPath = moved;
    await new SiteStore(profile).addSite({ title: "离线测试源", url: "https://release-fixture.invalid/" });
    const migrated = open();
    page = await connect(migrated);
    await page.command("Network.enable");
    await page.command("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await page.wait("offline source fallback leaves a route to saved work", "!!document.querySelector('.empty-state [data-next-reading-action=\"open-knowledge\"]')", 40_000);
    assert.equal(await page.js("navigator.onLine"), false);
    await page.click('.empty-state [data-next-reading-action="open-knowledge"]');
    await page.wait("knowledge search receives focus", "document.activeElement.id === 'knowledgeSearchInput'");
    await page.js(`(() => { const input = document.querySelector('#knowledgeSearchInput'); input.value = ${JSON.stringify(phrase)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.wait("find the exact stored text", `document.querySelector('.knowledge-match mark')?.textContent === ${JSON.stringify(phrase)}`);
    await page.click('[data-knowledge-action="read"]');
    await page.wait("exact hit opens in the mounted copy", currentMatch + " === " + JSON.stringify(phrase));
    assert.equal(await page.js("getComputedStyle(document.querySelector('#rereaderBody')).fontSize"), "21px");
    assert.equal(await page.js("document.documentElement.dataset.theme"), "ink");
    assert.equal(await page.js("performance.getEntriesByType('resource').filter(({ name }) => /^https?:/.test(name)).length"), 0);
    await quit(migrated);
    const db = new DatabaseSync(path.join(profile, "reading-knowledge.db"), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT count(*) AS n FROM articles WHERE knowledge_status = 'local_only'").get().n, 1);
      assert.equal(db.prepare("SELECT count(*) AS n FROM analysis_jobs").get().n, 0);
    } finally { db.close(); }

    stage = "unreadable database preserves data and uses native failure path";
    const broken = path.join(root, "synthetic-damaged-profile");
    await fs.mkdir(broken, { mode: 0o700 });
    const syntheticCorruption = Buffer.from("Known synthetic damaged database, never replace it");
    const damagedDb = path.join(broken, "reading-knowledge.db");
    await fs.writeFile(damagedDb, syntheticCorruption, { mode: 0o600 });
    const damaged = open(broken, { cdp: false });
    await until("startup fails explicitly rather than initializing an empty library", () => damaged.logs().includes('"event":"main_startup_failed"'));
    assert.deepEqual(await fs.readFile(damagedDb), syntheticCorruption);
    await quit(damaged, false);

    stage = "from a saved backup to an independent offline library";
    const sourceDir = path.join(root, "backup-source");
    const newProfile = path.join(root, "backup-destination");
    await fs.mkdir(newProfile, { mode: 0o700 });
    const archiveFile = path.join(root, "fixture-library-backup.json");
    const invalidFile = path.join(root, "unreadable-backup.json");
    const backupTitle = "夜渡后未完的一页", exactQuote = "银色印记 ζ882";
    const backupText = body.replace(phrase, exactQuote);
    const place = backupText.indexOf("第 31 段。");
    const original = new KnowledgeDatabase(sourceDir);
    try {
      const saved = original.saveLocalArticle({ title: backupTitle, text: backupText, sourceUrl: "https://portable.invalid/edition" });
      const revision = original.openSavedReread(saved.id).revision;
      original.saveRereadPlace(saved.id, { revision, offset: place });
      const exporter = createBackupController({ database: original,
        saveDialog: async () => ({ canceled: false, filePath: archiveFile }) });
      assert.equal((await exporter.export()).count, 1);
      // Prove the portable file, not the original database, is what brings the text back.
      original.removeLocalArticle(saved.id);
      assert.equal(original.getStats().total, 0);
    } finally { original.close(); }
    await fs.writeFile(invalidFile, "not an offline library backup");
    const restored = open(newProfile);
    page = await connect(restored);
    await page.command("Emulation.setFocusEmulationEnabled", { enabled: true });
    const launchRestore = '[data-library-backup="restore"]';
    const launchBackup = '[data-library-backup="manage"]';
    await page.wait("restore is discoverable from clean first launch", `Boolean(document.querySelector(${JSON.stringify(launchRestore)})?.getClientRects().length)`);
    await page.click(launchRestore);
    await page.wait("native backup dialog sets focus", "document.querySelector('#libraryBackupDialog').open && document.activeElement.id==='backupChoose'");
    await page.selectFile("#backupFile", invalidFile);
    await page.wait("invalid input offers a recoverable error", "document.querySelector('#backupError').textContent.includes('不是可读取')");
    await page.selectFile("#backupFile", archiveFile);
    await page.wait("valid file can be inspected without changing the library", "document.querySelector('#backupSummary').textContent.includes('将添加 1 篇') && !document.querySelector('#backupPreview').hidden");
    assert.match(await page.js("document.querySelector('#backupFileInfo').textContent"), /fixture-library-backup\.json/);
    assert.ok(await page.js("document.querySelector('#libraryBackupDialog').getBoundingClientRect().width < innerWidth"));
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 0);
    await page.press("Escape", "Escape", 27);
    await page.wait("escape cancels and returns focus", "document.activeElement.dataset.libraryBackup==='restore' && !document.querySelector('#libraryBackupDialog').open");
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 0);
    await page.click(launchRestore);
    await page.selectFile("#backupFile", archiveFile);
    await page.wait("preview waits for consent", "!document.querySelector('#backupPreview').hidden && !document.querySelector('#backupConfirm').disabled");
    await page.click("#backupConfirm");
    await page.wait("explicit restoration completes", "document.querySelector('#backupResultText').textContent.includes('已恢复 1 篇')");
    await page.click("#backupView");
    await page.wait("reader lands at searchable knowledge", "document.activeElement.id==='knowledgeSearchInput' && !!document.querySelector('[data-knowledge-id]')");
    const imported = (await page.js("window.readerApi.listLibraryPage({})")).articles[0];
    assert.equal(imported.title, backupTitle);
    assert.equal(imported.originalUrl, "https://portable.invalid/edition");
    assert.equal(await page.js(`window.readerApi.openSavedReread(${imported.id}).then(r=>r.savedOffset)`), place);
    await page.js(`(() => { const input = document.querySelector('#knowledgeSearchInput'); input.value = ${JSON.stringify(exactQuote)}; input.dispatchEvent(new Event('input', { bubbles:true })); })()`);
    await page.wait("restored original wording is searchable", `document.querySelector('.knowledge-match mark')?.textContent===${JSON.stringify(exactQuote)}`);
    await page.click('[data-knowledge-action="read"]');
    await page.wait("restored excerpt opens at the exact text", currentMatch + " === " + JSON.stringify(exactQuote));
    await page.press("Escape", "Escape", 27);
    await page.wait("Esc returns to the previous archived place, keeping the original reader open", "!document.querySelector('#knowledgeRereader').hidden && document.querySelector('#rereaderFindSlot').hidden");
    await page.js("window.KnowledgeUI.flushPlace()");
    assert.equal(await page.js(`window.readerApi.openSavedReread(${imported.id}).then(r=>r.savedOffset)`), place);
    await page.find("rereader", exactQuote);
    await page.wait("archive hit can be kept explicitly", currentMatch + "===" + JSON.stringify(exactQuote));
    await page.click("#rereaderKeep");
    await page.wait("keep closes search and stays in the article", "document.querySelector('#rereaderFindSlot').hidden && !document.querySelector('#knowledgeRereader').hidden");
    await page.js("window.KnowledgeUI.flushPlace()");
    assert.ok(await page.js(`window.readerApi.openSavedReread(${imported.id}).then(r=>r.savedOffset > ${place})`));
    await page.click("#closeRereader");
    await page.click(launchBackup);
    await page.selectFile("#backupFile", archiveFile);
    await page.wait("the backup cannot duplicate restored copy", "document.querySelector('#backupSummary').textContent.includes('都已经在知识库') && document.querySelector('#backupConfirm').hidden");
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 1);
    assert.equal(await page.js("performance.getEntriesByType('resource').filter(({name})=>/^https?:/.test(name)).length"), 0);
    await quit(restored);
    const newDb = new DatabaseSync(path.join(newProfile, "reading-knowledge.db"), { readOnly: true });
    try { assert.equal(newDb.prepare("SELECT count(*) AS n FROM analysis_jobs").get().n, 0); }
    finally { newDb.close(); }

    stage = "intentionally capture, read, and return offline";
    const queuedTitle = "港口潮位日记", queuedLine = "第 44 段的灯已经熄灭";
    const ambiguousLine = "海风停下，窗边只听得见潮声。".repeat(9);
    const requests = [];
    queueFixtureServer = createServer((request, response) => {
      requests.push(request.url);
      if (!["/tidal-journal", "/repeated-refrain"].includes(request.url)) { response.writeHead(404); response.end(); return; }
      const paragraphs = Array.from({ length: 86 }, (_, i) =>
        request.url === "/repeated-refrain" && [20, 30].includes(i) ? `<p>${ambiguousLine}</p>` :
        `<p>${i === 43 ? queuedLine : `第 ${i+1} 段记录潮汐`}，码头另一侧的灯还是亮的。我们把这一页和日期一同记下，等海风从水面吹过，再听到小船缓慢划过岸边的声音。${i === 31 ? "潮汐过后，岸边出现一行新的刻度。".repeat(7) : ""}</p>`
      ).join("\n");
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><head><title>${queuedTitle}</title><link rel="amphtml" href="/not-a-request"></head><body>
        <main><article><h1>${queuedTitle}</h1>${paragraphs}<img src="/not-an-image-request"></article></main></body>`);
    });
    queueFixtureServer.listen(0, "127.0.0.1");
    await once(queueFixtureServer, "listening");
    const link = `http://127.0.0.1:${queueFixtureServer.address().port}/tidal-journal`;
    const coldLink = "https://queue-unavailable.invalid/missing";
    const ambiguousLink = new URL("/repeated-refrain", link).href;
    const queueProfile = path.join(root, "queue-profile");
    await fs.mkdir(queueProfile, { mode: 0o700 });
    const intent = open(queueProfile);
    page = await connect(intent);
    await page.command("Emulation.setFocusEmulationEnabled", { enabled: true });
    async function capture(url, label, selector) {
      if (selector) {
        await page.click(selector);
      } else {
        const shortcut = { modifiers: 12, key: "L", code: "KeyL", windowsVirtualKeyCode: 76, nativeVirtualKeyCode: 37 };
        await page.command("Input.dispatchKeyEvent", { ...shortcut, type: "rawKeyDown" });
        await page.command("Input.dispatchKeyEvent", { ...shortcut, type: "keyUp" });
      }
      await page.wait("capture places focus in the link field", "document.activeElement.id==='queueCaptureUrl'");
      await page.js(`document.getElementById('queueCaptureUrl').value=${JSON.stringify(url)};
        document.getElementById('queueCaptureTitle').value=${JSON.stringify(label)};
        document.getElementById('queueCaptureForm').requestSubmit();`);
      await page.wait("capture closes after an explicit save", "!document.getElementById('queueCaptureDialog').open");
      await page.wait("capture selects the saved item's row", "document.activeElement.dataset.shelfAction==='open'");
    }
    await page.wait("clean install can capture without a source", "!document.querySelector('#onboardingView').classList.contains('hidden')");
    await capture(link + "?utm_source=fixture#section", "早上的潮汐", '#onboardingView [data-queue-capture]');
    const queued = (await page.js("window.readerApi.listShelf()")).later[0];
    assert.equal(queued.articleUrl, link);
    await capture(link + "?utm_medium=duplicate", "不覆盖原名", '#shelfView [data-queue-capture]');
    assert.deepEqual((await page.js("window.readerApi.listShelf()")).later, [queued]);
    await capture(coldLink, "尚未打开的资料");
    assert.equal(requests.length, 0);
    assert.equal(await page.js("document.querySelectorAll('.shelf-open').length"), 2);
    async function openQueued(url) {
      await page.js(`Array.from(document.querySelectorAll('.shelf-open')).find(b=>b.dataset.shelfUrl===${JSON.stringify(url)}).click()`);
    }
    const openedAt = Date.now();
    await openQueued(link);
    await page.wait("selected article opens in its own reading mode", `document.body.classList.contains('is-queued-reading') &&
      document.querySelector('#readerArticle h1')?.textContent.includes(${JSON.stringify(queuedTitle)})`);
    const firstOpenMs = Date.now() - openedAt;
    assert.deepEqual(requests, ["/tidal-journal"]);
    assert.ok(!(await page.js("document.querySelector('#readerArticle img')")));
    assert.equal(await page.js("getComputedStyle(document.querySelector('.reader-next-actions')).display"), "none");
    const beforeClose = await page.js(`(async () => {
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const scroller=document.getElementById('readerModeView');
      const paragraph=[...scroller.querySelectorAll('#readerArticle p')].find(p=>p.textContent.startsWith(${JSON.stringify(queuedLine)}));
      scroller.scrollTo({top:paragraph.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop,behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(resolve));
      await window.ReaderProgressTracker.flush();
      return scroller.scrollTop;
    })()`);
    assert.ok(beforeClose > 1000);
    stage = "read-later find restores the same place despite a late lookup";
    const scrollProbe = "document.querySelector('#readerModeView').scrollTop";
    const contentBefore = await page.js("document.querySelector('.document-prose').innerHTML");
    assert.equal(await page.js("document.querySelectorAll('.reader-controls').length"), 0);
    assert.equal(await page.js("Array.from(document.querySelectorAll('.editorial-paper h1,.editorial-paper h2')).filter(n=>n.getClientRects().length&&n.textContent==='港口潮位日记').length"), 1);
    await page.find("article", "第 86 段记录");
    await page.wait("lookup finds the bottom without modifying the source DOM", currentMatch + "==='第 86 段记录'");
    assert.ok(await page.js(scrollProbe) > beforeClose + 1000);
    assert.equal(await page.js("document.querySelector('.document-prose').innerHTML"), contentBefore);
    const paused = await page.js("window.ReaderProgressTracker.getProgressSnapshot()");
    assert.ok(paused.anchor.progressPercent < 75 && paused.maxScrollDepth < .75);
    const findAx = await page.command("Accessibility.getFullAXTree");
    assert.ok(findAx.nodes.some(n => !n.ignored && n.role?.value === "searchbox" && n.name?.value === "在本文中查找"));
    assert.ok(findAx.nodes.some(n => !n.ignored && n.role?.value === "button" && n.name?.value === "下一处匹配"));
    assert.ok(findAx.nodes.some(n => !n.ignored && n.name?.value === "第 1 处，共 1 处"));
    await page.press("Escape", "Escape", 27);
    await page.wait("find bar collapses and does not reset focus", "document.querySelector('#articleFindSlot').hidden && document.activeElement.id==='readerModeView'");
    const queueReturnPx = Math.abs((await page.js(scrollProbe)) - beforeClose);
    assert.ok(queueReturnPx <= 2, "Queue return delta: " + queueReturnPx);

    await page.click("#returnFromQueued");
    await page.wait("return is to the exact shelf item", `document.activeElement.dataset.shelfUrl===${JSON.stringify(link)}`);
    assert.ok((await page.js("window.readerApi.listShelf()")).later.find(r => r.articleUrl === link).offlineCopy);
    await quit(intent);

    const queueAgain = open(queueProfile);
    page = await connect(queueAgain);
    await page.command("Network.enable");
    await page.command("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await page.wait("restart preserves the shelf and its local-copy label", "document.querySelectorAll('.shelf-open').length===2 && document.querySelector('#shelfView').textContent.includes('可离线')");
    await openQueued(coldLink);
    await page.wait("offline error is inline and recovers keyboard focus", "document.querySelector('.shelf-message')?.textContent.includes('链接还在') && document.activeElement.dataset.shelfAction==='retry'");
    assert.equal((await page.js("window.readerApi.listShelf()")).later.length, 2);
    const continuedAt = Date.now();
    await openQueued(link);
    await page.wait("cached article resumes at the saved place", `!document.querySelector('#readerModeView').classList.contains('hidden') &&
      Math.abs(document.querySelector('#readerModeView').scrollTop-${beforeClose}) < 150 && document.querySelector('#readerArticle').textContent.includes(${JSON.stringify(queuedLine)})`);
    const offlineResumeMs = Date.now() - continuedAt;
    assert.deepEqual(requests, ["/tidal-journal"]);
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 0);
    assert.equal(await page.js("window.readerApi.getResumeOffer()"), null);
    // Archiving is a choice, not a side effect of opening/finishing/searching.
    // Keep this downloaded edition through its actual keyboard-accessible UI.
    await page.command("Emulation.setFocusEmulationEnabled", { enabled: true });
    // Independent oracle: measure individual glyph boxes at the visible top,
    // not the proportional paragraph offset or product's caret-point helper.
    const expectedKeepPlace = await page.js(`(() => {
      const scroll=document.querySelector('#readerModeView'), paragraph=document.querySelectorAll('.document-prose p')[31];
      const node=paragraph.firstChild, range=document.createRange();
      range.selectNodeContents(node);
      const lines=range.getClientRects(), top=scroll.getBoundingClientRect().top;
      if(lines.length<2) throw new Error('The locator fixture should wrap');
      scroll.scrollTo({top:scroll.scrollTop+lines[1].top-top+2,behavior:'instant'});
      for(let i=0;i<node.length;i++) {
        range.setStart(node,i);range.setEnd(node,i+1);
        const box=range.getBoundingClientRect();
        if(box.width>0 && box.bottom>top+1) return {passage:paragraph.textContent,within:i};
      }
      throw new Error('No visible character in the queue fixture');
    })()`);
    assert.ok(expectedKeepPlace.within>0);
    await page.find("article", queuedLine);
    await page.wait("queue find has moved to another passage before keep", currentMatch + "===" + JSON.stringify(queuedLine));
    await page.js("document.querySelector('#keepQueuedCopy').focus({preventScroll:true})");
    assert.equal(await page.js("document.activeElement.id"), "keepQueuedCopy");
    await page.press("Enter", "Enter", 13);
    await page.wait("explicit offline keep acknowledged in the queue reader",
      "document.querySelector('#keepQueuedCopy').getAttribute('aria-disabled')==='true' && document.body.classList.contains('is-queued-reading')");
    assert.equal(await page.js("document.querySelector('#status').textContent"), "正文和续读位置已收进知识库。");
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 1);
    assert.equal(await page.js("window.readerApi.getResumeOffer()"), null);
    assert.deepEqual(requests, ["/tidal-journal"], "keeping the copy never refetches");

    stage = "a repeated passage saves the downloaded body without claiming a place";
    await page.command("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.click("#returnFromQueued");
    await page.wait("back in the queue", "document.activeElement.dataset.shelfAction==='open'");
    await capture(ambiguousLink, "重复的潮声", '#shelfView [data-queue-capture]');
    await openQueued(ambiguousLink);
    await page.wait("article with two identical passages", `[...document.querySelectorAll('#readerArticle .document-prose p')]
      .filter(p=>p.textContent===${JSON.stringify(ambiguousLine)}).length===2`);
    const ambiguousPlace = await page.js(`(async () => {
      const scroller=document.querySelector('#readerModeView'), prose=scroller.querySelector('.document-prose');
      const paragraph=[...prose.querySelectorAll('p')].find(p=>p.textContent===${JSON.stringify(ambiguousLine)});
      scroller.scrollTo({top:scroller.scrollTop+paragraph.getBoundingClientRect().top-scroller.getBoundingClientRect().top+6,behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(resolve));
      await window.ReaderProgressTracker.flush();
      return window.ReadingAnchor.captureVisiblePassage(scroller,prose);
    })()`);
    assert.equal(ambiguousPlace?.passage, ambiguousLine, "exercise an ambiguous locator, not an absent one");
    await page.command("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await page.click("#keepQueuedCopy");
    await page.wait("body saved feedback distinguishes the missing place",
      "document.querySelector('#status').classList.contains('visible') && document.querySelector('#status').textContent==='正文已收进知识库，未保存续读位置。'");
    assert.deepEqual(requests, ["/tidal-journal", "/repeated-refrain"], "neither keep refetches");
    await quit(queueAgain);
    const keptDb = new KnowledgeDatabase(queueProfile);
    try {
      const copy = keptDb.getQueuedCopy(link), all = [...keptDb.iteratePortableArticles()];
      assert.equal(all.length, 2);
      const ambiguous = all.find(row => row.sourceUrl === ambiguousLink);
      assert.equal(ambiguous?.text, keptDb.getQueuedCopy(ambiguousLink).readerArticle.textContent);
      assert.equal(ambiguous.offset, null, "no place invented for the library or backup");
      assert.ok(keptDb.getReadingPosition(ambiguousLink)?.progressPercent > 0, "the offline queue retains its independent place");
      const kept = all.filter(row => row.sourceUrl === link);
      assert.equal(kept.length, 1);
      assert.equal(kept[0].sourceUrl, link);
      assert.equal(kept[0].text, copy.readerArticle.textContent);
      const passageStart=kept[0].text.indexOf(expectedKeepPlace.passage);
      assert.ok(passageStart>0);
      assert.equal(kept[0].offset, passageStart+expectedKeepPlace.within, "keep the verified line, not the temporary lookup");
      assert.equal(keptDb.db.prepare("SELECT COUNT(*) AS n FROM analysis_jobs").get().n, 0);
    } finally { keptDb.close(); }
    await new Promise((resolve, reject) => queueFixtureServer.close((error) => error ? reject(error) : resolve()));
    queueFixtureServer = null;

    stage = "daily reading stays private and uncompleted during a long-document lookup";
    const dailyProfile = path.join(root, "daily-profile"), dailyUrl = "https://daily-fixture.invalid/day";
    await fs.mkdir(dailyProfile, { mode: 0o700 });
    const dailySite = await new SiteStore(dailyProfile).addSite({ title: "随阅纸面测试", url: "https://daily-fixture.invalid/" });
    const unique = "银灯已熄";
    const paragraphCount = 1300;
    const paragraphs = Array.from({ length: paragraphCount }, (_, n) => {
      const last = n === paragraphCount - 1 ? unique + "。在最后两行的落款有另一处灯。" : "港口日记，第 " + (n + 1) + " 段。";
      return "<p>" + last + " 记录时间和风向、风与日光。船票已带在身上，翻阅时手指沿着海图缓慢地走动。另有浮标一字排开。".repeat(3)
        + (n === 125 || n === 786 ? "临时<strong>查证</strong>连贯" : "") + "</p>";
    });
    const dailyText = paragraphs.join("\n").replace(/<[^>]+>/g, "");
    const dailyTitle = "在潮水经过以前";
    await new ArticleCache(dailyProfile).putReady(dailySite, { url: dailyUrl, title: dailyTitle, source: "fixture" },
      { url: dailyUrl, title: dailyTitle, textContent: dailyText, content: paragraphs.join("\n") });
    await fs.writeFile(path.join(dailyProfile, "reading-loop.json"), JSON.stringify(assignCurrent(createState(), {
      articleUrl: dailyUrl, articleTitle: dailyTitle, siteId: dailySite.id, siteTitle: dailySite.title, siteDomain: dailySite.domain
    }, { via: "resume", enteredBody: true })));
    const daily = open(dailyProfile);
    page = await connect(daily);
    await page.wait("the original Today reader, not the saved-link view", "document.querySelector('.editorial-title')?.textContent==='在潮水经过以前' && !!window.ReaderProgressTracker.getProgressSnapshot()");
    assert.ok(await page.js("!document.body.classList.contains('is-queued-reading') && !document.querySelector('#articleFindToggle').hidden"));
    await page.js(`(() => {
      const scroll=document.querySelector('#readerModeView'), p=document.querySelectorAll('.document-prose p')[34];
      scroll.scrollTop+=p.getBoundingClientRect().top-scroll.getBoundingClientRect().top-3;
      scroll.focus({preventScroll:true});
    })()`);
    await page.wait("day anchor before lookup", "window.ReaderProgressTracker.getProgressSnapshot().anchor.paragraphIndex===34");
    const origin = await page.js("window.ReaderProgressTracker.getProgressSnapshot()");
    await page.command("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.press("f", "KeyF", 70, 4);
    await page.wait("daily finder is focused", "document.activeElement.id==='articleFind' && getComputedStyle(document.querySelector('.reader-next-actions')).visibility==='hidden'");
    const coldLookupMs = await page.js(`(async () => {
      const field=document.querySelector('#articleFind'), out=document.querySelector('#articleHits'), start=performance.now();
      return Promise.race([new Promise(resolve=>{
        const observer=new MutationObserver(()=>{
          if (out.textContent!=='1 / 2') return;
          observer.disconnect();
          resolve(Math.round(performance.now()-start));
        });
        observer.observe(out,{childList:true});
        field.value='临时查证连贯'; field.dispatchEvent(new Event('input',{bubbles:true}));
      }),new Promise((_,reject)=>setTimeout(()=>reject(new Error('short phrase missing')),3000))]);
    })()`);
    assert.ok(coldLookupMs < 300, "Cold lookup did not arrive promptly: " + coldLookupMs);

    await page.wait("source formatting does not break a phrase match", "document.querySelector('#articleHits').textContent==='1 / 2' && " + currentMatch + "==='临时查证连贯'");
    await page.press("Enter", "Enter", 13);
    await page.wait("Enter selects the next occurrence", "document.querySelector('#articleHits').textContent==='2 / 2'");
    await page.press("Enter", "Enter", 13, 8);
    await page.wait("Shift+Enter goes to the previous occurrence", "document.querySelector('#articleHits').textContent==='1 / 2'");
    const lookupMs = await page.js(`(async () => {
      const field=document.querySelector('#articleFind'), out=document.querySelector('#articleHits'), start=performance.now();
      return Promise.race([new Promise(resolve=>{
        const observer=new MutationObserver(()=>{
          if (out.textContent!=='1 / 1') return;
          observer.disconnect();
          resolve(Math.round(performance.now()-start));
        });
        observer.observe(out,{childList:true});
        field.value='银灯已熄'; field.dispatchEvent(new Event('input',{bubbles:true}));
      }),new Promise((_,reject)=>setTimeout(()=>reject(new Error('short phrase missing')),3000))]);
    })()`);
    assert.ok(lookupMs < 300, "Renderer result did not arrive promptly: " + lookupMs);
    assert.ok(await page.js("document.querySelector('#readerModeView').scrollTop > 40000"));
    await page.js("window.ReadingLoopView.evaluateCloseout(); window.ReaderProgressTracker.tick();");
    assert.deepEqual(await page.js("window.ReaderProgressTracker.getProgressSnapshot().anchor"), origin.anchor);
    assert.ok(await page.js("document.querySelector('#readingCloseout').classList.contains('hidden')"));
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 0);
    await page.command("Emulation.setDeviceMetricsOverride", { width: 980, height: 680, deviceScaleFactor: 1, mobile: false });
    await page.wait("compact desktop does not clip lookup or toolbar", "innerWidth===980 && document.documentElement.scrollWidth<=980 && document.querySelector('.toolbar').getBoundingClientRect().right<=980 && document.querySelector('#articleKeep').getBoundingClientRect().right<=980");
    await page.press("Escape", "Escape", 27);
    const reflow = await page.js(`(() => {
      const sc=document.querySelector('#readerModeView'), p=document.querySelectorAll('.document-prose p')[34];
      const offset=p.getBoundingClientRect().top-sc.getBoundingClientRect().top;
      return { width:innerWidth, offset, includesStart:offset<32 && offset + p.getBoundingClientRect().height>0 };
    })()`);
    assert.ok(reflow.includesStart, JSON.stringify(reflow));
    await page.click("#zenModeButton");
    await page.find("article", unique);
    await page.wait("a focused reading page still allows lookup without an overlapping exit control",
      "document.body.classList.contains('is-zen-mode') && !document.querySelector('#articleFindSlot').hidden && getComputedStyle(document.querySelector('#zenExitButton')).visibility==='hidden' && document.querySelector('#articleKeep').getClientRects().length>0");
    await page.press("Escape", "Escape", 27);
    await page.wait("find exits first when in focus mode", "document.body.classList.contains('is-zen-mode') && document.querySelector('#articleFindSlot').hidden");
    await page.press("Escape", "Escape", 27);
    await page.wait("second Esc exits focus mode", "!document.body.classList.contains('is-zen-mode')");
    const ratios = [];
    for (const theme of ["paper","sepia","dusk","ink"]) {
      await page.wait("layout button focused after exiting focus mode", "(() => { const b = document.querySelector('#readerLayoutButton'); if (b && document.activeElement !== b) b.focus(); return document.activeElement === b; })()");
      await page.press("Enter", "Enter", 13);
      await page.wait("unified layout preferences opened", "document.querySelector('#drawer').open");
      await page.click('[data-theme-choice="' + theme + '"]');
      await page.press("Escape", "Escape", 27);
      await page.wait("layout preferences closed and focus restored", "!document.querySelector('#drawer').open && document.activeElement.id==='readerLayoutButton'");
      await page.find("article", "找不到这一句话");
      await page.wait("no matches is clear without changing the passage", "document.querySelector('#articleHits').textContent==='无匹配' && !CSS.highlights.has('suiyue-find-current') && document.querySelector('#articleKeep').hidden");
      const values = await page.js(`(() => {
        const box=document.querySelector('#articleFind'), slot=document.querySelector('#articleFindSlot');
        const l=c=>c.match(/\\d+/g).slice(0,3).map(Number).map(n=>{const v=n/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4})
          .reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
        const contrast=(a,b)=>{const x=l(a),y=l(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
        const input=getComputedStyle(box), panel=getComputedStyle(slot);
        return {text:contrast(input.color,input.backgroundColor),focus:contrast(input.outlineColor,panel.backgroundColor),
          thickness:parseFloat(input.outlineWidth), count:contrast(panel.color,panel.backgroundColor)};
      })()`);
      assert.ok(values.text >= 4.5 && values.count >= 4.5 && values.focus >= 3 && values.thickness >= 2, JSON.stringify({ theme,...values }));
      ratios.push({ theme,...values });
      await page.press("Escape", "Escape", 27);
    }
    // Leave the app with the lookup still open; a normal quit must flush the
    // pre-lookup anchor, not the temporary viewport after looking ahead.
    await page.find("article", unique);
    await page.wait("last result is shown again", currentMatch + "=== '银灯已熄'");
    assert.equal((await page.js("window.readerApi.getKnowledgeStats()")).total, 0);
    await quit(daily);
    const dailyDb = new KnowledgeDatabase(dailyProfile);
    try {
      const saved = dailyDb.getReadingPosition(dailyUrl);
      assert.equal(saved.anchor.paragraphIndex, 34);
      assert.ok(saved.maxScrollDepth < .15);
      assert.equal(dailyDb.getStats().total, 0);
    } finally { dailyDb.close(); }
    const readingLoop = JSON.parse(await fs.readFile(path.join(dailyProfile,"reading-loop.json"),"utf8"));
    assert.ok(!readingLoop.current.crossedAt && !readingLoop.pendingInvite);
    console.log(JSON.stringify({ gate: "packaged-macos", format: supplied.endsWith(".dmg") ? "disk-image" : "app-bundle",
      macos: mac("sw_vers", ["-productVersion"]), arch: process.arch, appVersion: manifest.version, codesign: "strict-verified",
      separateInstallLocation: true, firstLaunch: true, keyboardSettings: true, sameProfileSingleOwner: true,
      saveOnWindowClose: true, reopenFromDuplicate: true, preferencesAfterMove: true, offlineExactTextRecovery: true,
      externalRendererResources: 0, analysisJobs: 0, damagedDatabasePreserved: true,
      documentLookup: { starter: true, live: true, cachedQueue: true, archive: true, restoredArchivePlace: true,
        documentUnchanged: true, explicitArchivePositionOnly: true, queueReturnPx, reflow, dailyAnchorPreservedOnQuit: true, didNotAdvance: true,
        localFixtureCharacters: dailyText.length, coldLookupMs, cachedQueryResultMs: lookupMs, ratios },
      portability: { fileExported: true, filePickerIntoCleanApp: true, invalidFileRejected: true, cancelDidNotWrite: true,
        findOriginalOffline: true, samePosition: true, duplicateDoesNotWrite: true, manualNativeSaveDialog: false },
      intentionalQueue: { captureNoRequests: true, exactFirstGet: requests.filter(p => p === "/tidal-journal").length, inlineOfflineFailure: true,
        persistedOfflineResume: true, explicitPortableKeep: true, accurateKeepPlaceFeedback: true,
        repeatedPassageQueuePlaceRetained: true, didNotFinishDailyReading: true, firstOpenMs, offlineResumeMs } }, null, 2));
  } catch (error) {
    for (const app of [...applications].slice(-2)) console.error(app.logs().slice(-4000));
    throw new Error(`${stage}: ${error.message}`, { cause: error });
  } finally {
    for (const app of applications) await quit(app, false).catch(() => {});
    queueFixtureServer?.closeAllConnections?.();
    queueFixtureServer?.close();
    // Never recursively remove a mounted disk image. Attempt to detach it before cleaning private fixture files.
    if (mount) mac("hdiutil", ["detach", mount]);
    await fs.rm(root, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
