const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } = require("electron");
const APP_DISPLAY_NAME = "随阅";
if (typeof app.setName === "function") {
  app.setName(APP_DISPLAY_NAME);
}
const { HistoryStore } = require("./services/historyStore");
const { inspectArticle } = require("./services/articlePicker");
const { Translator } = require("./services/translator");
const { SiteStore } = require("./services/siteStore");
const { BypassRegistry } = require("./services/bypassRegistry");
const { extractReaderArticle, extractQueuedArticle } = require("./services/readerMode");
const { installRequestBlocker } = require("./services/requestBlocker");
const { ArticlePrefetcher } = require("./services/articlePrefetcher");
const { ArticleCache } = require("./services/articleCache");
const { TranslationStore } = require("./services/translationStore");
const { installNetworkDiagnostics, attachWindowDiagnostics } = require("./services/networkDiagnostics");
const { SiteHealthStore } = require("./services/siteHealthStore");
const { clearBrowserCaches, getCacheUsage } = require("./services/maintenance");
const { KnowledgeDatabase } = require("./services/knowledgeDatabase");
const { isReaderTheme, SecureSettingsStore } = require("./services/secureSettingsStore");
const { GroqAnalyzer } = require("./services/groqAnalyzer");
const { GroqTranslator } = require("./services/groqTranslator");
const { KnowledgeAnalysisQueue } = require("./services/knowledgeAnalysisQueue");
const { RuntimeDiagnosticsStore } = require("./services/runtimeDiagnosticsStore");
const { ReadingLoopService } = require("./services/readingLoopService");
const { ReadingInsightsService } = require("./services/readingInsights");
const { closeKnowledgeOnQuit } = require("./services/closeKnowledgeOnQuit");
const { createBackupController } = require("./services/portableLibrary");
const { createQueuedReading } = require("./services/queuedReading");
const { setBrowserDiagnosticRecorder } = require("./services/browserExtractionController");
const {
  boundedId,
  boundedString,
  normalizeHttpUrl,
  positiveInteger,
  validateArticleSourcePayload,
  validateBypassPatch,
  validateBypassSource,
  validateKnowledgeFilters,
  validateKnowledgePatch,
  validateLocalArticle,
  validateLoopCrossPayload,
  validateOnboardingSelection,
  validateReadingMarkPayload,
  validateReadingProgress,
  validateRereadPlace,
  validateRendererError,
  validateResolveBookmarkPayload,
  validateReviewFeedbackPayload,
  validateShelfItem,
  validateSitePatch,
  validateSitePayload,
  validateTranslationPayload
} = require("./services/inputValidation");

const DENIED_VERIFICATION_PERMISSIONS = new Set([
  "media",
  "mediaKeySystem",
  "geolocation",
  "notifications",
  "midi",
  "midiSysex",
  "pointerLock",
  "fullscreen",
  "openExternal",
  "idle-detection",
  "display-capture",
  "clipboard-read",
  "serial",
  "hid",
  "usb",
  "bluetooth",
  "fileSystem"
]);
const verificationWebContentsIds = new Set();
let verificationPermissionGuardInstalled = false;

let mainWindow;
let historyStore;
let translator;
let siteStore;
let bypassRegistry;
let articlePrefetcher;
let articleCache;
let translationStore;
let networkDiagnostics;
let siteHealthStore;
let knowledgeDatabase;
let readingLoopService;
let readingInsightsService;
let secureSettingsStore;
let knowledgeAnalysisQueue;
let runtimeDiagnosticsStore;
let groqTranslator;
let portableLibrary;
let queuedReading;
let knowledgeQuitStarted = false;
let startupFailed = false;

app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("disable-domain-reliability");
app.commandLine.appendSwitch("disable-features", "AutofillServerCommunication,OptimizationHints,MediaRouter");
app.commandLine.appendSwitch("disable-renderer-backgrounding");

process.on("uncaughtException", (error) => {
  logRuntime("main_uncaught_exception", {
    error: serializeError(error)
  });
});

process.on("unhandledRejection", (reason) => {
  logRuntime("main_unhandled_rejection", {
    error: serializeError(reason)
  });
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 680,
    title: APP_DISPLAY_NAME,
    icon: path.join(__dirname, "../../assets/app-icon.icns"),
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.__readerWindowLabel = "main";
  attachWindowDiagnostics(mainWindow, "main");
  attachRendererLifecycleDiagnostics(mainWindow, "main");
  secureMainWindow(mainWindow);
  let allowClose = false, pendingClose = null;
  const window = mainWindow;
  window.on("close", (event) => {
    if (knowledgeQuitStarted || allowClose) return;
    event.preventDefault();
    if (pendingClose) return;
    pendingClose = boundedFlush(() => flushRendererLocalWrites([window]), 1500).catch(() => null).finally(() => {
      allowClose = true;
      if (!window.isDestroyed()) window.close();
    });
  });

  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
      portableLibrary?.clear();
    }
  });
  return window.loadFile(path.join(__dirname, "../renderer/index.html"));
}

function activateMainWindow() {
  if (!app.isReady() || startupFailed || knowledgeQuitStarted || !knowledgeDatabase) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow().catch(showStartupFailure);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function showStartupFailure(error) {
  if (startupFailed || knowledgeQuitStarted) return;
  startupFailed = true;
  logRuntime("main_startup_failed", { error: serializeError(error) });
  knowledgeAnalysisQueue?.stop();
  try { knowledgeDatabase?.close(); } catch (closeError) {
    logRuntime("startup_close_failed", { error: serializeError(closeError) });
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
  try {
    const { response } = await dialog.showMessageBox({
      type: "error",
      title: APP_DISPLAY_NAME,
      message: "随阅暂时无法打开本地阅读空间。",
      detail: "随阅没有重置或清空资料。你可以先退出重试，或在 Finder 中找到本地资料位置。",
      buttons: ["退出", "查看资料位置"],
      defaultId: 0,
      cancelId: 0
    });
    if (response === 1) {
      const openError = await shell.openPath(app.getPath("userData"));
      if (openError) dialog.showErrorBox("无法打开资料位置", "请检查这台电脑的磁盘和资料目录权限后再试。");
    }
  } finally {
    app.exit(1);
  }
}

async function startApplication() {
  runtimeDiagnosticsStore = new RuntimeDiagnosticsStore(app.getPath("userData"));
  runtimeDiagnosticsStore.record("runtime_monitoring_started", {
    appVersion: app.getVersion(),
    platform: process.platform
  }).catch(() => {});
  setBrowserDiagnosticRecorder((event, payload) => {
    if (/failed|cleanup/.test(event)) runtimeDiagnosticsStore.record(event, payload).catch(() => {});
  });
  historyStore = new HistoryStore(app.getPath("userData"));
  siteStore = new SiteStore(app.getPath("userData"));
  bypassRegistry = new BypassRegistry(app.getPath("userData"));
  articleCache = new ArticleCache(app.getPath("userData"));
  translationStore = new TranslationStore(app.getPath("userData"));
  siteHealthStore = new SiteHealthStore(app.getPath("userData"));
  knowledgeDatabase = new KnowledgeDatabase(app.getPath("userData"));
  portableLibrary = createBackupController({ database: knowledgeDatabase, saveDialog: (window, options) => dialog.showSaveDialog(window, options) });
  queuedReading = createQueuedReading({ database: knowledgeDatabase, cache: articleCache, extract: extractQueuedArticle });
  secureSettingsStore = new SecureSettingsStore(app.getPath("userData"), { safeStorage });
  knowledgeAnalysisQueue = new KnowledgeAnalysisQueue({
    database: knowledgeDatabase,
    settingsStore: secureSettingsStore,
    analyzer: new GroqAnalyzer({ settingsStore: secureSettingsStore })
  });
  groqTranslator = new GroqTranslator({ settingsStore: secureSettingsStore });
  translator = new Translator({
    translationStore,
    settingsStore: secureSettingsStore,
    groqTranslator
  });
  articlePrefetcher = new ArticlePrefetcher({
    siteStore,
    historyStore,
    articleCache,
    extractReaderArticle,
    siteHealthStore
  });
  readingLoopService = new ReadingLoopService({
    userDataPath: app.getPath("userData"),
    articlePrefetcher,
    articleCache,
    historyStore,
    knowledgeDatabase,
    extractReaderArticle,
    siteStore
  });
  readingInsightsService = new ReadingInsightsService({
    userDataPath: app.getPath("userData"),
    knowledgeDatabase,
    readingLoopStore: readingLoopService.store,
    historyStore,
    siteStore
  });
  installRequestBlocker(session.defaultSession);
  networkDiagnostics = installNetworkDiagnostics({
    app,
    session: session.defaultSession,
    getWindows: BrowserWindow.getAllWindows,
    recordDiagnostic: (event, payload) => {
      runtimeDiagnosticsStore.record(event, payload).catch(() => {});
    }
  });
  registerIpcHandlers();
  applyAppIcon();
  await createWindow();
  if (knowledgeQuitStarted || startupFailed) return;
  articlePrefetcher.start();
  knowledgeAnalysisQueue.start();
}

function openPrimaryInstance() {
  try {
    // Align application data and Chromium's profile for explicit, local alternate profiles.
    // In the normal Finder path we continue to use Electron's existing userData location.
    if (app.commandLine.hasSwitch("user-data-dir")) {
      const profile = app.commandLine.getSwitchValue("user-data-dir");
      if (!path.isAbsolute(profile)) throw new Error("The application data directory must be an absolute path");
      fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
      app.setPath("userData", profile);
    }
    if (!app.requestSingleInstanceLock()) {
      app.exit(0);
      return;
    }
    app.on("second-instance", activateMainWindow);
    app.on("activate", activateMainWindow);
    app.whenReady().then(startApplication).catch(showStartupFailure);
  } catch (error) {
    app.whenReady().then(() => showStartupFailure(error));
  }
}

openPrimaryInstance();

app.on("window-all-closed", () => {
  if (!startupFailed && process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (knowledgeQuitStarted) return;
  event.preventDefault();
  knowledgeQuitStarted = true;
  knowledgeAnalysisQueue?.stop();
  closeKnowledgeOnQuit({
    timeoutMs: 2000,
    flush: () => flushRendererLocalWrites(),
    close: () => knowledgeDatabase?.close()
  }).finally(() => {
    app.quit();
  });
});

async function boundedFlush(action, limit) {
  let timer;
  try {
    await Promise.race([Promise.resolve().then(action), new Promise((resolve) => { timer = setTimeout(resolve, limit); })]);
  } finally {
    clearTimeout(timer);
  }
}

async function flushRendererLocalWrites(windows = [mainWindow]) {
  const live = windows.filter((win) => win && !win.isDestroyed());
  await Promise.all(live.map((win) => win.webContents.executeJavaScript(
    "Promise.allSettled([Promise.resolve().then(() => window.ReaderProgressTracker?.flush()), Promise.resolve().then(() => window.KnowledgeUI?.flushPlace()), Promise.resolve().then(() => window.flushReaderPreferences?.())]).then(() => null)",
    true
  ).catch(() => null)));
  await secureSettingsStore?.flush();
}

function registerIpcHandlers() {
  handleIpc("reading:next", async () => {
    const result = await articlePrefetcher.consume();
    if (result?.site && result?.article?.url) {
      await articlePrefetcher.recordServed(result.site, result.article);
    }
    return result;
  });

  handleIpc("reading:site", async (_event, siteId) => {
    const site = await siteStore.getSite(boundedId(siteId, "Site ID"));
    return readingLoopService.openSite(site);
  });

  handleIpc("reading:progress", async (_event, payload) => {
    if (!knowledgeDatabase?.isOpen?.()) {
      return { ignored: true, reason: "closed", newlyCompleted: false, analysisQueued: false };
    }
    const progress = validateReadingProgress(payload);
    const cachedItem = progress.sessionId.startsWith("shelf:") ? null : await articleCache.getArticle(progress.articleUrl);
    const result = knowledgeDatabase.recordProgress(progress, cachedItem);
    if (result.newlyCompleted || result.analysisQueued) knowledgeAnalysisQueue.wake();
    return result;
  });

  handleIpc("reading:saveLater", async (_event, payload) => {
    return knowledgeDatabase.saveForLater(validateShelfItem(payload));
  });

  handleIpc("reading:captureQueueLink", async (_event, payload) => {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { error: "invalid-link" };
    let articleUrl, articleTitle;
    try {
      articleUrl = normalizeHttpUrl(payload.url, { label: "Article link" });
      articleTitle = boundedString(payload.title, { label: "Title", maxLength: 160 });
    } catch { return { error: "invalid-link" }; }
    return knowledgeDatabase.captureShelfLink({ articleUrl, articleTitle });
  });

  handleIpc("reading:keepQueueCopy", (_event, url, revision, locator) => {
    const source = normalizeHttpUrl(url, { label: "Article link" });
    if (typeof revision !== "string" || !/^[0-9a-f]{64}$/.test(revision)) return { reason: "changed" };
    return knowledgeDatabase.keepQueuedCopy(source, revision, locator);
  });
  handleIpc("reading:openQueueItem", async (_event, url, offline) =>
    queuedReading.open(normalizeHttpUrl(url, { label: "Article link" }), { offline: offline === true }));

  handleIpc("reading:restoreLater", async (_event, payload) => {
    return knowledgeDatabase.restoreReadLater(validateShelfItem(payload));
  });

  handleIpc("reading:removeShelf", async (_event, kind, url) => {
    const safeKind = kind === "recent" ? "recent" : "later";
    return knowledgeDatabase.removeFromShelf(
      safeKind,
      normalizeHttpUrl(url, { label: "Article URL" })
    );
  });

  handleIpc("reading:listShelf", async () => {
    return {
      later: knowledgeDatabase.listShelf("later", 200),
      recent: knowledgeDatabase.listShelf("recent", 50)
    };
  });

  handleIpc("reading:touchRecent", async (_event, payload) => {
    knowledgeDatabase.touchRecent(validateShelfItem(payload));
    return true;
  });

  handleIpc("reading:resumeOffer", async () => {
    return knowledgeDatabase.getResumeOffer();
  });

  handleIpc("reading:openSaved", async (_event, url) => {
    const articleUrl = normalizeHttpUrl(url, { label: "Article URL" });
    const shelfItem = knowledgeDatabase.findShelfArticle(articleUrl);
    const position = knowledgeDatabase.getReadingPosition(articleUrl);
    const cached = await articleCache.getArticle(articleUrl);
    let readerArticle = cached?.readerArticle || null;
    let readerError = null;
    if (!readerArticle) {
      try {
        readerArticle = await extractReaderArticle(articleUrl);
      } catch (error) {
        readerError = error.message;
      }
    }
    const site = cached?.site || {
      id: shelfItem?.siteId || "",
      title: shelfItem?.siteTitle || shelfItem?.siteDomain || "已保存的文章",
      domain: shelfItem?.siteDomain || "",
      url: articleUrl
    };
    const article = {
      ...(cached?.article || {}),
      title: readerArticle?.title || shelfItem?.articleTitle || cached?.article?.title || articleUrl,
      url: articleUrl,
      source: cached?.article?.source || "saved"
    };
    if (readerArticle) {
      knowledgeDatabase.touchRecent({
        articleUrl,
        articleTitle: article.title,
        siteId: site.id || "",
        siteTitle: site.title || "",
        siteDomain: site.domain || "",
        progressPercent: position?.progressPercent || shelfItem?.progressPercent || 0,
        anchor: position?.anchor || shelfItem?.anchor || null
      });
    }
    return {
      site,
      article,
      readerArticle,
      readerError,
      resume: position,
      unavailable: !readerArticle
    };
  });

  handleIpc("knowledge:list", async (_event, filters) => {
    return knowledgeDatabase.listArticles(validateKnowledgeFilters(filters));
  });

  handleIpc("knowledge:page", async (_event, filters) =>
    knowledgeDatabase.listLibraryPage(validateKnowledgeFilters(filters)));
  // The only write path is a native destination picker. The renderer never supplies a path.
  // Imports receive the selected bytes, not permission to read arbitrary local files.
  handleIpc("libraryBackup:export", async () => portableLibrary.export(mainWindow));
  handleIpc("libraryBackup:prepare", async (_event, bytes) => portableLibrary.prepare(bytes));
  handleIpc("libraryBackup:apply", async (_event, token) => portableLibrary.apply(boundedString(token, { label: "Backup token", maxLength: 64 })));
  handleIpc("libraryBackup:discard", async () => { portableLibrary.clear(); return true; });
  handleIpc("knowledge:overview", async (_event, articleId) =>
    knowledgeDatabase.getArticle(positiveInteger(articleId, "Article ID"), { includeBody: false }));
  handleIpc("knowledge:text", async (_event, articleId) =>
    knowledgeDatabase.getLibraryText(positiveInteger(articleId, "Article ID")));

  handleIpc("knowledge:openReread", async (_event, id) =>
    knowledgeDatabase.openSavedReread(positiveInteger(id, "Article ID")));
  handleIpc("knowledge:saveRereadPlace", async (_event, id, place) => {
    if (!knowledgeDatabase?.isOpen?.()) return { saved: false, reason: "closed" };
    return knowledgeDatabase.saveRereadPlace(positiveInteger(id, "Article ID"), validateRereadPlace(place));
  });
  handleIpc("knowledge:latestReread", async () => knowledgeDatabase.getLatestReread());

  handleIpc("knowledge:get", async (_event, articleId) => {
    return knowledgeDatabase.getArticle(positiveInteger(articleId, "Article ID"));
  });

  handleIpc("knowledge:categories", async () => {
    return knowledgeDatabase.listCategories();
  });

  handleIpc("knowledge:saveLocalArticle", async (_event, payload) =>
    knowledgeDatabase.saveLocalArticle(validateLocalArticle(payload)));
  handleIpc("knowledge:removeLocalArticle", async (_event, id) =>
    knowledgeDatabase.removeLocalArticle(positiveInteger(id, "Article ID")));

  handleIpc("knowledge:stats", async () => {
    return knowledgeDatabase.getStats();
  });

  handleIpc("knowledge:update", async (_event, articleId, patch) => {
    return knowledgeDatabase.updateMetadata(
      positiveInteger(articleId, "Article ID"),
      validateKnowledgePatch(patch),
      { includeBody: false }
    );
  });

  handleIpc("knowledge:retry", async (_event, articleId) => {
    const result = knowledgeDatabase.retryArticle(positiveInteger(articleId, "Article ID"));
    knowledgeAnalysisQueue.wake();
    return result;
  });

  function enrichPublicSettings(settings) {
    return {
      ...settings,
      translationEngine: settings.configured ? "groq" : "fallback",
      translationBudget: groqTranslator ? groqTranslator.getBudgetStatus() : null
    };
  }

  handleIpc("knowledge:settings", async () => {
    return enrichPublicSettings(await secureSettingsStore.getPublicSettings());
  });

  handleIpc("settings:reader", async () => secureSettingsStore.getReaderSettings());

  handleIpc("knowledge:saveApiKey", async (_event, apiKey) => {
    const settings = await secureSettingsStore.saveGroqApiKey(
      boundedString(apiKey, { label: "Groq API key", maxLength: 512 })
    );
    translator?.clearMemoryCache?.();
    knowledgeAnalysisQueue.wake();
    return enrichPublicSettings(settings);
  });

  handleIpc("knowledge:saveModel", async (_event, model) => {
    const settings = await secureSettingsStore.saveGroqModel(
      boundedString(model, { label: "Groq model", maxLength: 120 })
    );
    translator?.clearMemoryCache?.();
    return enrichPublicSettings(settings);
  });

  handleIpc("privacy:saveTranslationConsent", async (_event, enabled) => {
    if (typeof enabled !== "boolean") throw new Error("Translation consent must be a boolean");
    return enrichPublicSettings(await secureSettingsStore.saveTranslationConsent(enabled));
  });

  handleIpc("settings:saveReaderPreferences", async (_event, patch) => {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      throw new Error("Reader preferences must be an object");
    }
    const updates = {};
    for (const name of ["fontSize", "width"]) {
      if (patch[name] !== undefined) {
        if (!Number.isFinite(patch[name])) throw new Error("Invalid reader preference value");
        updates[name] = patch[name];
      }
    }
    if (patch.theme !== undefined) {
      if (!isReaderTheme(patch.theme)) throw new Error("Invalid reader theme");
      updates.theme = patch.theme;
    }
    return secureSettingsStore.saveReaderPreferences(updates);
  });

  handleIpc("article:inspect", async (_event, url) => {
    const articleUrl = normalizeHttpUrl(url, { label: "Article URL" });
    const result = await inspectArticle(articleUrl);
    const bypassUrls = await bypassRegistry.getBypassUrls(articleUrl);
    return {
      ...result,
      bypassUrls
    };
  });

  handleIpc("article:readerMode", async (_event, url) => {
    return extractReaderArticle(normalizeHttpUrl(url, { label: "Article URL" }));
  });

  handleIpc("article:openExternal", async (_event, url) => {
    await shell.openExternal(normalizeHttpUrl(url, { label: "External URL" }));
    return true;
  });

  handleIpc("translate:text", async (_event, payload) => {
    const settings = await secureSettingsStore.getPublicSettings();
    if (!settings.translationConsent) {
      throw new Error("Remote translation has not been enabled by the user");
    }
    return translator.translate(validateTranslationPayload(payload));
  });

  handleIpc("sites:list", async () => {
    return siteStore.listSites();
  });

  handleIpc("sites:tree", async () => {
    return siteStore.getTree();
  });

  handleIpc("sites:categories", async () => {
    return siteStore.listCategories();
  });

  handleIpc("onboarding:state", async () => {
    const state = await siteStore.getOnboardingState();
    const hasArchive = knowledgeDatabase.getStats().total > 0;
    return { ...state, show: state.show && !hasArchive, hasArchive };
  });

  handleIpc("onboarding:bookmarkFolders", async () => {
    const folders = await siteStore.listBookmarkFolders();
    return {
      chromeAvailable: folders.available === true,
      chromeMessage: folders.message || "",
      folders: publicFolderTree(folders.folders || [])
    };
  });

  handleIpc("onboarding:apply", async (_event, payload) => {
    const selection = validateOnboardingSelection(payload);
    const result = await siteStore.applyOnboardingSelection(selection);
    articlePrefetcher.invalidate();
    return result;
  });

  handleIpc("onboarding:complete", async () => {
    return siteStore.completeOnboarding();
  });

  handleIpc("sites:importChrome", async (_event, payload) => {
    const selection = validateOnboardingSelection(payload);
    const result = await siteStore.applyOnboardingSelection({
      ...selection,
      completeOnboarding: true
    });
    articlePrefetcher.invalidate();
    return result;
  });

  handleIpc("sites:add", async (_event, payload) => {
    const site = await siteStore.addSite(validateSitePayload(payload));
    articlePrefetcher.invalidate();
    return site;
  });

  handleIpc("sites:update", async (_event, siteId, patch) => {
    const safePatch = validateSitePatch(patch);
    const updated = await siteStore.updateSite(boundedId(siteId, "Site ID"), safePatch);
    if (typeof safePatch.paused === "boolean") articlePrefetcher.invalidate();
    return updated;
  });

  handleIpc("sites:delete", async (_event, siteId) => {
    const sites = await siteStore.deleteSite(boundedId(siteId, "Site ID"));
    articlePrefetcher.invalidate();
    return sites;
  });

  handleIpc("sites:addArticleSource", async (_event, siteId, payload) => {
    return siteStore.addArticleSource(
      boundedId(siteId, "Site ID"),
      validateArticleSourcePayload(payload)
    );
  });

  handleIpc("sites:deleteArticleSource", async (_event, siteId, sourceUrl) => {
    return siteStore.deleteArticleSource(
      boundedId(siteId, "Site ID"),
      normalizeHttpUrl(sourceUrl, { label: "Article source URL" })
    );
  });

  handleIpc("bypass:list", async () => {
    return bypassRegistry.listSources();
  });

  handleIpc("bypass:add", async (_event, payload) => {
    return bypassRegistry.addSource(validateBypassSource(payload));
  });

  handleIpc("bypass:update", async (_event, sourceId, patch) => {
    return bypassRegistry.updateSource(
      boundedId(sourceId, "Bypass source ID"),
      validateBypassPatch(patch)
    );
  });

  handleIpc("bypass:delete", async (_event, sourceId) => {
    return bypassRegistry.deleteSource(boundedId(sourceId, "Bypass source ID"));
  });

  handleIpc("bypass:verificationWindow", async (_event, url) => {
    const verificationUrl = normalizeHttpUrl(url, { label: "Verification URL" });
    const verifyWindow = new BrowserWindow({
      width: 1040,
      height: 760,
      title: "Manual verification",
      webPreferences: {
        session: session.defaultSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    verifyWindow.__readerWindowLabel = "verification";
    attachWindowDiagnostics(verifyWindow, "verification");
    attachRendererLifecycleDiagnostics(verifyWindow, "verification");
    secureRemoteWindow(verifyWindow);
    installVerificationGuards(verifyWindow);
    await verifyWindow.loadURL(verificationUrl);
    return true;
  });

  handleIpc("network:recentErrors", async () => {
    return networkDiagnostics?.getRecentErrors() || [];
  });

  handleIpc("maintenance:cacheUsage", async () => {
    return getCacheUsage(app.getPath("userData"));
  });

  handleIpc("maintenance:clearBrowserCache", async () => {
    return clearBrowserCaches({
      userDataPath: app.getPath("userData"),
      session: session.defaultSession
    });
  });

  handleIpc("renderer:error", async (_event, payload) => {
    logRuntime("renderer_reported_error", validateRendererError(payload));
    return true;
  });

  handleIpc("reading:loopOpen", async () => readingLoopService.open());
  handleIpc("reading:loopSkip", async () => readingLoopService.skip());
  handleIpc("reading:loopCross", async (_event, payload) => {
    const result = await readingLoopService.cross(validateLoopCrossPayload(payload));
    if (result?.snapshot?.analysisQueued) {
      knowledgeAnalysisQueue?.wake?.();
    }
    return result;
  });
  handleIpc("reading:loopAccept", async () => readingLoopService.accept());
  handleIpc("reading:loopState", async () => readingLoopService.getState());
  handleIpc("reading:loopSaveMark", async (_event, payload) => readingLoopService.saveMark(validateReadingMarkPayload(payload)));
  handleIpc("reading:loopResolveBookmark", async (_event, payload) => readingLoopService.resolveBookmark(validateResolveBookmarkPayload(payload)));
  handleIpc("reading:getInsights", async () => readingInsightsService.getInsights());
  handleIpc("reading:submitReviewFeedback", async (_event, payload) => readingInsightsService.submitReviewFeedback(validateReviewFeedbackPayload(payload)));
}

function handleIpc(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    const startedAt = Date.now();
    const senderId = event?.sender?.id || null;
    const debugIpc = Boolean(process.env.SUIYUE_DEBUG_IPC);
    if (debugIpc) {
      logRuntime("ipc_start", {
        channel,
        senderId
      });
    }
    try {
      assertTrustedIpcSender(event);
      const result = await handler(event, ...args);
      if (debugIpc) {
        logRuntime("ipc_success", {
          channel,
          senderId,
          durationMs: Date.now() - startedAt
        });
      }
      return result;
    } catch (error) {
      logRuntime("ipc_failed", {
        channel,
        senderId,
        durationMs: Date.now() - startedAt,
        error: serializeError(error)
      });
      throw error;
    }
  });
}

function secureMainWindow(win) {
  const rendererUrl = pathToFileURL(path.join(__dirname, "../renderer/index.html")).toString();
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (stripUrlHash(url) === rendererUrl) return;
    event.preventDefault();
    openExternalSafely(url);
  });
  win.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
}

function installVerificationGuards(win) {
  const webContentsId = win.webContents.id;
  verificationWebContentsIds.add(webContentsId);
  win.on("closed", () => verificationWebContentsIds.delete(webContentsId));
  if (!verificationPermissionGuardInstalled) {
    verificationPermissionGuardInstalled = true;
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      if (!verificationWebContentsIds.has(webContents?.id)) {
        const isMain = mainWindow && !mainWindow.isDestroyed() && webContents?.id === mainWindow.webContents.id;
        callback(Boolean(isMain && (permission === "clipboard-sanitized-write" || permission === "clipboard-read")));
        return;
      }
      callback(!DENIED_VERIFICATION_PERMISSIONS.has(permission));
    });
  }
  win.webContents.on("will-redirect", (event, url) => {
    guardRemoteNavigation(event, url);
  });
  win.webContents.on("will-frame-navigate", (event, url) => {
    guardRemoteNavigation(event, url);
  });
}

function guardRemoteNavigation(event, url) {
  try {
    normalizeHttpUrl(url, { label: "Navigation URL" });
  } catch {
    event.preventDefault();
  }
}

function publicFolderTree(folders) {
  return (folders || []).map((folder) => ({
    name: folder.name,
    path: folder.path,
    urlCount: folder.urlCount,
    children: publicFolderTree(folder.children)
  }));
}

function secureRemoteWindow(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    try {
      normalizeHttpUrl(url, { label: "Navigation URL" });
    } catch {
      event.preventDefault();
    }
  });
  win.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
}

function openExternalSafely(url) {
  try {
    const externalUrl = normalizeHttpUrl(url, { label: "External URL" });
    shell.openExternal(externalUrl).catch((error) => {
      logRuntime("external_open_failed", { url: redactUrlForLog(externalUrl), error: serializeError(error) });
    });
  } catch {
    // Ignore non-HTTP navigation attempts.
  }
}

function stripUrlHash(value) {
  try {
    const parsed = new URL(String(value || ""));
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return String(value || "");
  }
}

function assertTrustedIpcSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error("Main window is unavailable");
  if (event?.sender?.id !== mainWindow.webContents.id) throw new Error("Untrusted IPC sender");
  const senderUrl = stripUrlHash(event.senderFrame?.url || event.sender?.getURL?.() || "");
  const rendererUrl = pathToFileURL(path.join(__dirname, "../renderer/index.html")).toString();
  if (senderUrl !== rendererUrl) throw new Error("Untrusted IPC origin");
}

function redactUrlForLog(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "[invalid-url]";
  }
}

function attachRendererLifecycleDiagnostics(win, label) {
  win.webContents.on("render-process-gone", (_event, details) => {
    logRuntime("renderer_process_gone", { label, details });
  });
  win.webContents.on("unresponsive", () => {
    logRuntime("renderer_unresponsive", { label });
  });
  win.webContents.on("responsive", () => {
    logRuntime("renderer_responsive", { label });
  });
  win.webContents.on("console-message", (event) => {
    const level = event.level;
    const message = event.message;
    const line = event.lineNumber;
    const sourceId = event.sourceId;
    if (!isConsoleWarningOrError(level)) return;
    logRuntime("renderer_console_error", {
      label,
      level,
      message,
      line,
      sourceId
    });
  });
}

function isConsoleWarningOrError(level) {
  if (typeof level === "number") return level >= 2;
  return ["warning", "error"].includes(String(level).toLowerCase());
}

function serializeError(error) {
  if (!error || typeof error !== "object") {
    return {
      name: "Error",
      message: String(error)
    };
  }
  return {
    name: error.name || "Error",
    message: error.message || String(error),
    code: error.code || null,
    stack: error.stack || null
  };
}

function logRuntime(event, payload = {}) {
  console.info("[runtime]", JSON.stringify({
    event,
    timestamp: Date.now(),
    payload
  }));
  if (shouldPersistRuntimeEvent(event)) {
    runtimeDiagnosticsStore?.record(event, payload).catch(() => {});
  }
}

function shouldPersistRuntimeEvent(event) {
  return /failed|error|exception|rejection|unresponsive|process_gone|renderer_reported_error/.test(String(event));
}

function applyAppIcon() {
  const iconAsset = "assets/app-icon-1024.png";
  const iconPng = path.join(__dirname, "../../", iconAsset);
  let applied = false;
  let failure = null;
  if (process.platform === "darwin" && app.dock && typeof app.dock.setIcon === "function") {
    try {
      app.dock.setIcon(iconPng);
      applied = true;
    } catch (error) {
      failure = error.message || String(error);
    }
  } else {
    failure = "dock_api_unavailable";
  }
  logRuntime("dock_icon_applied", {
    platform: process.platform,
    iconAsset,
    applied,
    failure,
    appName: typeof app.getName === "function" ? app.getName() : null
  });
}
