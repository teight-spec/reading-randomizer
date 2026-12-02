const state = {
  currentSite: null,
  currentArticle: null,
  currentArticleSource: "",
  bypassUrls: [],
  readerArticle: null,
  readerFontSize: 20,
  readerWidth: 720,
  libraryTree: [],
  selectedLibraryFolder: "",
  showingOriginal: false,
  translatePinned: false,
  translationConsent: false,
  translateRequestId: 0,
  translationState: {
    status: "idle",
    updatedAt: Date.now(),
    lastEvent: "init",
    error: null
  },
  translationCache: new Map(),
  lastSelectionKey: "",
  lastSelection: {
    text: "",
    articleId: "",
    key: "",
    capturedAt: 0
  },
  selectionTimer: null,
  lastSelectionInput: null,
  translateGeneration: 0,
  activeTranslateToken: null,
  quickTranslateClosed: true,
  ignoredSelectionKey: "",
  ignoreSelectionUntilEmpty: false,
  toastTimer: null,
  preferenceRevision: 0,
  preferenceWrites: Promise.resolve(),
  preferencesReady: false,
  savedReaderTheme: "paper",
  legacyReaderTheme: null,
  drawerOpener: null,
  eventsBound: false,
  nextReadingRetry: null,
  nextReadingFailedUrl: "",
  savedReaderFontSize: 20,
  savedReaderWidth: 720,
  busy: false,
  shelf: { later: [], recent: [] },
  shelfTab: "later",
  shelfOpenGeneration: 0,
  shelfPendingUrl: "",
  shelfProblem: null,
  queuedReading: null,
  savedLaterUrls: new Set(),
  onboarding: null,
  onboardingStep: 1,
  onboardingMode: "first-run",
  selectedFolderPaths: new Set(),
  selectedPackIds: new Set(),
  resumeOffer: null,
  resumeTimer: null,
  mirrorConfigured: false,
  failedShelfUrl: "",
  failedShelfKind: "later",
  undoReadLater: null,
  readerTheme: "paper",
  zenMode: false,
  currentArticleMinutes: 0,
  insights: null,
  recallIndex: 0,
  recallUpdating: false
};

const elements = {
  status: document.querySelector("#status"),
  articleTitle: document.querySelector("#articleTitle"),
  siteMeta: document.querySelector("#siteMeta"),
  readerModeView: document.querySelector("#readerModeView"),
  readerArticle: document.querySelector("#readerArticle"),
  nextButton: document.querySelector("#nextButton"),
  saveAndNextButton: document.querySelector("#saveAndNextButton"),
  readLaterButton: document.querySelector("#readLaterButton"),
  shelfButton: document.querySelector("#shelfButton"),
  shelfBadge: document.querySelector("#shelfBadge"),
  shelfView: document.querySelector("#shelfView"),
  shelfHeading: document.querySelector("#shelfHeading"),
  shelfStats: document.querySelector("#shelfStats"),
  shelfList: document.querySelector("#shelfList"),
  shelfFeedback: document.querySelector("#shelfFeedback"),
  closeShelfButton: document.querySelector("#closeShelfButton"),
  onboardingView: document.querySelector("#onboardingView"),
  resumePrompt: document.querySelector("#resumePrompt"),
  resumePromptText: document.querySelector("#resumePromptText"),
  todayButton: document.querySelector("#todayButton"),
  libraryButton: document.querySelector("#libraryButton"),
  libraryView: document.querySelector("#libraryView"),
  libraryStats: document.querySelector("#libraryStats"),
  libraryCategories: document.querySelector("#libraryCategories"),
  librarySectionTitle: document.querySelector("#librarySectionTitle"),
  libraryManageButton: document.querySelector("#libraryManageButton"),
  closeLibraryButton: document.querySelector("#closeLibraryButton"),
  searchInput: document.querySelector("#searchInput"),
  knowledgeButton: document.querySelector("#knowledgeButton"),
  sourceManagerButton: document.querySelector("#sourceManagerButton"),
  originalButton: document.querySelector("#originalButton"),
  archiveButton: document.querySelector("#archiveButton"),
  settingsPanelButton: document.querySelector("#settingsPanelButton"),
  aiSettingsButton: document.querySelector("#aiSettingsButton"),
  drawer: document.querySelector("#drawer"),
  drawerTitle: document.querySelector("#drawerTitle"),
  closeDrawerButton: document.querySelector("#closeDrawerButton"),
  bypassPanel: document.querySelector("#bypassPanel"),
  sourcePanel: document.querySelector("#sourcePanel"),
  aiSettingsPanel: document.querySelector("#aiSettingsPanel"),
  aiSettingsStatus: document.querySelector("#aiSettingsStatus"),
  groqSettingsForm: document.querySelector("#groqSettingsForm"),
  groqApiKeyInput: document.querySelector("#groqApiKeyInput"),
  clearGroqApiKeyButton: document.querySelector("#clearGroqApiKeyButton"),
  translationConsentInput: document.querySelector("#translationConsentInput"),
  addSiteForm: document.querySelector("#addSiteForm"),
  siteFolderInput: document.querySelector("#siteFolderInput"),
  siteTitleInput: document.querySelector("#siteTitleInput"),
  siteUrlInput: document.querySelector("#siteUrlInput"),
  siteFeedInput: document.querySelector("#siteFeedInput"),
  importChromeButton: document.querySelector("#importChromeButton"),
  clearCacheButton: document.querySelector("#clearCacheButton"),
  cacheUsage: document.querySelector("#cacheUsage"),
  siteTree: document.querySelector("#siteTree"),
  addBypassForm: document.querySelector("#addBypassForm"),
  bypassNameInput: document.querySelector("#bypassNameInput"),
  bypassTemplateInput: document.querySelector("#bypassTemplateInput"),
  bypassList: document.querySelector("#bypassList"),
  quickTranslate: document.querySelector("#quickTranslate"),
  quickTranslateHandle: document.querySelector("#quickTranslateHandle"),
  quickTranslateSource: document.querySelector("#quickTranslateSource"),
  quickTranslateResult: document.querySelector("#quickTranslateResult"),
  pinTranslateButton: document.querySelector("#pinTranslateButton"),
  closeQuickTranslateButton: document.querySelector("#closeQuickTranslateButton"),
  readingProgress: document.querySelector("#readingProgress"),
  readingProgressBar: document.querySelector("#readingProgressBar"),
  issueNumber: document.querySelector("#issueNumber"),
  onboardingStartButton: document.querySelector("#onboardingStartButton"),
  onboardingSkipButton: document.querySelector("#onboardingSkipButton"),
  onboardingFoldersNextButton: document.querySelector("#onboardingFoldersNextButton"),
  onboardingFinishButton: document.querySelector("#onboardingFinishButton"),
  onboardingFoldersCancelButton: document.querySelector("#onboardingFoldersCancelButton"),
  onboardingFoldersEyebrow: document.querySelector("#onboardingFoldersEyebrow"),
  onboardingFoldersTitle: document.querySelector("#onboardingFoldersTitle"),
  onboardingStepWelcome: document.querySelector("#onboardingStepWelcome"),
  onboardingStepFolders: document.querySelector("#onboardingStepFolders"),
  onboardingStepPacks: document.querySelector("#onboardingStepPacks"),
  bookmarkFolderTree: document.querySelector("#bookmarkFolderTree"),
  bookmarkFolderHint: document.querySelector("#bookmarkFolderHint"),
  bookmarkFolderSummary: document.querySelector("#bookmarkFolderSummary"),
  sourcePackList: document.querySelector("#sourcePackList"),
  resumeContinueButton: document.querySelector("#resumeContinueButton"),
  resumeFreshButton: document.querySelector("#resumeFreshButton"),
  nextReadingNotice: document.querySelector("#nextReadingNotice"),
  insightsButton: document.querySelector("#insightsButton"),
  insightsBadge: document.querySelector("#insightsBadge"),
  sidebarStreakPill: document.querySelector("#sidebarStreakPill"),
  sidebarStreakText: document.querySelector("#sidebarStreakText"),
  insightsView: document.querySelector("#insightsView"),
  insightsSubtitle: document.querySelector("#insightsSubtitle"),
  closeInsightsButton: document.querySelector("#closeInsightsButton"),
  generateDnaCardButton: document.querySelector("#generateDnaCardButton"),
  recallSectionMeta: document.querySelector("#recallSectionMeta"),
  recallCardSlot: document.querySelector("#recallCardSlot"),
  dnaSectionMeta: document.querySelector("#dnaSectionMeta"),
  readingDnaContent: document.querySelector("#readingDnaContent"),
  readingTimeRemaining: document.querySelector("#readingTimeRemaining"),
  listenButton: document.querySelector("#listenButton"),
  quoteCardButton: document.querySelector("#quoteCardButton"),
  zenModeButton: document.querySelector("#zenModeButton"),
  zenExitButton: document.querySelector("#zenExitButton"),
  quickTranslateCardButton: document.querySelector("#quickTranslateCardButton"),
  readingBookmarkCard: document.querySelector("#readingBookmarkCard")
};

const nextReadingSession = window.NextReadingSession.createSession();

const TRANSLATION_STATES = {
  IDLE: "idle",
  SELECTION_CAPTURED: "selection_captured",
  REQUESTING: "requesting",
  SUCCESS: "success",
  FAILED: "failed",
  RATE_LIMITED: "rate_limited"
};

const SelectionService = {
  capture() {
    const snapshot = this.readLiveSelection();
    if (!snapshot) return false;
    this.remember(snapshot.text, snapshot.truncated);
    setTranslationState(TRANSLATION_STATES.SELECTION_CAPTURED, {
      event: "selection_captured",
      textLength: snapshot.text.length,
      articleId: getCurrentArticleId()
    });
    return true;
  },

  getSnapshot() {
    const liveSnapshot = this.readLiveSelection();
    if (liveSnapshot) {
      this.remember(liveSnapshot.text, liveSnapshot.truncated);
      return liveSnapshot;
    }

    if (state.quickTranslateClosed || elements.quickTranslate?.classList.contains("hidden")) return null;
    const text = (state.lastSelection.text || "").trim();
    if (!text || state.lastSelection.articleId !== getCurrentArticleId()) return null;
    return {
      text,
      truncated: text.length >= 4500,
      key: state.lastSelection.key || getTranslationCacheKey(text, "auto")
    };
  },

  getTextSnapshot(text, direction = "auto") {
    const normalized = (text || "").replace(/\s+/g, " ").trim();
    if (normalized) {
      return {
        text: normalized,
        truncated: false,
        key: getTranslationCacheKey(normalized, direction)
      };
    }
    return this.getSnapshot();
  },

  readLiveSelection() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;

    const range = selection.getRangeAt(0);
    if (
      !elements.readerArticle.contains(range.commonAncestorContainer) &&
      !elements.readerArticle.contains(range.startContainer) &&
      !elements.readerArticle.contains(range.endContainer)
    ) {
      return null;
    }

    const normalized = selection.toString().replace(/\s+/g, " ").trim();
    if (!normalized) return null;
    const truncated = normalized.length > 4500;
    const text = truncated ? normalized.slice(0, 4500) : normalized;
    return {
      text,
      truncated,
      key: getTranslationCacheKey(text, "auto")
    };
  },

  remember(text, truncated = false) {
    const normalized = (text || "").replace(/\s+/g, " ").trim();
    if (!normalized) return;
    const finalText = truncated || normalized.length > 4500 ? normalized.slice(0, 4500) : normalized;
    state.lastSelection = {
      text: finalText,
      articleId: getCurrentArticleId(),
      key: getTranslationCacheKey(finalText, "auto"),
      capturedAt: Date.now()
    };
  },

  reset() {
    state.lastSelection = {
      text: "",
      articleId: getCurrentArticleId(),
      key: "",
      capturedAt: 0
    };
    setTranslationState(TRANSLATION_STATES.IDLE, {
      event: "selection_reset",
      articleId: getCurrentArticleId()
    });
  }
};

const TranslationService = {
  async translate({ text = "", direction = "auto", cacheKey = "", source = "manual", token = null } = {}) {
    const snapshot = SelectionService.getTextSnapshot(text, direction);
    if (!snapshot?.text || snapshot.text.length < 2) {
      const message = "请先选择需要翻译的文本。";
      setTranslationState(TRANSLATION_STATES.FAILED, {
        event: "empty_selection",
        source,
        error: message
      });
      showToast(message);
      return {
        translatedText: message,
        provider: "none",
        cached: false,
        error: "empty_selection"
      };
    }

    const key = cacheKey || snapshot.key || getTranslationCacheKey(snapshot.text, direction);
    if (state.translationCache.has(key)) {
      const result = {
        ...state.translationCache.get(key),
        cached: true
      };
      if (token && !isCurrentTranslateToken(token)) {
        return { ...result, stale: true };
      }
      setTranslationState(TRANSLATION_STATES.SUCCESS, {
        event: "translate_request_success",
        source,
        cached: true,
        textLength: snapshot.text.length,
        provider: result.provider
      });
      return result;
    }

    const bridge = this.getBridge();
    if (!bridge) {
      const message = "翻译服务暂不可用，请重新打开应用。";
      setTranslationState(TRANSLATION_STATES.FAILED, {
        event: "ipc_missing",
        source,
        error: message
      });
      showToast(message);
      return {
        translatedText: message,
        provider: "ipc",
        cached: false,
        error: "ipc_missing"
      };
    }

    const requestId = ++state.translateRequestId;
    setTranslationState(TRANSLATION_STATES.REQUESTING, {
      event: "translate_request_start",
      source,
      direction,
      textLength: snapshot.text.length,
      requestId
    });

    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await bridge({
          text: snapshot.text,
          direction,
          articleId: getCurrentArticleId(),
          selectionKey: key
        });
        if ((token && !isCurrentTranslateToken(token)) || requestId !== state.translateRequestId) {
          return {
            ...result,
            stale: true
          };
        }

        if (result.error) {
          const rateLimited = isRateLimited(result);
          setTranslationState(rateLimited ? TRANSLATION_STATES.RATE_LIMITED : TRANSLATION_STATES.FAILED, {
            event: rateLimited ? "rate_limited" : "translate_request_failed",
            source,
            provider: result.provider,
            textLength: snapshot.text.length,
            error: result.error || result.translatedText
          });
          showToast(rateLimited ? "翻译请求过于频繁，请稍后重试。" : "翻译失败，请重试。");
          return result;
        }

        state.translationCache.set(key, result);
        if (state.translationCache.size > 200) {
          state.translationCache.delete(state.translationCache.keys().next().value);
        }
        setTranslationState(TRANSLATION_STATES.SUCCESS, {
          event: "translate_request_success",
          source,
          provider: result.provider,
          cached: false,
          textLength: snapshot.text.length,
          requestId
        });
        return result;
      } catch (error) {
        lastError = error;
        if (attempt === 0) await sleep(250);
      }
    }

    const rateLimited = isRateLimited(lastError);
    setTranslationState(rateLimited ? TRANSLATION_STATES.RATE_LIMITED : TRANSLATION_STATES.FAILED, {
      event: rateLimited ? "rate_limited" : "translate_request_failed",
      source,
      textLength: snapshot.text.length,
      error: lastError?.message || "未知翻译错误"
    });
    showToast(rateLimited ? "翻译请求过于频繁，请稍后重试。" : "翻译失败，请重试。");
    throw lastError;
  },

  getBridge() {
    if (window.readerApi?.translateText) {
      return (payload) => window.readerApi.translateText(payload);
    }
    return null;
  }
};

let mainFind;

window.readerRuntimeReporter?.install?.(getRuntimeContext);
boot().catch((error) => {
  reportRuntimeError("boot_failed", error);
  setStatus(`启动失败：${error.message}`);
});

async function boot() {
  window.ReaderProgressTracker?.configure({
    scrollElement: elements.readerModeView,
    getContext: getReadingTrackerContext,
    getAnchor: () => window.ReadingAnchor?.captureFromDom?.(elements.readerModeView, elements.readerArticle) || null,
    isReaderVisible,
    onProgress: renderReadingProgress,
    onCompleted: (result) => {
      refreshIssueNumber();
      refreshInsights().catch(() => {});
      if (result?.removedFromLater) {
        showUndoToast("已读完，已移出稍后读", async () => {
          await window.readerApi.restoreReadLater(result.removedFromLater);
          await refreshShelf();
        });
      } else {
        showToast("文章已读完，并已收录到知识库。AI 分析正在排队。");
      }
      refreshShelf();
    },
    onError: (error) => reportRuntimeError("reading_progress_failed", error)
  });
  mainFind = window.DocumentFind?.configure({
    slot: document.getElementById("articleFindSlot"),
    toggle: document.getElementById("articleFindToggle"),
    scroll: elements.readerModeView,
    // Searching mounted text is local. Navigation may still be waiting on the
    // origin after the reader has already painted and accepted scrolling.
    active: isReaderVisible,
    capture: () => window.ReadingAnchor?.captureFromDom?.(elements.readerModeView, elements.readerArticle),
    restore: anchor => restoreReadingPosition({ anchor }, { indicate: false }),
    onStart: anchor => {
      if (state.queuedReading) state.queuedReading.originBeforeFind = queuePassageLocator();
      clearTimeout(state.selectionTimer);
      if (!state.translatePinned) closeQuickTranslate({ explicit: false });
      window.ReaderProgressTracker?.pauseForLookup(anchor);
    },
    onStop: keep => {
      if (state.queuedReading) delete state.queuedReading.originBeforeFind;
      window.ReaderProgressTracker?.resumeAfterLookup(keep);
    }
  });
  window.KnowledgeUI?.configure({
    onOpen: () => {
      mainFind?.close({ focus: false });
      if (!state.undoReadLater) setStatus("就绪");
      setZenMode(false);
      window.VoiceReader?.stop?.({ silent: true });
      elements.insightsView?.classList.add("hidden");
      elements.insightsButton?.classList.remove("active");
      elements.todayButton?.classList.remove("active");
      elements.libraryButton?.classList.remove("active");
      window.ReaderProgressTracker?.flush();
    },
    onClose: () => {
      window.ReaderProgressTracker?.recordInteraction();
    },
    setStatus: showToast
  });
  window.LocalIntake?.configure({
    save: (item) => window.readerApi.saveLocalArticle(item),
    openSaved: async (id) => {
      prepareKnowledgeView();
      if (!await window.KnowledgeUI.openArticleInRereader(id)) throw new Error("Saved article is unavailable");
    },
    notify: showToast
  });
  window.LibraryBackup?.configure({
    openLibrary: async () => {
      prepareKnowledgeView();
      await window.KnowledgeUI?.open();
      document.getElementById("knowledgeSearchInput")?.focus();
    }
  });
  window.QueueCapture?.configure({ onSaved: showCapturedLink, notify: showToast });
  window.QuoteCardStudio?.configure?.({ onStatus: showToast });
  window.VoiceReader?.configure?.({
    getArticleElement: () => elements.readerArticle,
    onStatus: showToast
  });
  initReaderTheme();
  configureReadingLoopView();
  bindEvents();
  await refreshSites();
  await refreshCacheUsage();
  await refreshBypassSources();
  await restoreReaderSettings();
  await refreshIssueNumber();
  await refreshShelf();
  refreshInsights().catch(() => {});
  const onboarding = await window.readerApi.getOnboardingState?.();
  if (onboarding?.siteCount === 0 && state.shelf.later.length && !window.QueueCapture?.isOpen?.() &&
      !window.KnowledgeUI?.isOpen?.() && !isLibraryOpen() && !isInsightsOpen() &&
      !window.LocalIntake?.isOpen?.() && !window.LibraryBackup?.isOpen?.() && !elements.drawer?.open) {
    await openShelfView();
    return;
  }
  if (onboarding?.show) {
    showOnboarding(onboarding, "first-run");
    return;
  }
  if (onboarding?.siteCount === 0 && onboarding?.hasArchive) {
    // Do not toggle back out when the reader already navigated here during startup.
    const alreadyNavigated = window.KnowledgeUI?.isOpen?.() || isLibraryOpen() || isShelfOpen()
      || isInsightsOpen() || window.LocalIntake?.isOpen?.();
    renderEmptyLibrary("还没有阅读来源，你仍然可以带一篇文章进来。");
    if (!alreadyNavigated) {
      prepareKnowledgeView();
      await window.KnowledgeUI?.open();
    }
    return;
  }
  await startReadingLoop();
}

function bindEvents() {
  if (state.eventsBound) return;
  state.eventsBound = true;

  document.addEventListener("click", handleDocumentClick);
  document.addEventListener("submit", handleDocumentSubmit);
  document.addEventListener("change", handleDocumentChange);
  document.addEventListener("keydown", handleReadingShortcut);
  elements.resumePrompt?.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) return;
    armResumeTimer();
  });
  document.addEventListener("pointerdown", recordQuickTranslateInput, true);
  document.addEventListener("pointerup", (event) => {
    recordQuickTranslateInput(event);
    handleReaderSelectionEvent(event);
  }, true);
  document.addEventListener("keyup", (event) => {
    recordQuickTranslateInput(event);
    handleReaderSelectionEvent(event);
  }, true);
  document.addEventListener("selectionchange", handleSelectionChange);
  elements.drawer?.addEventListener("close", () => {
    if (elements.drawer.open) return;
    const target = state.drawerOpener;
    state.drawerOpener = null;
    const focused = document.activeElement;
    // Chromium may already have restored focus, or the reader may have
    // opened Find by the time the native close event is dispatched.
    if (focused && focused !== document.body && focused !== document.documentElement &&
        !elements.drawer.contains(focused)) return;
    if (target?.isConnected && target.getClientRects().length) target.focus();
  });
  let searchTimer = null;
  elements.searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderLibraryView(), 120);
  });
  elements.translationConsentInput?.addEventListener("change", () => {
    runAction("privacy:translationConsent", saveTranslationConsent);
  });
}

function handleDocumentClick(event) {
  const target = event.target;
  const button = target.closest?.("button");
  if (!button) {
    openReaderLinkExternally(event);
    return;
  }

  if (button.id === "keepQueuedCopy") { runAction("reading:keepQueueCopy", keepCurrentQueueCopy); return; }
  if (button === elements.nextButton) { runAction("reading:skip", requestLoopSkip); return; }
  if (button === elements.saveAndNextButton) { runAction("reading:saveAndSkip", saveCurrentAndSkip); return; }
  if (button === elements.readLaterButton) { runAction("reading:saveLater", toggleReadLater); return; }
  if (button === elements.todayButton) { runAction("reading:today", returnToToday); return; }
  if (button === elements.libraryButton) { runAction("library:open", openLibraryView); return; }
  if (button === elements.closeLibraryButton) { showReader(); return; }
  if (button.id === "readerLayoutButton") { openDrawer("sources", button); return; }
  if (button === elements.libraryManageButton) { openDrawer("sources", button); return; }
  if (button === elements.knowledgeButton) { runAction("knowledge:toggle", toggleKnowledgeView); return; }
  if (button === elements.shelfButton) { runAction("shelf:open", openShelfView); return; }
  if (button === elements.closeShelfButton) { runAction("reading:today", returnToToday); return; }
  if (button.dataset.shelfReturn) { runAction("shelf:back", returnToQueue); return; }
  if (button.dataset.queueCapture) { window.QueueCapture?.open(button); return; }
  if (button === elements.insightsButton || button === elements.sidebarStreakPill) { runAction("insights:open", openInsightsView); return; }
  if (button === elements.closeInsightsButton) { showReader(); return; }
  if (button === elements.generateDnaCardButton) { openReadingDnaCard(); return; }
  if (button === elements.listenButton) { window.VoiceReader?.toggle?.(elements.readerArticle); return; }
  if (button === elements.quoteCardButton) { openQuoteCardFromReader(); return; }
  if (button === elements.quickTranslateCardButton) { openQuoteCardFromQuickTranslate(); return; }
  if (button === elements.readingBookmarkCard) { openQuoteCardFromBookmark(); return; }
  if (button === elements.zenModeButton) { toggleZenMode(); return; }
  if (button === elements.zenExitButton) { setZenMode(false); return; }
  if (button === elements.sourceManagerButton) { openDrawer("sources", button); return; }
  if (button === elements.originalButton) { runAction("article:openOriginal", openOriginal); return; }
  if (button === elements.aiSettingsButton) { openDrawer("ai"); return; }
  if (button.id === "settingsBackButton") { openDrawer("sources"); return; }
  if (button.dataset.localIntake === "sample") { window.LocalIntake.sample(); return; }
  if (button.dataset.localIntake === "compose") { window.LocalIntake.open(); return; }
  if (button.dataset.libraryBackup) { window.LibraryBackup?.open(button); return; }
  if (button === elements.onboardingStartButton) { runAction("onboarding:chooseBookmarks", chooseWelcomeBookmarks); return; }
  if (button.id === "onboardingPacksButton") { setOnboardingStep(3); return; }
  if (button.dataset.onboardingBack === "true") { setOnboardingStep(1); return; }
  if (button === elements.onboardingSkipButton) { runAction("onboarding:skip", skipOnboarding); return; }
  if (button === elements.onboardingFoldersNextButton) { runAction("onboarding:folders", advanceFromFolderStep); return; }
  if (button === elements.onboardingFoldersCancelButton) { showReader(); return; }
  if (button === elements.onboardingFinishButton) { runAction("onboarding:finish", finishOnboarding); return; }
  if (button === elements.resumeContinueButton) { runAction("reading:resume", continueResume); return; }
  if (button === elements.resumeFreshButton) { runAction("reading:fresh", dismissResumeAndReadNew); return; }
  if (button.id === "openMirrorButton") { runAction("article:openArchive", openNextBypass); return; }
  if (button.id === "removeFailedShelfButton") { runAction("shelf:removeFailed", removeFailedShelfArticle); return; }
  if (button.id === "backToShelfButton") { runAction("shelf:back", openShelfView); return; }
  if (button.id === "retryLibraryButton") { runAction("library:retry", refreshSites); return; }
  if (button.id === "retryShelfButton") { runAction("shelf:retry", refreshShelf); return; }
  if (button.id === "retryInsightsButton") { runAction("insights:retry", refreshInsights); return; }
  if (button.id === "undoReadLaterButton") {
    const undo = state.undoReadLater;
    state.undoReadLater = null;
    if (undo) runAction("shelf:undo", undo);
    return;
  }
  if (button === elements.closeDrawerButton) { closeDrawer(); return; }
  if (button === elements.importChromeButton) { runAction("sites:importChrome", importChromeSites); return; }
  if (button === elements.clearCacheButton) { runAction("maintenance:clearCache", clearBrowserCache); return; }
  if (button === elements.clearGroqApiKeyButton) { runAction("knowledge:clearApiKey", clearGroqApiKey); return; }
  if (button.dataset.readerStep) {
    if (button.dataset.readerStep === "font-minus") adjustReaderFont(-1);
    else if (button.dataset.readerStep === "font-plus") adjustReaderFont(1);
    else if (button.dataset.readerStep === "width-minus") adjustReaderWidth(-80);
    else if (button.dataset.readerStep === "width-plus") adjustReaderWidth(80);
    return;
  }
  if (button === elements.closeQuickTranslateButton) { closeQuickTranslate({ explicit: true }); return; }
  if (button === elements.pinTranslateButton) { toggleTranslatePin(); return; }
  if (button.id === "readingMarkSave") { runAction("reading:saveMark", saveReadingMark); return; }

  if (button.dataset.libraryFolder !== undefined) {
    state.selectedLibraryFolder = button.dataset.libraryFolder;
    renderLibraryView();
    return;
  }
  if (button.dataset.siteAction) { runAction(`site:${button.dataset.siteAction}`, () => handleSiteAction(button)); return; }
  if (button.dataset.sourceAction) { runAction(`source:${button.dataset.sourceAction}`, () => handleSourceAction(button)); return; }
  if (button.dataset.bypassAction) { runAction(`bypass:${button.dataset.bypassAction}`, () => handleBypassAction(button)); return; }
  if (button.dataset.shelfTab) { setShelfTab(button.dataset.shelfTab); return; }
  if (button.dataset.shelfAction) { runAction(`shelf:${button.dataset.shelfAction}`, () => handleShelfAction(button)); return; }
  if (button.dataset.nextReadingAction) {
    runAction(`reading:${button.dataset.nextReadingAction}`, () => handleNextReadingNoticeAction(button));
    return;
  }
  if (button.dataset.themeChoice) {
    setReaderTheme(button.dataset.themeChoice);
    return;
  }
  if (button.dataset.recallAction) {
    runAction(`insights:${button.dataset.recallAction}`, () => handleRecallAction(button));
  }
}

function handleDocumentChange(event) {
  const input = event.target;
  if (input?.dataset?.folderPath !== undefined && input.type === "checkbox") {
    if (input.checked) state.selectedFolderPaths.add(input.dataset.folderPath);
    else state.selectedFolderPaths.delete(input.dataset.folderPath);
    updateFolderSummary();
    updateFinishButton();
  }
  if (input?.dataset?.packId !== undefined && input.type === "checkbox") {
    if (input.checked) state.selectedPackIds.add(input.dataset.packId);
    else state.selectedPackIds.delete(input.dataset.packId);
    updateFinishButton();
  }
}

function isReaderVisible() {
  if (elements.drawer?.open || window.LocalIntake?.isOpen?.() || window.LibraryBackup?.isOpen?.() || window.QueueCapture?.isOpen?.()
      || isInsightsOpen() || window.QuoteCardStudio?.isOpen?.()) return false;
  return window.ReadingAnchor.isReaderShortcutEnabled({
    readerVisible: !elements.readerModeView.classList.contains("hidden"),
    libraryOpen: isLibraryOpen(),
    shelfOpen: isShelfOpen(),
    onboardingOpen: isOnboardingOpen(),
    knowledgeOpen: Boolean(window.KnowledgeUI?.isOpen?.())
  });
}

function handleReadingShortcut(event) {
  if (event.defaultPrevented) return;
  if (elements.drawer?.open || window.LocalIntake?.isOpen?.() || window.LibraryBackup?.isOpen?.() ||
      window.QueueCapture?.isOpen?.() || window.QuoteCardStudio?.isOpen?.()) return;
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && !event.isComposing &&
      String(event.key).toLowerCase() === "l") {
    event.preventDefault();
    window.QueueCapture?.open(document.activeElement);
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing || mainFind?.isOpen()) return;
  if (event.key === "Escape" && state.zenMode && !window.QuoteCardStudio?.isOpen?.()) {
    event.preventDefault();
    setZenMode(false);
    return;
  }
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) return;
  const key = String(event.key || "").toLowerCase();
  if (key !== "s" && key !== "n" && key !== "f") return;
  if (!isReaderVisible() || state.busy) return;
  if (key === "f") {
    event.preventDefault();
    toggleZenMode();
    return;
  }
  if (key === "s") {
    if (!state.currentArticle?.url || state.queuedReading) return;
    event.preventDefault();
    runAction("reading:saveLater", toggleReadLater);
  }
  if (key === "n") {
    event.preventDefault();
    if (state.queuedReading) {
      runAction("shelf:back", returnToQueue);
      return;
    }
    dismissResumePrompt();
    runAction("reading:skip", requestLoopSkip);
  }
}

function handleDocumentSubmit(event) {
  if (event.target === elements.addSiteForm) runAction("sites:add", () => addSite(event));
  if (event.target === elements.addBypassForm) runAction("bypass:add", () => addBypassSource(event));
  if (event.target === elements.groqSettingsForm) runAction("knowledge:saveApiKey", () => saveGroqApiKey(event));
}

function handleReaderSelectionEvent(event) {
  if (isInsideQuickTranslate(event.target)) return;
  if (elements.readerModeView.contains(event.target)) {
    if (SelectionService.capture()) maybeScheduleCapturedSelection();
    else {
      state.ignoreSelectionUntilEmpty = false;
      state.ignoredSelectionKey = "";
      maybeAutoRetractQuickTranslate();
    }
  }
}

function handleSelectionChange() {
  if (SelectionService.capture()) {
    maybeScheduleCapturedSelection();
    return;
  }
  state.ignoreSelectionUntilEmpty = false;
  state.ignoredSelectionKey = "";
  maybeAutoRetractQuickTranslate();
}

function maybeScheduleCapturedSelection() {
  if (mainFind?.isOpen()) return;
  const snapshot = SelectionService.getSnapshot();
  if (!snapshot) return;
  if (state.ignoreSelectionUntilEmpty && snapshot.key === state.ignoredSelectionKey) return;
  state.ignoreSelectionUntilEmpty = false;
  state.ignoredSelectionKey = "";
  scheduleSelectionTranslation();
}

function isInsideQuickTranslate(target) {
  return Boolean(target && elements.quickTranslate && elements.quickTranslate.contains(target));
}

function isInsideReaderBody(target) {
  if (!target || isInsideQuickTranslate(target)) return false;
  return Boolean(elements.readerArticle?.contains(target) || elements.readerModeView?.contains(target));
}

function recordQuickTranslateInput(event) {
  state.lastSelectionInput = {
    type: event.type,
    isPanel: isInsideQuickTranslate(event.target),
    isBody: isInsideReaderBody(event.target),
    isPointer: event.type === "pointerdown" || event.type === "pointerup",
    isKey: event.type === "keyup" || event.type === "keydown",
    at: Date.now()
  };
}

function isExplicitBodyClearInput() {
  const input = state.lastSelectionInput;
  if (!input || input.isPanel || !input.isBody) return false;
  return input.isPointer || input.isKey;
}

function maybeAutoRetractQuickTranslate() {
  if (state.translatePinned) return;
  if (!isExplicitBodyClearInput()) return;
  closeQuickTranslate({ explicit: false });
}

async function loadNextReading() {
  dismissResumePrompt();
  state.resumeOffer = null;
  state.nextReadingRetry = { type: "next" };
  await requestNextReading({
    pendingStatus: "正在为你挑选一篇新文章…",
    action: "next",
    fetchReading: () => window.readerApi.getNextReading()
  });
}

async function requestNextReading({ pendingStatus, fetchReading, action = "next" }) {
  mainFind?.close({ focus: false });
  const generation = nextReadingSession.begin();
  const hasCurrent = Boolean(state.currentArticle);
  const savedScrollTop = elements.readerModeView?.scrollTop || 0;
  setBusy(true);
  setStatus(pendingStatus);
  if (!hasCurrent) renderReaderLoading();

  try {
    const result = await fetchReading();
    const settled = window.NextReadingSession.settleRequest(
      nextReadingSession,
      generation,
      { result, action, offline: navigator.onLine === false },
      { article: state.currentArticle }
    );
    if (!settled.accepted) return;
    await applySettledReading(settled, result);
  } catch (error) {
    const settled = window.NextReadingSession.settleRequest(
      nextReadingSession,
      generation,
      { error, action, offline: navigator.onLine === false },
      { article: state.currentArticle }
    );
    if (!settled.accepted) return;
    await applySettledReading(settled, null);
  } finally {
    if (nextReadingSession.isCurrent(generation)) setBusy(false);
  }

  async function applySettledReading(settled, result) {
    if (settled.view?.applyLoopResult && result) {
      hideNextReadingNotice();
      await applyLoopResult(result);
      return;
    }
    await applyNextReadingView(settled.view, { savedScrollTop });
  }
}

async function applyNextReadingView(view, { savedScrollTop } = {}) {
  hideNextReadingNotice();
  if (view.replaceCurrent && view.nextReading) {
    await window.ReaderProgressTracker?.stop();
    setQueuedReading();
    state.currentSite = view.nextReading.site;
    state.currentArticle = view.nextReading.article;
    state.currentArticleSource = view.nextReading.article.source || "";
    state.readerArticle = view.nextReading.readerArticle;
    state.bypassUrls = [];
    state.nextReadingFailedUrl = "";
    renderCurrentReading();
    await refreshSites();
    renderReaderArticle(view.nextReading.readerArticle);
    showReader();
    rememberRecentArticle();
    await inspectPaywall();
    window.ReadingLoopView?.setReliableEnd?.({
      paywalled: Boolean(state.paywallDetection?.paywalled),
      infiniteOrUnknownEnd: false
    });
    window.ReadingLoopView?.setSkipLabel?.(true);
    return;
  }

  if (view.keepCurrent) {
    if (elements.readerModeView) elements.readerModeView.scrollTop = savedScrollTop;
    setStatus(view.notice?.message || "挑选下一篇没有成功，仍留在当前文章。");
    showNextReadingNotice(view.notice);
    showReader();
    return;
  }

  if (view.showSessionEnd) {
    state.currentArticle = null;
    state.readerArticle = null;
    window.ReadingLoopView?.showSessionEnd?.();
    showReader();
    setStatus("这次先到这里");
    return;
  }

  if (view.showImportGuide) {
    renderEmptyLibrary(view.notice?.message || "还没有阅读来源，请添加网站或导入书签。");
    // A late home-feed result is not a problem with the on-screen archive.
    if (!window.KnowledgeUI?.isOpen?.()) setStatus(view.notice?.message || "");
    return;
  }

  renderStartFailure(view.notice);
  setStatus(view.notice?.message || "");
}

function hideNextReadingNotice() {
  if (!elements.nextReadingNotice) return;
  elements.nextReadingNotice.classList.add("hidden");
  elements.nextReadingNotice.innerHTML = "";
}

function showNextReadingNotice(notice) {
  if (!elements.nextReadingNotice || !notice) return;
  const actions = [];
  if (notice.canRetry) {
    actions.push('<button type="button" data-next-reading-action="retry">重试</button>');
  }
  if (notice.openOriginalUrl) {
    actions.push(`<button type="button" class="ghost" data-next-reading-action="open-original" data-url="${escapeHtml(notice.openOriginalUrl)}">打开原文</button>`);
  }
  actions.push('<button type="button" class="ghost" data-next-reading-action="open-knowledge">打开知识库</button>');
  elements.nextReadingNotice.innerHTML = `
    <p>${escapeHtml(notice.message || "")}</p>
    ${actions.length ? `<div class="notice-actions">${actions.join("")}</div>` : ""}
  `;
  elements.nextReadingNotice.classList.remove("hidden");
  state.nextReadingFailedUrl = notice.openOriginalUrl || "";
}

function renderStartFailure(notice) {
  window.VoiceReader?.stop?.({ silent: true });
  state.currentSite = null;
  state.currentArticle = null;
  state.readerArticle = null;
  state.currentArticleMinutes = 0;
  updateRemainingReadingTime(0, true);
  window.ReadingLoopView?.hideAllOverlays?.();
  elements.articleTitle.textContent = "随阅";
  elements.siteMeta.textContent = notice?.message || "";
  const title = notice?.kind === "offline" ? "现在没有网络。"
    : notice?.kind === "extract_failed" ? "这篇文章还读不了。" : "暂时还没有下一篇。";
  const actions = [];
  if (notice?.canRetry) {
    actions.push('<button type="button" data-next-reading-action="retry">重试</button>');
  }
  if (notice?.openOriginalUrl) {
    actions.push(`<button type="button" class="ghost" data-next-reading-action="open-original" data-url="${escapeHtml(notice.openOriginalUrl)}">打开原文</button>`);
  }
  actions.push('<button type="button" class="ghost" data-next-reading-action="open-knowledge">打开知识库</button>');
  resetReaderScroll();
  elements.readerArticle.innerHTML = `
    <div class="empty-state">
      <h1>${title}</h1>
      <p>${escapeHtml(notice?.message || "")}</p>
      <div class="notice-actions">${actions.join("")}</div>
    </div>
  `;
  state.nextReadingFailedUrl = notice?.openOriginalUrl || "";
}

async function handleNextReadingNoticeAction(button) {
  const action = button.dataset.nextReadingAction;
  if (action === "open-knowledge") {
    if (!window.KnowledgeUI?.isOpen?.()) {
      prepareKnowledgeView();
      await window.KnowledgeUI?.open();
      if (window.KnowledgeUI?.isOpen?.()) document.getElementById("knowledgeSearchInput")?.focus();
    }
    return;
  }
  if (action === "retry") {
    if (state.nextReadingRetry?.type === "site" && state.nextReadingRetry.siteId) {
      await loadSiteReading(state.nextReadingRetry.siteId);
      return;
    }
    if (state.nextReadingRetry?.type === "skip") {
      await requestLoopSkip();
      return;
    }
    if (state.nextReadingRetry?.type === "open") {
      await startReadingLoop();
      return;
    }
    await loadNextReading();
    return;
  }
  if (action === "open-original") {
    const href = button.dataset.url || state.nextReadingFailedUrl;
    if (!href) return;
    await window.readerApi.openExternalArticle(href);
    setStatus("已在外部浏览器打开原文。");
  }
}

function renderCurrentReading() {
  elements.articleTitle.textContent = state.currentArticle.title || state.currentArticle.url;
  elements.siteMeta.textContent = `${state.currentSite.domain} · ${state.currentArticle.source || "文章"}`;
  setStatus("就绪");
}

async function toggleKnowledgeView() {
  if (window.KnowledgeUI?.isOpen?.()) {
    showReader();
    return;
  }
  prepareKnowledgeView();
  await window.ReaderProgressTracker?.flush();
  await window.KnowledgeUI?.open();
}

function prepareKnowledgeView() {
  mainFind?.close({ focus: false });
  cancelShelfOpen();
  forceCloseQuickTranslate();
  closeDrawer();
  elements.libraryView?.classList.add("hidden");
  elements.shelfView?.classList.add("hidden");
  elements.onboardingView?.classList.add("hidden");
  elements.libraryButton?.classList.remove("active");
  elements.shelfButton?.classList.remove("active");
}

function getReadingTrackerContext() {
  if (!state.currentArticle?.url || !state.readerArticle?.content) return null;
  return {
    articleUrl: state.currentArticle.url,
    articleTitle: state.readerArticle.title || state.currentArticle.title,
    readingMode: state.queuedReading ? "shelf" : "today",
    siteId: state.currentSite?.id || "",
    siteTitle: state.currentSite?.title || "",
    siteDomain: state.currentSite?.domain || ""
  };
}

function renderReadingProgress(progress) {
  if (!elements.readingProgress) return;
  if (!progress) {
    elements.readingProgress.textContent = "阅读进度 0%";
    if (elements.readingProgressBar) elements.readingProgressBar.style.width = "0%";
    elements.readingProgress.classList.remove("complete");
    elements.readingProgress.removeAttribute("title");
    updateRemainingReadingTime(0, false);
    return;
  }
  if (progress.completed) {
    elements.readingProgress.textContent = "已完成 · 已收录";
    if (elements.readingProgressBar) elements.readingProgressBar.style.width = "100%";
    elements.readingProgress.classList.add("complete");
    elements.readingProgress.title = "已达到有效阅读、阅读深度和文末停留要求";
    updateRemainingReadingTime(100, true);
    return;
  }
  const completion = window.ReaderProgressTracker?.getDisplayPercent?.(progress)
    ?? Math.round(Math.max(0, Math.min(1, Number(progress.maxScrollDepth || 0))) * 100);
  elements.readingProgress.textContent = `阅读进度 ${completion}%`;
  if (elements.readingProgressBar) elements.readingProgressBar.style.width = `${completion}%`;
  elements.readingProgress.classList.remove("complete");
  elements.readingProgress.title = [
    `有效阅读 ${formatReadingDuration(progress.activeMs)}`,
    `最深阅读 ${completion}%`,
    `文末停留 ${formatReadingDuration(progress.bottomDwellMs)}`
  ].join(" · ");
  updateRemainingReadingTime(completion, false);
}

async function inspectPaywall() {
  if (!state.currentArticle?.url) return;

  try {
    const result = await window.readerApi.inspectArticle(state.currentArticle.url);
    state.bypassUrls = result.bypassUrls || [];
    state.paywallDetection = result;
    if (result.paywalled && result.outcome === "paywall") {
      renderReaderNotice("");
      await openConfiguredMirrorOnce();
      return;
    }
    if (result.outcome === "no_paywall") {
      renderReaderNotice("");
      return;
    }
    const reason = result.reason || result.outcome || "unknown";
    setStatus(result.outcome === "original_failure"
      ? `原文未能打开（${reason}），未当作付费墙，也未改开镜像。`
      : `未能确认是否有付费墙（${reason}），仍显示原文，未改开镜像。`);
  } catch (error) {
    setStatus(`原文检测失败：${error.message}。未当作付费墙，也未改开镜像。`);
  }
}

async function openConfiguredMirrorOnce() {
  if (!state.currentArticle?.url) return;
  if (state.mirrorOpenAttemptedFor === state.currentArticle.url) {
    setStatus("已尝试为这篇文章打开镜像，不再自动重试。");
    return;
  }
  const first = (state.bypassUrls || []).find((source) => source?.url) || null;
  if (!first) {
    setStatus("检测到付费墙，但没有可用的镜像来源，未打开镜像。");
    return;
  }
  state.mirrorOpenAttemptedFor = state.currentArticle.url;
  try {
    await window.readerApi.openExternalArticle(first.url);
    setStatus(`已请求用镜像打开（${first.name || "镜像"}）。镜像页是否成功加载未在本地验证。`);
  } catch (error) {
    setStatus(`镜像打开失败：${error.message}。这不是原文失败，也不会自动改试其他镜像。`);
  }
}

async function openNextBypass() {
  await openConfiguredMirrorOnce();
}

async function openOriginal() {
  if (!state.currentArticle?.url) return;
  await window.readerApi.openExternalArticle(state.currentArticle.url);
  setStatus("已在外部浏览器打开原文。");
}

async function enterReaderMode() {
  if (!state.currentArticle?.url) return;
  if (state.readerArticle) {
    renderReaderArticle(state.readerArticle);
    showReader();
    setStatus("已进入阅读模式。");
    return;
  }

  setStatus("正在提取阅读模式…");

  try {
    const article = await window.readerApi.extractReaderMode(state.currentArticle.url);
    state.readerArticle = article;
    renderReaderArticle(article);
    showReader();
    setStatus("已进入阅读模式。");
  } catch (error) {
    setStatus(`阅读模式解析失败：${error.message}`);
  }
}

function renderReaderArticle(article, resume = null) {
  window.VoiceReader?.stop?.({ silent: true });
  invalidateTranslateContext();
  if (!state.translatePinned) {
    state.quickTranslateClosed = true;
    elements.quickTranslate.classList.add("hidden");
  }
  const hostname = hostFromUrl(article.url);
  const readingMinutes = estimateReadingMinutes(article.textContent || "");
  state.currentArticleMinutes = readingMinutes;
  updateRemainingReadingTime(0, false);
  resetReaderScroll();
  elements.readerArticle.removeAttribute("aria-busy");
  elements.readerArticle.classList.add("editorial-paper");
  elements.readerArticle.innerHTML = `
    <div class="article-eyebrow">${state.queuedReading ? "稍后读" : "今日精选"} · ${escapeHtml(hostname)}</div>
    <h1 class="editorial-title">${escapeHtml(article.title)}</h1>
    <div class="reader-meta">
      ${article.byline ? `<span>${escapeHtml(article.byline)}</span>` : ""}
      ${article.publishedAt ? `<span>${new Date(article.publishedAt).toLocaleDateString("zh-CN")}</span>` : ""}
      <span>约 ${readingMinutes} 分钟</span>
    </div>
    <div class="document-prose">${article.content}</div>
    ${state.queuedReading ? '<footer class="queued-reader-end"><button class="ghost" data-shelf-return="true" type="button">返回稍后读</button></footer>' : ""}
  `;
  const prose = elements.readerArticle.querySelector(".document-prose");
  hideRepeatedHeading(prose, article.title);
  mainFind?.setBody(prose);
  decorateReaderLinks();
  window.ReadingMarks?.paintMarks?.(elements.readerArticle, state.currentMarks || []);
  applyReaderSettings();
  updateReadLaterButton();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      if (state.currentArticle?.url !== article.url) return;
      restoreReadingPosition(resume);
      window.ReaderProgressTracker?.start();
      window.ReadingLoopView?.resetArticle?.({
        paywalled: Boolean(state.paywallDetection?.paywalled),
        infiniteOrUnknownEnd: Boolean(state.queuedReading)
      });
    });
  });
}

function hideRepeatedHeading(prose, title) {
  const heading = prose?.querySelector("h1,h2");
  if (!heading || heading.querySelector("a,img")) return;
  const tidy = value => String(value || "").replace(/\s+/g, " ").trim();
  if (!tidy(title) || tidy(title) !== tidy(heading.textContent)) return;
  const before = document.createRange();
  before.setStart(prose, 0);
  before.setEndBefore(heading);
  if (!before.toString().trim()) heading.hidden = true;
}

function decorateReaderLinks() {
  elements.readerArticle.querySelectorAll("a[href]").forEach((link) => {
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noreferrer noopener");
  });
}

async function openReaderLinkExternally(event) {
  const link = event.target.closest?.("a[href]");
  if (!link || !elements.readerArticle.contains(link)) return;
  event.preventDefault();
  const href = link.href;
  if (!href) return;
  await runAction("article:openReaderLink", async () => {
    await window.readerApi.openExternalArticle(href);
    setStatus("已在外部浏览器打开链接。");
  });
}

function renderReaderFailure(errorMessage) {
  window.VoiceReader?.stop?.({ silent: true });
  state.currentArticleMinutes = 0;
  updateRemainingReadingTime(0, true);
  window.ReaderProgressTracker?.stop();
  invalidateTranslateContext();
  if (!state.translatePinned) {
    state.quickTranslateClosed = true;
    elements.quickTranslate.classList.add("hidden");
  }
  resetReaderScroll();
  elements.readerArticle.innerHTML = `
    <div class="article-eyebrow">今日精选</div>
    <h1>${escapeHtml(state.currentArticle.title || "文章")}</h1>
    <div class="reader-meta">
      <span>${escapeHtml(hostFromUrl(state.currentArticle.url))}</span>
    </div>
    <p>阅读模式无法解析这篇文章。</p>
    <p>${escapeHtml(errorMessage)}</p>
    <p>你可以点击顶部的<strong>原文</strong>，在外部浏览器中继续阅读。</p>
    ${mirrorActionHtml()}
  `;
}

function renderReaderNotice(message) {
  if (!elements.readerArticle) return;
  elements.readerArticle.querySelector(".reader-notice")?.remove();
  if (!message) return;
  const notice = document.createElement("div");
  notice.className = "reader-notice";
  notice.innerHTML = `<p>${escapeHtml(message)}</p>`;
  elements.readerArticle.prepend(notice);
}

function mirrorActionHtml() {
  return state.mirrorConfigured ? `<button id="openMirrorButton" type="button">用镜像打开</button>` : "";
}

function showReader() {
  cancelShelfOpen();
  if (window.KnowledgeUI?.isOpen?.()) window.KnowledgeUI.close();
  elements.libraryView?.classList.add("hidden");
  elements.shelfView?.classList.add("hidden");
  elements.insightsView?.classList.add("hidden");
  elements.onboardingView?.classList.add("hidden");
  elements.libraryButton?.classList.remove("active");
  elements.shelfButton?.classList.toggle("active", Boolean(state.queuedReading));
  elements.insightsButton?.classList.remove("active");
  elements.todayButton?.classList.toggle("active", !state.queuedReading);
  elements.knowledgeButton?.classList.remove("active");
  state.showingOriginal = false;
  elements.readerModeView.classList.remove("hidden");
  window.ReaderProgressTracker?.recordInteraction();
}

function isLibraryOpen() {
  return Boolean(elements.libraryView && !elements.libraryView.classList.contains("hidden"));
}

async function openLibraryView() {
  if (isLibraryOpen()) return;
  mainFind?.close({ focus: false });
  cancelShelfOpen();
  window.VoiceReader?.stop?.({ silent: true });
  setZenMode(false);
  await window.ReaderProgressTracker?.flush();
  forceCloseQuickTranslate();
  closeDrawer();
  if (window.KnowledgeUI?.isOpen?.()) window.KnowledgeUI.close();
  elements.readerModeView.classList.add("hidden");
  elements.shelfView?.classList.add("hidden");
  elements.insightsView?.classList.add("hidden");
  elements.onboardingView?.classList.add("hidden");
  elements.libraryView.classList.remove("hidden");
  elements.todayButton?.classList.remove("active");
  elements.knowledgeButton?.classList.remove("active");
  elements.shelfButton?.classList.remove("active");
  elements.insightsButton?.classList.remove("active");
  elements.libraryButton?.classList.add("active");
  await refreshSites();
}

function adjustReaderFont(delta) {
  if (!state.preferencesReady) return;
  const next = clamp(state.readerFontSize + delta, 16, 28);
  if (next === state.readerFontSize) return;
  state.readerFontSize = next;
  applyReaderSettings();
  saveReaderPreferences();
}

function adjustReaderWidth(delta) {
  if (!state.preferencesReady) return;
  const next = clamp(state.readerWidth + delta, 560, 1040);
  if (next === state.readerWidth) return;
  state.readerWidth = next;
  applyReaderSettings();
  saveReaderPreferences();
}

function applyReaderSettings() {
  document.documentElement.style.setProperty("--reader-font-size", `${state.readerFontSize}px`);
  document.documentElement.style.setProperty("--reader-width", `${state.readerWidth}px`);
  const typeSize = document.getElementById("settingsFontSize");
  const lineWidth = document.getElementById("settingsLineWidth");
  if (typeSize) typeSize.textContent = `${state.readerFontSize}`;
  if (lineWidth) lineWidth.textContent = `${state.readerWidth}`;
}

function openDrawer(panelName, opener) {
  if (!elements.drawer.open) {
    state.drawerOpener = opener || document.activeElement;
    forceCloseQuickTranslate();
    elements.drawer.showModal();
  }
  elements.aiSettingsPanel.classList.toggle("hidden", panelName !== "ai");
  elements.sourcePanel?.classList.toggle("hidden", panelName !== "sources");
  const back = document.getElementById("settingsBackButton");
  if (back) back.hidden = panelName !== "ai";

  const titleMap = {
    ai: "隐私与 AI",
    sources: "设置"
  };
  elements.drawerTitle.textContent = titleMap[panelName] || "设置";
  elements.drawer.scrollTop = 0;
  elements.drawerTitle.focus();

  if (panelName === "ai") refreshAiSettings();
  if (panelName === "sources") {
    refreshCacheUsage();
    refreshBypassSources();
  }
}

function closeDrawer() {
  if (elements.drawer?.open) elements.drawer.close();
}

function scheduleSelectionTranslation() {
  clearTimeout(state.selectionTimer);
  state.selectionTimer = setTimeout(handleSelectionTranslation, 280);
}

async function handleSelectionTranslation() {
  if (mainFind?.isOpen()) return;
  const snapshot = SelectionService.getSnapshot();
  if (!snapshot || snapshot.text.length < 2) {
    logTranslationEvent("empty_selection", {
      source: "quick",
      articleId: getCurrentArticleId()
    });
    return;
  }

  if (snapshot.key === state.lastSelectionKey && !elements.quickTranslate.classList.contains("hidden")) {
    return;
  }
  state.lastSelectionKey = snapshot.key;
  const token = beginTranslateToken(snapshot);

  if (!state.translationConsent) {
    if (!isCurrentTranslateToken(token)) return;
    showQuickTranslate(snapshot.text, "远程划词翻译尚未启用。可在“设置 → 隐私与 AI”中阅读说明并开启。");
    return;
  }

  if (!isCurrentTranslateToken(token)) return;
  showQuickTranslate(snapshot.text, snapshot.truncated ? "正在翻译前 4500 个字符…" : "正在翻译…");

  try {
    const result = await TranslationService.translate({
      text: snapshot.text,
      direction: "auto",
      cacheKey: snapshot.key,
      source: "quick",
      token
    });
    if (result.stale || !isCurrentTranslateToken(token)) return;
    if (result.error) {
      elements.quickTranslateResult.textContent = "翻译服务暂时不可用。";
      showToast(result.translatedText);
      return;
    }
    elements.quickTranslateResult.textContent = result.translatedText + (result.cached ? "\n\n（来自缓存）" : "");
  } catch (error) {
    if (!isCurrentTranslateToken(token)) return;
    elements.quickTranslateResult.textContent = "翻译服务暂时不可用。";
    showToast(error.message);
  }
}

function beginTranslateToken(snapshot) {
  const token = {
    generation: ++state.translateGeneration,
    articleId: getCurrentArticleId(),
    selectionKey: snapshot.key
  };
  state.activeTranslateToken = token;
  state.quickTranslateClosed = false;
  return token;
}

function isCurrentTranslateToken(token) {
  const active = state.activeTranslateToken;
  if (!token || !active || state.quickTranslateClosed) return false;
  return token.generation === active.generation
    && token.articleId === active.articleId
    && token.selectionKey === active.selectionKey
    && token.articleId === getCurrentArticleId();
}

function invalidateTranslateContext() {
  clearTimeout(state.selectionTimer);
  state.selectionTimer = null;
  state.translateGeneration += 1;
  state.activeTranslateToken = null;
  state.lastSelectionKey = "";
  SelectionService.reset();
}

function getTranslationCacheKey(text, direction) {
  return `${getCurrentArticleId()}:${direction}:${text}`;
}

function getCurrentArticleId() {
  return state.currentArticle?.url || state.readerArticle?.url || "no-article";
}

function showQuickTranslate(sourceText, resultText) {
  if (state.quickTranslateClosed) return;
  elements.quickTranslateSource.textContent = sourceText;
  elements.quickTranslateResult.textContent = resultText;
  elements.quickTranslate.classList.toggle("loading", /翻译|translating/i.test(resultText));
  elements.quickTranslate.classList.remove("hidden");
}

function closeQuickTranslate(options = {}) {
  const explicit = options.explicit === true;
  if (!explicit && state.translatePinned) return;
  if (explicit) {
    state.translatePinned = false;
    elements.quickTranslate.classList.remove("pinned");
    if (elements.pinTranslateButton) elements.pinTranslateButton.textContent = "固定";
  }
  const live = SelectionService.readLiveSelection();
  state.ignoredSelectionKey = live?.key || state.lastSelectionKey || "";
  state.ignoreSelectionUntilEmpty = Boolean(state.ignoredSelectionKey);
  invalidateTranslateContext();
  state.quickTranslateClosed = true;
  elements.quickTranslate.classList.add("hidden");
}

function toggleTranslatePin() {
  state.translatePinned = !state.translatePinned;
  elements.quickTranslate.classList.toggle("pinned", state.translatePinned);
  elements.pinTranslateButton.textContent = state.translatePinned ? "已固定" : "固定";
}

function forceCloseQuickTranslate() {
  closeQuickTranslate({ explicit: true });
}

async function refreshSites() {
  try {
    state.libraryTree = await window.readerApi.getSiteTree();
    const selectedFolderExists = state.libraryTree.some((folder) => folder.name === state.selectedLibraryFolder);
    if (state.selectedLibraryFolder && !selectedFolderExists) state.selectedLibraryFolder = "";
    renderLibraryView();
  } catch (error) {
    if (elements.libraryStats) elements.libraryStats.textContent = "未能加载来源列表。";
    if (elements.siteTree) {
      elements.siteTree.innerHTML = `
        <div class="insights-state-box" role="alert">
          <span>加载来源失败：${escapeHtml(error.message || "未知错误")}</span>
          <button id="retryLibraryButton" class="ghost" type="button">重试</button>
        </div>
      `;
    }
    setStatus(`加载来源失败：${error.message}`);
  }
}

function renderLibraryView() {
  if (!elements.siteTree || !elements.libraryCategories) return;
  const query = elements.searchInput.value.trim().toLowerCase();
  const allSites = state.libraryTree.flatMap((folder) =>
    folder.sites.map((site) => ({ ...site, folderName: folder.name }))
  );
  const selectedFolder = state.libraryTree.find((folder) => folder.name === state.selectedLibraryFolder);
  const scopedSites = selectedFolder
    ? selectedFolder.sites.map((site) => ({ ...site, folderName: selectedFolder.name }))
    : allSites;
  const visibleSites = query
    ? scopedSites.filter((site) =>
        `${site.folderName} ${site.title} ${site.domain || ""} ${site.url}`.toLowerCase().includes(query)
      )
    : scopedSites;

  elements.libraryStats.textContent = `${state.libraryTree.length} 个分类 · ${allSites.length} 个来源`;
  elements.librarySectionTitle.textContent = query
    ? `搜索结果 · ${visibleSites.length}`
    : `${state.selectedLibraryFolder || "全部来源"} · ${visibleSites.length}`;
  elements.libraryCategories.innerHTML = [
    renderLibraryCategory("", "全部来源", allSites.length),
    ...state.libraryTree.map((folder) => renderLibraryCategory(folder.name, folder.name, folder.sites.length))
  ].join("");
  elements.siteTree.innerHTML = visibleSites.length
    ? visibleSites.map((site) => renderLibrarySiteItem(site)).join("")
    : renderEmptySiteTree(query);
}

function renderReaderLoading() {
  resetReaderScroll();
  elements.readerArticle.setAttribute("aria-busy", "true");
  elements.readerArticle.innerHTML = `
    <div class="article-skeleton" role="status" aria-live="polite">
      <p class="article-loading-label">正在加载正文…</p>
      <div class="skeleton title" aria-hidden="true"></div>
      <div class="skeleton meta" aria-hidden="true"></div>
      <div class="skeleton line" aria-hidden="true"></div>
      <div class="skeleton line wide" aria-hidden="true"></div>
      <div class="skeleton line" aria-hidden="true"></div>
      <div class="skeleton image" aria-hidden="true"></div>
      <div class="skeleton line wide" aria-hidden="true"></div>
      <div class="skeleton line" aria-hidden="true"></div>
    </div>
  `;
}

function renderEmptyLibrary(message) {
  elements.readerArticle?.removeAttribute("aria-busy");
  window.VoiceReader?.stop?.({ silent: true });
  state.currentSite = null;
  state.currentArticle = null;
  state.readerArticle = null;
  state.currentArticleMinutes = 0;
  updateRemainingReadingTime(0, true);
  elements.articleTitle.textContent = "随阅";
  elements.siteMeta.textContent = "添加网站或导入书签文件夹";
  resetReaderScroll();
  elements.readerArticle.innerHTML = `
    <div class="empty-state">
      <h1>从一篇好文章开始。</h1>
      <p>${escapeHtml(message)}</p>
      <div class="onboarding-actions">
        <button data-local-intake="compose" type="button">带一篇文章进来</button>
        <button data-local-intake="sample" class="ghost" type="button">离线读一篇</button>
      </div>
    </div>
  `;
}

function renderEmptySiteTree(query) {
  return `
    <div class="empty-site-tree">
      <strong>${query ? "没有匹配的来源" : "还没有阅读来源"}</strong>
      <span>${query ? "换一个关键词试试。" : "可以从右上角添加网站或导入书签。"}</span>
    </div>
  `;
}

function renderLibraryCategory(folderName, label, count) {
  const isActive = folderName === state.selectedLibraryFolder;
  return `
    <button class="library-category ${isActive ? "active" : ""}" type="button" data-library-folder="${escapeHtml(folderName)}">
      <span>${escapeHtml(label)}</span>
      <em>${count}</em>
    </button>
  `;
}

function renderLibrarySiteItem(site) {
  const isActive = site.id === state.currentSite?.id;
  const activeSource = normalizeComparableUrl(state.currentArticleSource);
  const articleSources = site.articleSources || [];
  return `
    <article class="library-site-card ${isActive ? "active" : ""} ${site.paused ? "paused" : ""}" data-site-id="${escapeHtml(site.id)}">
      <button class="library-site-read" type="button" data-site-action="read" data-site-id="${escapeHtml(site.id)}">
        <span class="library-site-favicon" aria-hidden="true">${escapeHtml(faviconLabel(site.title || site.domain || site.url))}</span>
        <span class="library-site-copy">
          <span class="library-site-title-line">
            <strong>${escapeHtml(compactTitle(site.title))}</strong>
            ${isActive ? "<em>正在阅读</em>" : ""}
            ${site.paused ? "<em class=\"paused-label\">已暂停</em>" : ""}
          </span>
          <span>${escapeHtml(site.domain || hostFromUrl(site.url))}</span>
          <small>${escapeHtml(site.folderName)}</small>
        </span>
      </button>
      <div class="library-site-side">
        <span>${articleSources.length ? `${articleSources.length} 个文章入口` : "自动发现文章"}</span>
        <div class="library-site-actions">
          <button class="ghost" type="button" data-site-action="open" data-site-url="${escapeHtml(site.url)}">访问网站</button>
          <button class="ghost" type="button" data-site-action="toggle" data-site-id="${escapeHtml(site.id)}">${site.paused ? "恢复" : "暂停"}</button>
          <button class="ghost danger" type="button" data-site-action="delete" data-site-id="${escapeHtml(site.id)}">删除</button>
        </div>
      </div>
      ${articleSources.length ? `
        <details class="library-entry-details">
          <summary>查看文章入口</summary>
          <div class="library-entry-list">
          ${articleSources.map((source) => {
            const isActiveSource = activeSource && normalizeComparableUrl(source.url) === activeSource;
            return `
              <div class="library-entry-row ${isActiveSource ? "active" : ""}">
                <span>${escapeHtml(source.title || source.type || "来源")}</span>
                <button class="ghost" type="button" data-source-action="delete" data-site-id="${escapeHtml(site.id)}" data-source-url="${escapeHtml(source.url)}">移除</button>
              </div>
            `;
          }).join("")}
          </div>
        </details>
      ` : ""}
      ${isActive && state.currentArticle ? `
        <div class="library-now-reading">
          <span>当前文章</span>
          <strong>${escapeHtml(state.currentArticle.title || "当前文章")}</strong>
        </div>
      ` : ""}
    </article>
  `;
}

function normalizeComparableUrl(url = "") {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return url;
  }
}

function compactTitle(title = "") {
  return title
    .replace(/\s*\|\s*.*$/u, "")
    .replace(/\s*-\s*(Homepage|Home|Latest).*$/iu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function hostFromUrl(url = "") {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function faviconLabel(text = "") {
  return (String(text).trim()[0] || "?").toUpperCase();
}

function cssEscape(value) {
  if (window.CSS?.escape) return window.CSS.escape(value);
  return String(value).replace(/["\\]/g, "\\$&");
}

async function handleSiteAction(button) {
  const siteId = button.dataset.siteId;
  const action = button.dataset.siteAction;
  if (action === "read") {
    await loadSiteReading(siteId);
  }
  if (action === "open") {
    await window.readerApi.openExternalArticle(button.dataset.siteUrl);
  }
  if (action === "toggle") {
    const site = (await window.readerApi.listSites()).find((item) => item.id === siteId);
    if (!site) return;
    await window.readerApi.updateSite(siteId, { paused: !site.paused });
  }
  if (action === "delete") {
    if (!window.confirm("确定删除这个阅读来源吗？历史阅读和知识库文章不会被删除。")) return;
    await window.readerApi.deleteSite(siteId);
  }
  await refreshSites();
}

async function loadSiteReading(siteId) {
  state.nextReadingRetry = { type: "site", siteId };
  await requestNextReading({
    pendingStatus: "正在从这个来源查找文章…",
    action: "site",
    fetchReading: () => window.readerApi.readSite(siteId)
  });
}

async function handleSourceAction(button) {
  if (button.dataset.sourceAction === "delete") {
    if (!window.confirm("确定移除这个文章入口吗？")) return;
    await window.readerApi.deleteArticleSource(button.dataset.siteId, button.dataset.sourceUrl);
    await refreshSites();
  }
}

async function addSite(event) {
  event.preventDefault();
  await window.readerApi.addSite({
    folderPath: elements.siteFolderInput.value,
    title: elements.siteTitleInput.value,
    url: elements.siteUrlInput.value,
    feedUrl: elements.siteFeedInput.value
  });
  elements.siteFolderInput.value = "";
  elements.siteTitleInput.value = "";
  elements.siteUrlInput.value = "";
  elements.siteFeedInput.value = "";
  await refreshSites();
  setStatus("网站已添加到资料库。");
}

async function chooseWelcomeBookmarks() {
  const folders = await window.readerApi.getBookmarkFolders();
  showOnboarding({ ...state.onboarding, ...folders }, "first-run");
  setOnboardingStep(2);
}

async function importChromeSites() {
  const [onboarding, folders] = await Promise.all([
    window.readerApi.getOnboardingState(), window.readerApi.getBookmarkFolders()
  ]);
  showOnboarding({ ...onboarding, ...folders }, "settings");
}

async function refreshCacheUsage() {
  if (!window.readerApi.getCacheUsage || !elements.cacheUsage) return;
  try {
    const usage = await window.readerApi.getCacheUsage();
    elements.cacheUsage.textContent = formatBytes(usage.totalBytes);
  } catch {
    elements.cacheUsage.textContent = "不可用";
  }
}

async function refreshAiSettings() {
  if (!window.readerApi.getKnowledgeSettings || !elements.aiSettingsStatus) return;
  try {
    const settings = await window.readerApi.getKnowledgeSettings();
    const sourceLabel = settings.source === "environment"
      ? "环境变量"
      : settings.source === "secure-storage"
        ? "加密本地存储"
        : "尚未配置";
    elements.aiSettingsStatus.textContent = `${settings.model} · ${sourceLabel}`;
    elements.groqApiKeyInput.placeholder = settings.configured ? "已配置 — 输入新密钥可替换" : "gsk_...";
    elements.groqApiKeyInput.disabled = !settings.secureStorageAvailable && settings.source !== "environment";
  } catch (error) {
    elements.aiSettingsStatus.textContent = `不可用：${error.message}`;
  }
}

async function restoreReaderSettings() {
  try {
    const settings = await (window.readerApi.getReaderSettings?.() ?? window.readerApi.getKnowledgeSettings());
    const prefs = settings.readerPreferences;
    state.translationConsent = settings.translationConsent === true;
    if (elements.translationConsentInput) elements.translationConsentInput.checked = state.translationConsent;
    if (!prefs) return;
    state.readerFontSize = state.savedReaderFontSize = clamp(Number(prefs.fontSize), 16, 28);
    state.readerWidth = state.savedReaderWidth = clamp(Number(prefs.width), 560, 1040);
    if (isValidReaderTheme(prefs.theme)) setReaderTheme(prefs.theme, { persist: false });
    state.savedReaderTheme = state.readerTheme;
    if (!prefs.theme && state.legacyReaderTheme) saveReaderPreferences();
  } catch (error) {
    const status = document.getElementById("readerSettingsStatus");
    if (status) status.textContent = "无法读取本地设置，已使用默认值。原设置没有被替换。";
    reportRuntimeError("reader_preferences_load_failed", error);
  } finally {
    state.preferencesReady = true;
    applyReaderSettings();
  }
}

async function refreshIssueNumber() {
  if (!elements.issueNumber || !window.readerApi.getKnowledgeStats) return;
  try {
    const stats = await window.readerApi.getKnowledgeStats();
    elements.issueNumber.textContent = `第 ${Math.max(1, Number(stats.total || 0) - Number(stats.localImports || 0) + 1)} 期`;
  } catch {
    elements.issueNumber.textContent = "今日阅读";
  }
}

function saveReaderPreferences() {
  const revision = ++state.preferenceRevision;
  // Submit to the main process during the interaction. Renderer timers may be discarded on close.
  const write = window.readerApi.saveReaderPreferences({ fontSize: state.readerFontSize, width: state.readerWidth, theme: state.readerTheme });
  const feedback = write.then(({ readerPreferences }) => {
    const status = document.getElementById("readerSettingsStatus");
    state.savedReaderFontSize = readerPreferences.fontSize;
    state.savedReaderWidth = readerPreferences.width;
    state.savedReaderTheme = readerPreferences.theme;
    if (status && revision === state.preferenceRevision) status.textContent = "已保存";
  }).catch((error) => {
    if (revision === state.preferenceRevision) {
      state.readerFontSize = state.savedReaderFontSize;
      state.readerWidth = state.savedReaderWidth;
      setReaderTheme(state.savedReaderTheme, { persist: false });
      applyReaderSettings();
      const message = "阅读偏好未保存，请确认磁盘和资料目录可写后重试。";
      const status = document.getElementById("readerSettingsStatus");
      if (status) status.textContent = message;
      if (!elements.drawer?.open) showToast(message);
    }
    reportRuntimeError("reader_preferences_save_failed", error);
  });
  state.preferenceWrites = Promise.allSettled([state.preferenceWrites, feedback]).then(() => null);
}

function flushReaderPreferences() { return state.preferenceWrites; }

async function saveTranslationConsent() {
  const enabled = Boolean(elements.translationConsentInput?.checked);
  try {
    const settings = await window.readerApi.saveTranslationConsent(enabled);
    state.translationConsent = settings.translationConsent === true;
    if (elements.translationConsentInput) {
      elements.translationConsentInput.checked = state.translationConsent;
    }
    showToast(state.translationConsent ? "远程划词翻译已启用。" : "远程划词翻译已关闭。");
  } catch (error) {
    if (elements.translationConsentInput) {
      elements.translationConsentInput.checked = state.translationConsent;
    }
    showToast(`设置未保存：${error.message}`);
    reportRuntimeError("translation_consent_save_failed", error);
  }
}

async function saveGroqApiKey(event) {
  event.preventDefault();
  const apiKey = elements.groqApiKeyInput.value.trim();
  if (!apiKey) throw new Error("请先输入 Groq API 密钥");
  try {
    await window.readerApi.saveGroqApiKey(apiKey);
    elements.groqApiKeyInput.value = "";
    await refreshAiSettings();
    showToast("Groq API 密钥已安全保存，等待中的分析将自动开始。");
  } catch (error) {
    showToast(`设置未保存：${error.message}`);
    reportRuntimeError("groq_api_key_save_failed", error);
  }
}

async function clearGroqApiKey() {
  try {
    await window.readerApi.saveGroqApiKey("");
    elements.groqApiKeyInput.value = "";
    await refreshAiSettings();
    showToast("已清除保存的 Groq API 密钥。");
  } catch (error) {
    showToast(`设置未保存：${error.message}`);
    reportRuntimeError("groq_api_key_clear_failed", error);
  }
}

async function clearBrowserCache() {
  if (!window.readerApi.clearBrowserCache) return;
  elements.clearCacheButton.disabled = true;
  try {
    const result = await window.readerApi.clearBrowserCache();
    elements.cacheUsage.textContent = formatBytes(result.after.totalBytes);
    setStatus(`浏览器缓存已清理，释放 ${formatBytes(result.freedBytes)}。`);
  } finally {
    elements.clearCacheButton.disabled = false;
  }
}

async function refreshBypassSources() {
  try {
    const sources = await window.readerApi.listBypassSources();
    state.mirrorConfigured = sources.some((source) => source.enabled);
    elements.bypassList.innerHTML = sources
      .map((source) => renderBypassItem(source))
      .join("");
  } catch (error) {
    setStatus(`加载镜像来源失败：${error.message}`);
  }
}

function renderBypassItem(source) {
  return `
    <div class="list-item">
      <div class="list-item-title">${escapeHtml(source.priority)}. ${escapeHtml(source.name)}</div>
      <div class="list-item-meta">${escapeHtml(source.template)}<br>${source.enabled ? "已启用" : "已停用"}</div>
      <div class="button-row">
        <button class="ghost" data-bypass-action="toggle" data-source-id="${source.id}">${source.enabled ? "停用" : "启用"}</button>
        <button class="ghost" data-bypass-action="up" data-source-id="${source.id}">上移</button>
        <button class="ghost" data-bypass-action="down" data-source-id="${source.id}">下移</button>
        <button class="ghost" data-bypass-action="delete" data-source-id="${source.id}">删除</button>
      </div>
    </div>
  `;
}

async function handleBypassAction(button) {
  const sourceId = button.dataset.sourceId;
  const action = button.dataset.bypassAction;
  const sources = await window.readerApi.listBypassSources();
  const source = sources.find((item) => item.id === sourceId);
  if (!source) return;

  if (action === "toggle") {
    await window.readerApi.updateBypassSource(sourceId, { enabled: !source.enabled });
  }
  if (action === "up") {
    await window.readerApi.updateBypassSource(sourceId, { priority: Math.max(1, Number(source.priority) - 1.5) });
  }
  if (action === "down") {
    await window.readerApi.updateBypassSource(sourceId, { priority: Number(source.priority) + 1.5 });
  }
  if (action === "delete") {
    if (!window.confirm("确定删除这个镜像来源吗？")) return;
    await window.readerApi.deleteBypassSource(sourceId);
  }
  await refreshBypassSources();
}

async function addBypassSource(event) {
  event.preventDefault();
  await window.readerApi.addBypassSource({
    name: elements.bypassNameInput.value,
    template: elements.bypassTemplateInput.value
  });
  elements.bypassNameInput.value = "";
  elements.bypassTemplateInput.value = "";
  await refreshBypassSources();
}

function setBusy(isBusy) {
  state.busy = isBusy;
  elements.nextButton.disabled = isBusy;
  if (elements.saveAndNextButton) elements.saveAndNextButton.disabled = isBusy;
}

function setStatus(message) {
  elements.status.textContent = message;
  elements.status.classList.toggle("visible", Boolean(message) && message !== "就绪");
}

function showToast(message) {
  state.undoReadLater = null;
  setStatus(message);
  elements.status.classList.add("visible");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    elements.status.classList.remove("visible");
  }, 3600);
}

function showUndoToast(message, onUndo) {
  state.undoReadLater = onUndo;
  elements.status.innerHTML = `${escapeHtml(message)} <button id="undoReadLaterButton" class="ghost" type="button">撤销</button>`;
  elements.status.classList.add("visible");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    if (state.undoReadLater === onUndo) state.undoReadLater = null;
    elements.status.classList.remove("visible");
  }, 8000);
}

async function runAction(action, fn) {
  try {
    return await fn();
  } catch (error) {
    reportRuntimeError("renderer_action_failed", error, { action });
    showToast(`操作失败：${error.message}`);
    return null;
  }
}

function reportRuntimeError(event, error, metadata = {}) {
  window.readerRuntimeReporter?.report?.(event, error, metadata, getRuntimeContext);
}

function getRuntimeContext() {
  return {
    articleUrl: state.currentArticle?.url || null,
    siteId: state.currentSite?.id || null
  };
}

function setTranslationState(status, payload = {}) {
  state.translationState = {
    status,
    updatedAt: Date.now(),
    lastEvent: payload.event || status,
    error: payload.error || null
  };
  logTranslationEvent(payload.event || status, payload);
}

function logTranslationEvent(event, payload = {}) {
  const entry = {
    event,
    timestamp: Date.now(),
    state: state.translationState?.status || TRANSLATION_STATES.IDLE,
    payload
  };
  console.info("[translation]", JSON.stringify(entry));
}

function isRateLimited(value) {
  return Boolean(
    value?.rateLimited ||
      value?.status === 429 ||
      value?.error === "HTTP 429 rate limited" ||
      /HTTP 429|rate limit/i.test(value?.message || value?.translatedText || value?.error || "")
  );
}

function estimateReadingMinutes(text) {
  const normalized = String(text || "").trim();
  if (!normalized) return 1;
  const cjkCharacters = (normalized.match(/[\u3400-\u9fff]/g) || []).length;
  const latinWords = normalized.replace(/[\u3400-\u9fff]/g, " ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(cjkCharacters / 420 + latinWords / 220));
}

function formatReadingDuration(milliseconds = 0) {
  const totalSeconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
}

function resetReaderScroll() {
  mainFind?.setBody(null);
  elements.readerArticle.classList.remove("editorial-paper");
  if (!elements.readerModeView) return;
  if (window.ReaderProgressTracker?.resetScroll) {
    window.ReaderProgressTracker.resetScroll();
    return;
  }
  elements.readerModeView.scrollTop = 0;
  elements.readerModeView.scrollLeft = 0;
}

function localizeReadingError(message, fallback = "暂时没有找到可阅读的文章，请添加来源或稍后重试。") {
  const normalized = String(message || "").toLowerCase();
  if (!normalized) return fallback;
  if (normalized.includes("no reading sources")) return "还没有阅读来源，请添加网站或导入书签。";
  if (normalized.includes("no valid article") || normalized.includes("no article")) {
    return "暂时没有找到适合阅读的文章，请稍后再试。";
  }
  if (normalized.includes("timeout")) return "文章加载超时，请稍后再试。";
  return fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatBytes(bytes = 0) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

function escapeHtml(text = "") {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function isShelfOpen() {
  return Boolean(elements.shelfView && !elements.shelfView.classList.contains("hidden"));
}

function isOnboardingOpen() {
  return Boolean(elements.onboardingView && !elements.onboardingView.classList.contains("hidden"));
}

function currentShelfPayload() {
  const anchor = window.ReadingAnchor?.captureFromDom?.(elements.readerModeView, elements.readerArticle) || null;
  return {
    articleUrl: state.currentArticle?.url || "",
    articleTitle: state.readerArticle?.title || state.currentArticle?.title || "",
    siteId: state.currentSite?.id || "",
    siteTitle: state.currentSite?.title || "",
    siteDomain: state.currentSite?.domain || "",
    progressPercent: Number(anchor?.progressPercent || 0),
    anchor
  };
}

function updateReadLaterButton() {
  if (!elements.readLaterButton) return;
  const saved = Boolean(state.currentArticle?.url && state.savedLaterUrls.has(state.currentArticle.url));
  elements.readLaterButton.textContent = saved ? "已存" : "稍后读";
  elements.readLaterButton.classList.toggle("is-saved", saved);
  elements.readLaterButton.setAttribute("aria-pressed", saved ? "true" : "false");
}

async function refreshShelf() {
  if (!window.readerApi.listShelf) return;
  try {
    const shelf = await window.readerApi.listShelf();
    state.shelf = {
      later: shelf.later || [],
      recent: shelf.recent || []
    };
    state.savedLaterUrls = new Set(state.shelf.later.map((item) => item.articleUrl));
    const count = state.shelf.later.length;
    if (elements.shelfBadge) {
      elements.shelfBadge.textContent = String(count);
      elements.shelfBadge.classList.toggle("hidden", count <= 0);
    }
    updateReadLaterButton();
    if (isShelfOpen()) renderShelf();
  } catch (error) {
    if (isShelfOpen() && elements.shelfList) {
      elements.shelfList.innerHTML = `
        <div class="insights-state-box" role="alert">
          <span>未能读取稍后读列表：${escapeHtml(error.message || "未知错误")}</span>
          <button id="retryShelfButton" class="ghost" type="button">重试</button>
        </div>
      `;
    }
    setStatus(`加载稍后读失败：${error.message}`);
  }
}

async function toggleReadLater() {
  if (!state.currentArticle?.url) return;
  const payload = currentShelfPayload();
  if (state.savedLaterUrls.has(payload.articleUrl)) {
    await window.readerApi.removeShelfItem("later", payload.articleUrl);
  } else {
    const saved = await window.readerApi.saveForLater(payload);
    if (saved?.articleUrl) state.savedLaterUrls.add(saved.articleUrl);
  }
  await refreshShelf();
}

async function saveCurrentAndNext() {
  if (state.currentArticle?.url && !state.savedLaterUrls.has(state.currentArticle.url)) {
    await window.readerApi.saveForLater(currentShelfPayload());
  }
  await loadNextReading();
}

function rememberRecentArticle() {
  if (!state.currentArticle?.url || !window.readerApi.touchRecent) return;
  window.readerApi.touchRecent(currentShelfPayload())
    .then(() => refreshShelf())
    .catch((error) => reportRuntimeError("recent_article_failed", error));
}

async function openShelfView() {
  if (isShelfOpen()) return;
  mainFind?.close({ focus: false });
  cancelShelfOpen();
  nextReadingSession.begin();
  setBusy(false);
  window.VoiceReader?.stop?.({ silent: true });
  setZenMode(false);
  await window.ReaderProgressTracker?.flush();
  forceCloseQuickTranslate();
  closeDrawer();
  if (window.KnowledgeUI?.isOpen?.()) window.KnowledgeUI.close();
  elements.readerModeView.classList.add("hidden");
  elements.libraryView?.classList.add("hidden");
  elements.insightsView?.classList.add("hidden");
  elements.onboardingView?.classList.add("hidden");
  elements.shelfView.classList.remove("hidden");
  elements.todayButton?.classList.remove("active");
  elements.libraryButton?.classList.remove("active");
  elements.knowledgeButton?.classList.remove("active");
  elements.insightsButton?.classList.remove("active");
  elements.shelfButton?.classList.add("active");
  await refreshShelf();
}

function setShelfTab(tab) {
  const next = tab === "recent" ? "recent" : "later";
  if (next !== state.shelfTab) cancelShelfOpen();
  state.shelfTab = next;
  document.querySelectorAll("[data-shelf-tab]").forEach((button) => {
    const active = button.dataset.shelfTab === state.shelfTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  if (elements.shelfHeading) elements.shelfHeading.textContent = state.shelfTab === "recent" ? "最近阅读" : "稍后读";
  renderShelf();
}

function renderShelf() {
  if (!elements.shelfList) return;
  const items = state.shelfTab === "recent" ? state.shelf.recent : state.shelf.later;
  if (elements.shelfStats) {
    elements.shelfStats.textContent = state.shelfTab === "recent"
      ? `${items.length} 篇最近阅读`
      : `${items.length} 篇稍后读`;
  }
  if (!items.length) {
    elements.shelfList.innerHTML = state.shelfTab === "later"
      ? `<div class="empty-site-tree"><strong>还没有留下想读的文章。</strong><span>贴一个链接，或在阅读中存下来。</span></div>`
      : `<div class="empty-site-tree"><strong>还没有最近阅读。</strong></div>`;
    return;
  }
  elements.shelfList.innerHTML = items.map((item) => {
    const url = escapeHtml(item.articleUrl);
    const loading = item.articleUrl === state.shelfPendingUrl;
    const problem = state.shelfProblem?.url === item.articleUrl ? state.shelfProblem.reason : "";
    const source = item.offlineCopy ? "可离线" : item.archivedId ? "知识库全文" : "仅链接";
    const progress = Number(item.progressPercent) || 0;
    const detail = [item.siteTitle || item.siteDomain || "来源未知", formatShelfTime(item.updatedAt), source, progress > 0 ? `已读 ${progress}%` : ""].filter(Boolean).join(" · ");
    return `
    <article class="shelf-card">
      <button class="shelf-open" type="button" data-shelf-action="open" data-shelf-url="${url}" ${loading ? 'aria-disabled="true" aria-busy="true"' : ""}>
        <strong>${escapeHtml(item.articleTitle || item.articleUrl)}</strong>
        <span>${escapeHtml(loading ? "正在打开正文…" : detail)}</span>
        ${!loading && window.ReadingAnchor.shouldShowContinueTag(item) ? '<em class="shelf-collected">接着读</em>' : ""}
      </button>
      <button class="shelf-remove ghost" type="button" data-shelf-action="remove" data-shelf-url="${url}" ${loading ? "disabled" : ""}>移除</button>
      ${problem ? `<div class="shelf-message">
        <p>${problem === "needs-network" ? "尚没有本地正文。连上网络后可以重试，链接还在。" : "这篇暂时打不开。链接仍在清单里。"}</p>
        <button type="button" class="ghost" data-shelf-action="retry" data-shelf-url="${url}">重试</button>
        <button type="button" class="ghost" data-shelf-action="original" data-shelf-url="${url}">在浏览器打开</button>
      </div>` : ""}
    </article>
    `;
  }).join("");
}

async function handleShelfAction(button) {
  const url = button.dataset.shelfUrl;
  if (!url) return;
  if (button.dataset.shelfAction === "original") {
    await window.readerApi.openExternalArticle(url);
    return;
  }
  if (button.dataset.shelfAction === "remove") {
    const removed = await window.readerApi.removeShelfItem(state.shelfTab, url);
    if (state.shelfProblem?.url === url) state.shelfProblem = null;
    await refreshShelf();
    if (removed) setShelfFeedback("已从清单移除。知识库中的正文不变。");
    elements.shelfHeading?.focus({ preventScroll: true });
    return;
  }
  await openQueueArticle(url);
}

function setShelfFeedback(text = "") {
  if (elements.shelfFeedback) elements.shelfFeedback.textContent = text;
}

function cancelShelfOpen() {
  state.shelfOpenGeneration++;
  state.shelfPendingUrl = "";
  state.shelfProblem = null;
  setShelfFeedback();
}

function focusQueueItem(url, action = "open") {
  const target = [...elements.shelfList.querySelectorAll("button[data-shelf-url]")].find(
    (button) => button.dataset.shelfUrl === url && button.dataset.shelfAction === action
  );
  (target || elements.shelfHeading)?.focus({ preventScroll: true });
}

async function showCapturedLink(result) {
  setShelfTab("later");
  await openShelfView();
  await refreshShelf();
  setShelfFeedback(result.created ? "链接已存好。" : "这篇已经在稍后读。");
  focusQueueItem(result.articleUrl);
}

function setQueuedReading(reading = null) {
  state.queuedReading = reading;
  document.body.classList.toggle("is-queued-reading", Boolean(reading));
  const back = document.getElementById("returnFromQueued");
  if (back) back.hidden = !reading;
  const keep = document.getElementById("keepQueuedCopy");
  keep.hidden = !reading?.copyRevision;
  keep.removeAttribute("aria-disabled");
  keep.removeAttribute("aria-busy");
  keep.textContent = "收进知识库";
}

function queuePassageLocator() {
  return window.ReadingAnchor?.captureVisiblePassage?.(elements.readerModeView,
    elements.readerArticle.querySelector(".document-prose")) || null;
}

async function keepCurrentQueueCopy() {
  const reading = state.queuedReading, button = document.getElementById("keepQueuedCopy");
  if (!reading?.copyRevision || reading.keeping || reading.kept || !isReaderVisible()) return;
  reading.keeping = true; button.setAttribute("aria-busy", "true");
  try {
    // A temporary search hit isn't where the reader stopped.
    const locator = mainFind?.isOpen() ? reading.originBeforeFind || null : queuePassageLocator();
    const result = await window.readerApi.keepQueueCopy(reading.url, reading.copyRevision, locator);
    if (state.queuedReading !== reading) return;
    if (!result?.id) { showToast("这份离线正文已变化，请重新打开后再保存。"); return; }
    reading.kept = true;
    button.textContent = "已收进知识库";
    button.setAttribute("aria-disabled", "true");
    showToast(!result.created
      ? "这份正文已在知识库，重读位置未变。"
      : result.placeKept
        ? "正文和续读位置已收进知识库。"
        : "正文已收进知识库，未保存续读位置。");
    await refreshIssueNumber();
  } finally {
    reading.keeping = false;
    if (state.queuedReading === reading) button.removeAttribute("aria-busy");
  }
}

async function returnToQueue(reading = state.queuedReading) {
  await window.ReaderProgressTracker?.stop();
  await openShelfView();
  if (reading?.tab) setShelfTab(reading.tab);
  if (reading?.url) focusQueueItem(reading.url);
}

async function returnToToday() {
  if (!state.queuedReading && state.currentArticle) {
    showReader();
    return;
  }
  if (isReaderVisible() && !state.queuedReading && !state.currentArticle && state.busy) return;
  await window.ReaderProgressTracker?.stop();
  setQueuedReading();
  state.currentArticle = null;
  state.readerArticle = null;
  state.currentMarks = [];
  showReader();
  await startReadingLoop();
}

async function openQueueArticle(url) {
  if (state.shelfPendingUrl === url || !isShelfOpen()) return;
  const generation = ++state.shelfOpenGeneration;
  const reading = { url, tab: state.shelfTab };
  const current = () => generation === state.shelfOpenGeneration && isShelfOpen();
  state.shelfPendingUrl = url;
  state.shelfProblem = null;
  setShelfFeedback("正在打开这篇文章…");
  renderShelf();
  focusQueueItem(url);
  let result;
  try { result = await window.readerApi.openQueueItem(url, navigator.onLine === false); }
  catch { result = { reason: "unavailable" }; }
  if (!current()) return;
  state.shelfPendingUrl = "";
  if (result?.archivedId) {
    prepareKnowledgeView();
    let opened = false;
    try {
      opened = await window.KnowledgeUI?.openArticleInRereader(result.archivedId, "", {
        backLabel: "← 稍后读", onBack: () => returnToQueue(reading)
      });
    } catch {}
    if (!opened && window.KnowledgeUI?.isOpen?.()) {
      await returnToQueue(reading);
      setShelfFeedback("知识库中的正文暂时打不开。链接仍在清单里。");
    }
    return;
  }
  if (!result?.readerArticle) {
    state.shelfProblem = { url, reason: result?.reason || "unavailable" };
    setShelfFeedback("没有打开正文。链接仍在清单里。");
    renderShelf();
    focusQueueItem(url, "retry");
    return;
  }
  await window.ReaderProgressTracker?.stop();
  if (!current()) return;
  dismissResumePrompt();
  setQueuedReading({ ...reading, copyRevision: result.copyRevision });
  state.currentSite = result.site;
  state.currentArticle = result.article;
  state.currentArticleSource = "queued";
  state.readerArticle = result.readerArticle;
  state.currentMarks = [];
  state.paywallDetection = null;
  state.bypassUrls = [];
  hideNextReadingNotice();
  renderCurrentReading();
  renderReaderArticle(result.readerArticle, result.resume);
  showReader();
  elements.readerModeView?.focus({ preventScroll: true });
  setStatus(result.offlineCopy ? "此篇已有离线正文。" : "正文可以阅读，暂未保存离线副本。");
}

async function openSavedArticle(url) {
  await window.ReaderProgressTracker?.stop();
  dismissResumePrompt();
  setBusy(true);
  setStatus("正在打开保存的文章…");
  try {
    const result = await window.readerApi.openSavedArticle(url);
    if (!result || result.unavailable || !result.readerArticle) {
      state.failedShelfUrl = url;
      state.failedShelfKind = state.shelfTab;
      renderUnavailableArticle();
      showReader();
      setStatus("这篇暂时打不开");
      return;
    }
    state.currentSite = result.site;
    setQueuedReading();
    state.currentArticle = result.article;
    state.currentArticleSource = result.article?.source || "";
    state.readerArticle = result.readerArticle;
    state.bypassUrls = [];
    renderCurrentReading();
    renderReaderArticle(result.readerArticle, result.resume);
    showReader();
    await refreshShelf();
    await inspectPaywall();
  } finally {
    setBusy(false);
  }
}

function renderUnavailableArticle() {
  resetReaderScroll();
  elements.articleTitle.textContent = "随阅";
  elements.siteMeta.textContent = "这篇暂时打不开";
  elements.readerArticle.innerHTML = `
    <div class="empty-state">
      <h1>这篇暂时打不开</h1>
      <p>保存的原文暂时无法解析。</p>
      <div class="onboarding-actions">
        <button id="backToShelfButton" class="ghost" type="button">返回列表</button>
        <button id="removeFailedShelfButton" type="button">移出</button>
        ${mirrorActionHtml()}
      </div>
    </div>
  `;
}

async function removeFailedShelfArticle() {
  if (!state.failedShelfUrl) return;
  await window.readerApi.removeShelfItem(state.failedShelfKind || "later", state.failedShelfUrl);
  state.failedShelfUrl = "";
  await refreshShelf();
  await openShelfView();
}

function formatShelfTime(value, now = Date.now()) {
  return window.ReadingAnchor.formatShelfTime(value, now);
}

function restoreReadingPosition(resume, { indicate = true } = {}) {
  const anchor = resume?.anchor;
  if (!anchor || !window.ReadingAnchor?.resolveRestoreTarget) return;
  const paragraphs = [...elements.readerArticle.querySelectorAll("p")].map((element) => ({
    top: element.getBoundingClientRect().top - elements.readerModeView.getBoundingClientRect().top + elements.readerModeView.scrollTop,
    height: element.getBoundingClientRect().height,
    textLength: (element.textContent || "").length
  }));
  const resolve = window.ReadingAnchor.resolveRestoreTargetFromResume || window.ReadingAnchor.resolveRestoreTarget;
  const layout = {
    paragraphs,
    scrollHeight: elements.readerModeView.scrollHeight,
    clientHeight: elements.readerModeView.clientHeight
  };
  const target = window.ReadingAnchor.resolveRestoreTargetFromResume
    ? resolve(layout, resume)
    : resolve(layout, anchor);
  if (typeof elements.readerModeView.scrollTo === "function") {
    elements.readerModeView.scrollTo({ top: target.scrollTop, behavior: "instant" });
  } else {
    elements.readerModeView.scrollTop = target.scrollTop;
  }
  if (indicate && target.mode === "paragraph" && Number.isInteger(target.paragraphIndex)) {
    const paragraph = elements.readerArticle.querySelectorAll("p")[target.paragraphIndex];
    paragraph?.classList.add("reading-anchor-highlight");
    window.setTimeout(() => paragraph?.classList.remove("reading-anchor-highlight"), 1600);
  }
}

function showResumePrompt(offer) {
  state.resumeOffer = offer;
  if (!elements.resumePrompt || !elements.resumePromptText) {
    loadNextReading();
    return;
  }
  elements.resumePromptText.textContent = `上次读到《${offer.articleTitle}》的 ${offer.progressPercent}%`;
  elements.resumePrompt.classList.remove("hidden");
  mainFind?.setBody(null);
  elements.readerArticle.innerHTML = "";
  showReader();
  armResumeTimer();
}

function armResumeTimer() {
  clearTimeout(state.resumeTimer);
  state.resumeTimer = setTimeout(() => {
    dismissResumeAndReadNew();
  }, 8000);
}

function dismissResumePrompt() {
  clearTimeout(state.resumeTimer);
  state.resumeTimer = null;
  elements.resumePrompt?.classList.add("hidden");
}

async function continueResume() {
  const offer = state.resumeOffer;
  state.resumeOffer = null;
  dismissResumePrompt();
  if (!offer?.articleUrl) {
    await loadNextReading();
    return;
  }
  await openSavedArticle(offer.articleUrl);
}

async function dismissResumeAndReadNew() {
  state.resumeOffer = null;
  dismissResumePrompt();
  await loadNextReading();
}

function showOnboarding(onboarding, mode) {
  mainFind?.close({ focus: false });
  window.VoiceReader?.stop?.({ silent: true });
  setZenMode(false);
  state.onboarding = onboarding;
  state.onboardingMode = mode;
  const saved = Array.isArray(onboarding?.selectedBookmarkFolders) ? onboarding.selectedBookmarkFolders : [];
  const defaults = window.OnboardingSelection?.defaultSelectedFolderPaths?.(onboarding?.folders || []) || [];
  state.selectedFolderPaths = new Set(saved.length ? saved : defaults);
  state.selectedPackIds = new Set();
  elements.readerModeView.classList.add("hidden");
  elements.libraryView?.classList.add("hidden");
  elements.shelfView?.classList.add("hidden");
  elements.insightsView?.classList.add("hidden");
  elements.onboardingView.classList.remove("hidden");
  elements.todayButton?.classList.add("active");
  elements.libraryButton?.classList.remove("active");
  elements.shelfButton?.classList.remove("active");
  elements.insightsButton?.classList.remove("active");
  elements.knowledgeButton?.classList.remove("active");
  renderOnboardingFolders();
  renderOnboardingPacks();
  if (elements.bookmarkFolderHint) {
    const showHint = onboarding?.chromeAvailable === false;
    elements.bookmarkFolderHint.textContent = showHint
      ? "没找到 Chrome 书签，可以直接用下一步的推荐来源。"
      : "";
    elements.bookmarkFolderHint.classList.toggle("hidden", !showHint);
  }
  const settingsMode = mode === "settings";
  elements.onboardingFoldersEyebrow?.classList.toggle("hidden", settingsMode);
  if (elements.onboardingFoldersTitle) {
    elements.onboardingFoldersTitle.textContent = settingsMode ? "导入书签" : "选择书签文件夹";
  }
  elements.onboardingFoldersCancelButton?.classList.toggle("hidden", !settingsMode);
  elements.onboardingStepFolders?.querySelector("[data-onboarding-back]")?.classList.toggle("hidden", settingsMode);
  if (elements.onboardingFoldersNextButton) {
    elements.onboardingFoldersNextButton.textContent = settingsMode ? "导入所选文件夹" : "下一步";
  }
  setOnboardingStep(mode === "settings" ? 2 : 1);
  updateFinishButton();
}

function setOnboardingStep(step) {
  state.onboardingStep = step;
  elements.onboardingStepWelcome?.classList.toggle("hidden", step !== 1);
  elements.onboardingStepFolders?.classList.toggle("hidden", step !== 2);
  elements.onboardingStepPacks?.classList.toggle("hidden", step !== 3 || state.onboardingMode === "settings");

}

function renderOnboardingFolders() {
  if (!elements.bookmarkFolderTree) return;
  const folders = state.onboarding?.folders || [];
  elements.bookmarkFolderTree.innerHTML = folders.length
    ? renderFolderNodes(folders)
    : "";
  updateFolderSummary();
}

function renderFolderNodes(folders) {
  return (folders || []).map((folder) => `
    <div class="bookmark-folder-node">
      <label class="bookmark-folder-row">
        <input type="checkbox" data-folder-path="${escapeHtml(folder.path)}" ${state.selectedFolderPaths.has(folder.path) ? "checked" : ""}>
        <span>${escapeHtml(folder.name)}</span>
        <em>${Number(folder.urlCount) || 0}</em>
      </label>
      ${folder.children?.length ? `<div class="bookmark-folder-children">${renderFolderNodes(folder.children)}</div>` : ""}
    </div>
  `).join("");
}

function updateFolderSummary() {
  if (!elements.bookmarkFolderSummary || !window.OnboardingSelection?.summarizeFolderSelection) return;
  const summary = window.OnboardingSelection.summarizeFolderSelection(
    state.onboarding?.folders || [],
    [...state.selectedFolderPaths]
  );
  elements.bookmarkFolderSummary.textContent = window.OnboardingSelection.formatFolderSummary(summary);
}

function renderOnboardingPacks() {
  if (!elements.sourcePackList) return;
  const packs = state.onboarding?.packs || [];
  elements.sourcePackList.innerHTML = packs.map((pack) => {
    const sites = pack.sites || [];
    return `
      <label class="source-pack-card" title="${escapeHtml(sites.map((site) => site.title).join("、"))}">
        <input type="checkbox" data-pack-id="${escapeHtml(pack.id)}" ${state.selectedPackIds.has(pack.id) ? "checked" : ""}>
        <span>
          <strong>${escapeHtml(pack.title)}</strong>
          <span>${escapeHtml(pack.description || "")}</span>
          <span>共 ${sites.length} 个来源</span>
        </span>
      </label>
    `;
  }).join("");
}

function updateFinishButton() {
  if (!elements.onboardingFinishButton) return;
  const selected = state.selectedFolderPaths.size > 0 || state.selectedPackIds.size > 0;
  elements.onboardingFinishButton.textContent = selected ? "完成，读第一篇" : "以后再说";
}

async function advanceFromFolderStep() {
  if (state.onboardingMode === "settings") {
    await importSelectedFolders();
    return;
  }
  setOnboardingStep(3);
  updateFinishButton();
}

async function importSelectedFolders() {
  setStatus("正在导入来源…");
  const result = await window.readerApi.applyOnboarding({
    folderPaths: [...state.selectedFolderPaths],
    packIds: []
  });
  hideOnboarding();
  await refreshSites();
  setStatus(`已添加 ${result.added} 个来源，跳过 ${result.duplicates} 个重复链接。`);
}

async function finishOnboarding() {
  const selected = state.selectedFolderPaths.size > 0 || state.selectedPackIds.size > 0;
  if (!selected) {
    await window.readerApi.completeOnboarding();
    hideOnboarding();
    renderEmptyLibrary("还没有阅读来源，请添加网站或导入书签。");
    return;
  }
  setStatus("正在导入来源…");
  const result = await window.readerApi.applyOnboarding({
    folderPaths: [...state.selectedFolderPaths],
    packIds: [...state.selectedPackIds]
  });
  hideOnboarding();
  await refreshSites();
  await startReadingLoop();
  if (state.readerArticle) showToast(`已添加 ${result.added} 个来源`);
}

async function skipOnboarding() {
  await window.readerApi.completeOnboarding();
  hideOnboarding();
  renderEmptyLibrary("还没有阅读来源，请添加网站或导入书签。");
}

function hideOnboarding() {
  elements.onboardingView?.classList.add("hidden");
  elements.readerModeView.classList.remove("hidden");
}

function configureReadingLoopView() {
  window.ReadingLoopView?.configure({
    elements: {
      scrollElement: elements.readerModeView,
      article: elements.readerArticle,
      invite: document.querySelector("#readingInvite"),
      inviteTitle: document.querySelector("#readingInviteTitle"),
      inviteReason: document.querySelector("#readingInviteReason"),
      inviteKicker: document.querySelector("#readingInviteKicker"),
      inviteAccept: document.querySelector("#readingInviteAccept"),
      closeout: document.querySelector("#readingCloseout"),
      closeoutNext: document.querySelector("#readingCloseoutNext"),
      sessionEnd: document.querySelector("#readingSessionEnd"),
      bookmark: document.querySelector("#readingBookmark"),
      bookmarkQuote: document.querySelector("#readingBookmarkQuote"),
      bookmarkNote: document.querySelector("#readingBookmarkNote"),
      bookmarkOpen: document.querySelector("#readingBookmarkOpen"),
      nextButton: elements.nextButton,
      saveAndNextButton: elements.saveAndNextButton,
      nextActions: document.querySelector(".reader-next-actions")
    },
    canRevealEnd: () => isReaderVisible() && !window.ReaderProgressTracker?.isLookingUp(),
    canInspectEnd: explicit => isReaderVisible() && window.ReaderProgressTracker?.canCountScroll(explicit) !== false,
    onAcceptInvite: () => runAction("reading:acceptInvite", acceptReadingInvite),
    onCross: () => runAction("reading:cross", crossReadingLoop),
    onResolveBookmark: (payload) => runAction("reading:resolveBookmark", () => resolveReadingBookmark(payload)),
    onCloseoutRevealed: () => setStatus("正文到这里了")
  });
}

async function startReadingLoop() {
  dismissResumePrompt();
  state.loopResult = null;
  state.nextReadingRetry = { type: "open" };
  await requestNextReading({
    pendingStatus: "正在准备今天的阅读…",
    action: "open",
    fetchReading: async () => {
      if (!window.readerApi.openReadingLoop) return window.readerApi.getNextReading();
      return window.readerApi.openReadingLoop();
    }
  });
}

async function applyLoopResult(result) {
  state.loopResult = result;
  hideNextReadingNotice();
  window.ReadingLoopView?.hideAllOverlays?.();
  if (result?.mode === "resume") {
    await presentPickedReading(result, { resume: result.resume || null });
    window.ReadingLoopView?.setSkipLabel?.(true);
    setStatus("继续上次未读完的一篇");
    return;
  }
  if (result?.mode === "bookmark") {
    if (result.article && result.readerArticle) {
      state.currentMarks = result.marks || [];
      await presentPickedReading(result, { resume: result.resume || null });
    } else {
      paintCurrentMarks(result.marks);
    }
    window.ReadingLoopView?.showBookmark?.(result.bookmark);
    window.ReadingLoopView?.setSkipLabel?.(false);
    showReader();
    setStatus("掉出一张书签");
    return;
  }
  if (result?.mode === "invite") {
    window.VoiceReader?.stop?.({ silent: true });
    window.ReadingLoopView?.hideBookmark?.();
    state.pendingLoopResult = result;
    window.ReadingLoopView?.showInvite?.({
      title: result.readerArticle?.title || result.article?.title,
      reason: result.inviteReason,
      kind: result.inviteKind
    });
    showReader();
    setStatus(result.inviteKind === "nextAfterCross" ? "读完了，下一篇已经备好" : "先看看为什么是这篇");
    return;
  }
  if (result?.mode === "replace") {
    await presentPickedReading(result);
    window.ReadingLoopView?.setSkipLabel?.(true);
    setStatus("已换一篇");
    return;
  }
  if (result?.mode === "end") {
    window.VoiceReader?.stop?.({ silent: true });
    state.currentArticle = null;
    state.readerArticle = null;
    state.currentArticleMinutes = 0;
    updateRemainingReadingTime(0, true);
    window.ReadingLoopView?.showSessionEnd?.();
    showReader();
    setStatus("这次先到这里");
    return;
  }
  if (result?.mode === "empty" || result?.mode === "emptyAfterCross") {
    const view = window.NextReadingSession.decideLoopPickupView(result, {
      hasCurrentArticle: Boolean(state.currentArticle),
      action: result.mode === "emptyAfterCross" ? "cross" : "open"
    });
    await applyNextReadingView(view);
  }
}

async function acceptReadingInvite() {
  setBusy(true);
  try {
    const accepted = await window.readerApi.acceptReadingInvite();
    const payload = {
      ...(state.pendingLoopResult || {}),
      ...accepted,
      resume: null
    };
    state.pendingLoopResult = null;
    window.ReadingLoopView?.hideInvite?.();
    await presentPickedReading(payload);
    window.ReadingLoopView?.setSkipLabel?.(true);
  } finally {
    setBusy(false);
  }
}

async function requestLoopSkip() {
  dismissResumePrompt();
  state.nextReadingRetry = { type: "skip" };
  await requestNextReading({
    pendingStatus: "正在换一篇…",
    action: "skip",
    fetchReading: async () => {
      if (!window.readerApi.skipReadingLoop) return window.readerApi.getNextReading();
      return window.readerApi.skipReadingLoop();
    }
  });
}

async function saveCurrentAndSkip() {
  if (state.currentArticle?.url && !state.savedLaterUrls.has(state.currentArticle.url)) {
    await window.readerApi.saveForLater(currentShelfPayload());
    await refreshShelf();
  }
  await requestLoopSkip();
}

async function crossReadingLoop() {
  if (state.queuedReading) return returnToQueue();
  if (state.loopCrossing) return;
  state.loopCrossing = true;
  state.nextReadingRetry = { type: "open" };
  try {
    await window.ReaderProgressTracker?.flush?.();
    const progress = window.ReaderProgressTracker?.getProgressSnapshot?.() || null;
    await requestNextReading({
      pendingStatus: "正在准备下一篇…",
      action: "cross",
      fetchReading: () => window.readerApi.crossReadingLoop(progress || {})
    });
    refreshInsights().catch(() => {});
  } finally {
    state.loopCrossing = false;
  }
}

async function presentPickedReading(result, { resume = null } = {}) {
  setQueuedReading();
  if (!result?.site || !result?.article || !result?.readerArticle) {
    const view = window.NextReadingSession.decideLoopPickupView({
      ...(result || {}),
      mode: result?.mode === "resume" || result?.mode === "replace" || result?.mode === "reading"
        ? "skipFailed"
        : (result?.mode || "empty")
    }, {
      hasCurrentArticle: Boolean(state.currentArticle)
    });
    await applyNextReadingView(view);
    return;
  }
  await window.ReaderProgressTracker?.stop();
  state.currentSite = result.site;
  state.currentArticle = result.article;
  state.currentArticleSource = result.article.source || "";
  state.readerArticle = result.readerArticle;
  state.currentMarks = result.marks || state.currentMarks || [];
  state.bypassUrls = [];
  renderCurrentReading();
  if (result.readerArticle) {
    renderReaderArticle(result.readerArticle, resume);
    showReader();
    rememberRecentArticle();
  } else {
    renderReaderFailure(localizeReadingError(result.readerError, "阅读模式暂时无法解析这篇文章。"));
    showReader();
    setStatus("已找到文章，但阅读模式解析失败；你仍可查看原文。");
  }
  await inspectPaywall();
  window.ReadingLoopView?.setReliableEnd?.({
    paywalled: Boolean(state.paywallDetection?.paywalled),
    infiniteOrUnknownEnd: false
  });
}

function paintCurrentMarks(marks) {
  if (Array.isArray(marks)) state.currentMarks = marks;
  if (!elements.readerArticle) return;
  window.ReadingMarks?.paintMarks?.(elements.readerArticle, state.currentMarks || []);
}

async function saveReadingMark() {
  if (!window.readerApi.saveReadingMark || !state.currentArticle?.url) return;
  const snapshot = SelectionService.getSnapshot?.() || SelectionService.readLiveSelection?.();
  const quote = String(snapshot?.text || elements.quickTranslateSource?.textContent || "").trim();
  if (!quote) {
    showToast("先选一句再留下");
    return;
  }
  const note = document.querySelector("#readingMarkNote")?.value || "";
  const captured = captureMarkAnchor(quote);
  const result = await window.readerApi.saveReadingMark({
    articleUrl: state.currentArticle.url,
    quote,
    note,
    paragraphIndex: captured.paragraphIndex,
    charOffset: captured.charOffset
  });
  paintCurrentMarks(result?.marks || []);
  const noteInput = document.querySelector("#readingMarkNote");
  if (noteInput) noteInput.value = "";
  showToast(note.trim() ? "已留在原文里" : "已划在原文里");
  refreshInsights().catch(() => {});
}

function captureMarkAnchor(quote) {
  const paragraphs = [...(elements.readerArticle?.querySelectorAll("p") || [])];
  const selection = window.getSelection?.();
  const node = selection?.anchorNode;
  if (node && elements.readerArticle?.contains(node)) {
    const paragraph = (node.nodeType === 1 ? node : node.parentElement)?.closest("p");
    const paragraphIndex = paragraph ? paragraphs.indexOf(paragraph) : -1;
    if (paragraphIndex >= 0) {
      const text = paragraph.textContent || "";
      return { paragraphIndex, charOffset: Math.max(0, text.indexOf(quote)) };
    }
  }
  const matchIndex = paragraphs.findIndex((item) => (item.textContent || "").includes(quote));
  if (matchIndex >= 0) {
    return {
      paragraphIndex: matchIndex,
      charOffset: Math.max(0, (paragraphs[matchIndex].textContent || "").indexOf(quote))
    };
  }
  return { paragraphIndex: null, charOffset: null };
}

async function resolveReadingBookmark(payload = {}) {
  if (!window.readerApi.resolveReadingBookmark) return;
  if (payload.action === "view" && state.loopResult?.bookmark) {
    window.ReadingMarks?.scrollToMark?.(
      elements.readerArticle,
      elements.readerModeView,
      state.loopResult.bookmark
    );
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  const result = await window.readerApi.resolveReadingBookmark({ action: payload.action || "dismiss" });
  window.ReadingLoopView?.hideBookmark?.();
  await applyLoopResult(result);
}

/* Themes, zen mode, quote cards, and reading insights */

function isValidReaderTheme(themeId) {
  return themeId === "paper" || themeId === "sepia" || themeId === "dusk" || themeId === "ink";
}

function initReaderTheme() {
  let stored = "paper";
  try {
    const value = window.localStorage?.getItem("suiyue.theme");
    if (value && isValidReaderTheme(value)) stored = state.legacyReaderTheme = value;
  } catch {
    // Ignore storage errors.
  }
  setReaderTheme(stored, { persist: false });
}

function setReaderTheme(themeId, { persist = true } = {}) {
  if (persist && !state.preferencesReady) return;
  const safe = isValidReaderTheme(themeId) ? themeId : "paper";
  state.readerTheme = safe;
  if (safe === "paper") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.dataset.theme = safe;
  }
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    const active = btn.dataset.themeChoice === safe;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
  if (persist) saveReaderPreferences();
}

function toggleZenMode() {
  setZenMode(!state.zenMode);
}

function setZenMode(enabled) {
  const active = Boolean(enabled);
  state.zenMode = active;
  document.body.classList.toggle("is-zen-mode", active);
  const sidebar = document.querySelector(".source-sidebar");
  const topbar = document.querySelector(".topbar");
  if (sidebar) sidebar.inert = active;
  if (topbar) topbar.inert = active;
  if (elements.zenModeButton) {
    elements.zenModeButton.classList.toggle("is-active", active);
    elements.zenModeButton.setAttribute("aria-pressed", active ? "true" : "false");
  }
  elements.zenExitButton?.classList.toggle("hidden", !active);
}

function updateRemainingReadingTime(completionPercent = 0, completed = false) {
  const el = elements.readingTimeRemaining;
  if (!el) return;
  if (completed || !state.currentArticleMinutes || !state.readerArticle) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  const pct = clamp(Number(completionPercent) || 0, 0, 100);
  if (pct >= 95) {
    el.textContent = "· 即将读完";
  } else {
    const remaining = Math.max(1, Math.ceil(state.currentArticleMinutes * (1 - pct / 100)));
    el.textContent = `· 约 ${remaining} 分钟`;
  }
  el.classList.remove("hidden");
}

function pickDefaultArticleQuote() {
  const live = SelectionService.readLiveSelection?.();
  if (live?.text) return { quote: live.text, note: "" };
  const marks = Array.isArray(state.currentMarks) ? state.currentMarks : [];
  if (marks.length) {
    const latest = marks[marks.length - 1];
    if (latest?.quote) return { quote: latest.quote, note: latest.note || "" };
  }
  if (state.readerArticle?.excerpt) {
    const excerpt = String(state.readerArticle.excerpt).replace(/\s+/g, " ").trim();
    if (excerpt.length >= 16) return { quote: excerpt.slice(0, 220), note: "" };
  }
  const paragraphs = [...(elements.readerArticle?.querySelectorAll("p") || [])];
  for (const p of paragraphs) {
    const text = String(p.textContent || "").replace(/\s+/g, " ").trim();
    if (text.length >= 24) return { quote: text.slice(0, 220), note: "" };
  }
  return {
    quote: state.readerArticle?.title || state.currentArticle?.title || "慢下来，读一篇。",
    note: ""
  };
}

function openQuoteCardFromReader() {
  const picked = pickDefaultArticleQuote();
  window.QuoteCardStudio?.openQuoteCard?.({
    quote: picked.quote,
    note: picked.note,
    title: state.readerArticle?.title || state.currentArticle?.title || "",
    site: state.currentSite?.title || state.currentSite?.domain || hostFromUrl(state.currentArticle?.url || ""),
    url: state.currentArticle?.url || "",
    date: Date.now()
  });
}

function openQuoteCardFromQuickTranslate() {
  const snapshot = SelectionService.getSnapshot?.() || SelectionService.readLiveSelection?.();
  const quote = String(snapshot?.text || elements.quickTranslateSource?.textContent || "").trim();
  const note = String(document.querySelector("#readingMarkNote")?.value || "").trim();
  window.QuoteCardStudio?.openQuoteCard?.({
    quote: quote || pickDefaultArticleQuote().quote,
    note,
    title: state.readerArticle?.title || state.currentArticle?.title || "",
    site: state.currentSite?.title || state.currentSite?.domain || hostFromUrl(state.currentArticle?.url || ""),
    url: state.currentArticle?.url || "",
    date: Date.now()
  });
}

function openQuoteCardFromBookmark() {
  const bookmark = state.loopResult?.bookmark;
  const quote = String(bookmark?.quote || document.querySelector("#readingBookmarkQuote")?.textContent || "").trim();
  const note = String(bookmark?.note || document.querySelector("#readingBookmarkNote")?.textContent || "").trim();
  window.QuoteCardStudio?.openQuoteCard?.({
    quote: quote || pickDefaultArticleQuote().quote,
    note,
    title: state.readerArticle?.title || state.currentArticle?.title || "",
    site: state.currentSite?.title || state.currentSite?.domain || hostFromUrl(bookmark?.articleUrl || state.currentArticle?.url || ""),
    url: bookmark?.articleUrl || state.currentArticle?.url || "",
    date: bookmark?.createdAt || Date.now()
  });
}

async function openReadingDnaCard() {
  const insights = state.insights || (await refreshInsights());
  if (!insights) {
    showToast("暂时无法生成阅读基因卡。");
    return;
  }
  window.QuoteCardStudio?.openDnaCard?.(insights);
}

function isInsightsOpen() {
  return Boolean(elements.insightsView && !elements.insightsView.classList.contains("hidden"));
}

async function refreshInsights() {
  if (!window.readerApi?.getReadingInsights) return null;
  if (isInsightsOpen() && !state.insights && elements.recallCardSlot && elements.readingDnaContent) {
    elements.recallCardSlot.innerHTML = `<div class="insights-state-box" role="status">正在读取重温记录…</div>`;
    elements.readingDnaContent.innerHTML = `<div class="insights-state-box" role="status">正在汇总本地阅读统计…</div>`;
  }
  try {
    const insights = await window.readerApi.getReadingInsights();
    if (!insights) throw new Error("未获取到阅读统计数据");
    state.insights = insights;
    updateSidebarInsights(insights);
    if (isInsightsOpen()) renderInsightsView();
    return insights;
  } catch (error) {
    if (isInsightsOpen() && elements.recallCardSlot && elements.readingDnaContent) {
      elements.recallCardSlot.innerHTML = `
        <div class="insights-state-box" role="alert">
          <span>未能加载今日重温：${escapeHtml(error.message || "未知错误")}</span>
          <button id="retryInsightsButton" class="ghost" type="button">重试</button>
        </div>
      `;
      elements.readingDnaContent.innerHTML = `<div class="insights-state-box">暂时无法读取本地统计。</div>`;
    }
    return null;
  }
}

function updateSidebarInsights(insights) {
  if (!insights) return;
  const due = Number(insights.recallSummary?.dueCount || 0);
  if (elements.insightsBadge) {
    elements.insightsBadge.textContent = String(due);
    elements.insightsBadge.classList.toggle("hidden", due <= 0);
  }
  const streak = Number(insights.streak?.currentStreak || 0);
  const readToday = Boolean(insights.streak?.readToday);
  if (elements.sidebarStreakText) {
    elements.sidebarStreakText.textContent = streak > 0
      ? `连续 ${streak} 天`
      : "开启今日阅读";
  }
  if (elements.sidebarStreakPill) {
    elements.sidebarStreakPill.classList.toggle("is-active-today", readToday);
  }
}

async function openInsightsView() {
  mainFind?.close({ focus: false });
  cancelShelfOpen();
  if (isInsightsOpen()) {
    await refreshInsights();
    return;
  }
  window.VoiceReader?.stop?.({ silent: true });
  setZenMode(false);
  await window.ReaderProgressTracker?.flush();
  forceCloseQuickTranslate();
  closeDrawer();
  if (window.KnowledgeUI?.isOpen?.()) window.KnowledgeUI.close();
  elements.readerModeView.classList.add("hidden");
  elements.libraryView?.classList.add("hidden");
  elements.shelfView?.classList.add("hidden");
  elements.onboardingView?.classList.add("hidden");
  elements.insightsView?.classList.remove("hidden");
  elements.todayButton?.classList.remove("active");
  elements.libraryButton?.classList.remove("active");
  elements.knowledgeButton?.classList.remove("active");
  elements.shelfButton?.classList.remove("active");
  elements.insightsButton?.classList.add("active");
  state.recallIndex = 0;
  await refreshInsights();
}

function renderInsightsView() {
  const insights = state.insights;
  if (!insights || !elements.recallCardSlot || !elements.readingDnaContent) return;

  const streak = insights.streak || { currentStreak: 0, longestStreak: 0, readToday: false, activeDaysTotal: 0 };
  const milestones = insights.milestones || { totalFinished: 0, totalMarks: 0, totalWords: 0, bookEquivalent: { label: "" } };
  const persona = insights.persona || { title: "新芽探索者", badge: "成长", description: "", traits: [] };
  const cards = Array.isArray(insights.recallCards) ? insights.recallCards : [];
  const summary = insights.recallSummary || { dueCount: 0, totalPoolCount: 0, reviewedTodayCount: 0 };

  if (elements.insightsSubtitle) {
    elements.insightsSubtitle.textContent = streak.currentStreak > 0
      ? `已连续阅读 ${streak.currentStreak} 天 · 累计沉淀 ${milestones.totalFinished} 篇文章与 ${milestones.totalMarks} 条金句`
      : "让读过的句子与想法，在恰当的时候再次回到眼前。";
  }

  if (elements.recallSectionMeta) {
    elements.recallSectionMeta.textContent = cards.length
      ? `待重温 ${summary.dueCount} 条 · 今日已复习 ${summary.reviewedTodayCount} 条`
      : summary.reviewedTodayCount > 0
        ? `今日已完成 ${summary.reviewedTodayCount} 条重温`
        : "间隔重复 · 100% 本地";
  }

  if (!cards.length) {
    const completedToday = summary.reviewedTodayCount > 0 || summary.totalPoolCount > 0;
    elements.recallCardSlot.innerHTML = `
      <div class="recall-empty">
        <strong>${completedToday ? "今日重温已完成，明天再见" : "还没有待重温的句子"}</strong>
        <span>${completedToday
          ? "你已经温习了今天到期的所有记忆卡片，间隔重复引擎会在下次遗忘临界点前提醒你。"
          : "在阅读时划选金句点击“留在原文里”，或完整读完一篇文章，这里就会自动为你安排每日重温。"}</span>
      </div>
    `;
  } else {
    const safeIdx = Math.max(0, Math.min(cards.length - 1, state.recallIndex));
    state.recallIndex = safeIdx;
    const card = cards[safeIdx];
    const kindLabel = card.kind === "mark" ? "划线金句" : "知识库精要";
    const intervalLabel = card.reviewCount > 0 ? `第 ${card.reviewCount + 1} 次重温 · 当前间隔 ${card.intervalDays} 天` : "首次重温";
    const relativeTime = formatRelativeRecallDate(card.createdAt);
    elements.recallCardSlot.innerHTML = `
      <article class="recall-card" data-recall-card-id="${escapeHtml(card.cardId)}">
        <div class="recall-card-top">
          <div class="recall-badges">
            <span class="recall-pill">${kindLabel}</span>
            <span class="recall-pill subtle">${escapeHtml(intervalLabel)}</span>
          </div>
          <span class="recall-counter">${safeIdx + 1} / ${cards.length}</span>
        </div>
        <blockquote class="recall-quote">${escapeHtml(card.quote)}</blockquote>
        ${card.note ? `<p class="recall-note">${escapeHtml(card.note)}</p>` : ""}
        <div class="recall-meta">
          <strong>${escapeHtml(card.articleTitle || "已收藏文章")}</strong>
          ${card.siteTitle ? `<span>· ${escapeHtml(card.siteTitle)}</span>` : ""}
          ${relativeTime ? `<span>· ${escapeHtml(relativeTime)}</span>` : ""}
        </div>
        <div class="recall-actions">
          <button type="button" data-recall-action="remembered" data-card-id="${escapeHtml(card.cardId)}">记住了</button>
          <button class="ghost" type="button" data-recall-action="again" data-card-id="${escapeHtml(card.cardId)}">再提醒</button>
          <span class="recall-actions-spacer" aria-hidden="true"></span>
          <button class="ghost" type="button" data-recall-action="card" data-card-index="${safeIdx}">制金句卡</button>
          ${card.offlineReadable && card.articleId
            ? `<button class="ghost" type="button" data-recall-action="reread" data-card-index="${safeIdx}">离线重读</button>`
            : card.articleUrl
              ? `<button class="ghost" type="button" data-recall-action="source" data-card-index="${safeIdx}">前往原网站 ↗</button>`
              : ""}
        </div>
      </article>
    `;
  }

  const heatmap = Array.isArray(insights.heatmap30d) ? insights.heatmap30d : [];
  const topSites = Array.isArray(insights.topSites) ? insights.topSites : [];
  const maxSiteCount = Math.max(1, ...topSites.map((item) => Number(item.count || 0)));

  elements.readingDnaContent.innerHTML = `
    <article class="dna-persona-card">
      <div>
        <span class="dna-persona-kicker">阅读人格 · ${escapeHtml(persona.badge || "成长")}</span>
        <h3>${escapeHtml(persona.title || "新芽探索者")}</h3>
        <p>${escapeHtml(persona.description || "")}</p>
        <div class="dna-book-equivalent">${escapeHtml(milestones.bookEquivalent?.label || "")}</div>
      </div>
      <div class="dna-traits">
        ${(persona.traits || []).map((trait) => `<span class="dna-trait-chip">${escapeHtml(trait)}</span>`).join("")}
      </div>
    </article>

    <div class="dna-stats-grid">
      <div class="dna-stat-card">
        <span class="dna-stat-label">连续阅读</span>
        <strong class="dna-stat-value">${streak.currentStreak} 天</strong>
        <span class="dna-stat-sub">历史最长 ${streak.longestStreak} 天</span>
      </div>
      <div class="dna-stat-card">
        <span class="dna-stat-label">累计读完</span>
        <strong class="dna-stat-value">${milestones.totalFinished} 篇</strong>
        <span class="dna-stat-sub">本地知识库归档</span>
      </div>
      <div class="dna-stat-card">
        <span class="dna-stat-label">沉淀金句</span>
        <strong class="dna-stat-value">${milestones.totalMarks} 条</strong>
        <span class="dna-stat-sub">划线摘录与批注</span>
      </div>
      <div class="dna-stat-card">
        <span class="dna-stat-label">累计字数（估算）</span>
        <strong class="dna-stat-value">${formatInsightsWords(milestones.totalWords)}</strong>
        <span class="dna-stat-sub">活跃阅读 ${streak.activeDaysTotal || 0} 天</span>
      </div>
    </div>

    <div class="dna-bottom-grid">
      <section class="dna-panel">
        <div class="dna-panel-head">
          <strong>近 30 天阅读热力</strong>
          <span>${streak.readToday ? "今日已打卡" : "今日待开启"}</span>
        </div>
        <div class="heatmap-grid" aria-label="近 30 天阅读热力图">
          ${heatmap.map((cell) => {
            const title = `${cell.date} · ${cell.count} 次记录${cell.words ? ` · 约 ${cell.words} 字` : ""}`;
            return `<div class="heatmap-cell" data-level="${Number(cell.level || 0)}" title="${escapeHtml(title)}"></div>`;
          }).join("")}
        </div>
        <div class="heatmap-legend">
          <span>浅</span>
          <i class="heatmap-cell" data-level="0"></i>
          <i class="heatmap-cell" data-level="1"></i>
          <i class="heatmap-cell" data-level="2"></i>
          <i class="heatmap-cell" data-level="3"></i>
          <i class="heatmap-cell" data-level="4"></i>
          <span>深</span>
        </div>
      </section>

      <section class="dna-panel">
        <div class="dna-panel-head">
          <strong>最常阅读来源</strong>
          <span>${topSites.length ? `共 ${topSites.length} 个高频信源` : "读完文章后展示"}</span>
        </div>
        ${topSites.length ? `
          <div class="source-bars">
            ${topSites.map((site, idx) => `
              <div class="source-bar-row">
                <div class="source-bar-meta">
                  <strong>${escapeHtml(site.name)}</strong>
                  <span>${site.count} 篇</span>
                </div>
                <div class="source-bar-track">
                  <span class="source-bar-fill" data-bar-index="${idx}"></span>
                </div>
              </div>
            `).join("")}
          </div>
        ` : `<p class="recall-meta">完整读完几篇文章后，这里会展示你的常读来源分布。</p>`}
      </section>
    </div>
  `;

  topSites.forEach((site, idx) => {
    const bar = elements.readingDnaContent.querySelector(`[data-bar-index="${idx}"]`);
    if (bar) {
      const pct = Math.max(8, Math.round((Number(site.count || 0) / maxSiteCount) * 100));
      bar.style.width = `${pct}%`;
    }
  });
}

async function handleRecallAction(button) {
  const action = button.dataset.recallAction;
  const cards = state.insights?.recallCards || [];
  if (action === "remembered" || action === "again") {
    const cardId = button.dataset.cardId;
    if (!cardId || !window.readerApi?.submitReviewFeedback || state.recallUpdating) return;
    state.recallUpdating = true;
    button.disabled = true;
    try {
      const updated = await window.readerApi.submitReviewFeedback({ cardId, outcome: action });
      state.insights = updated;
      state.recallIndex = 0;
      updateSidebarInsights(updated);
      if (isInsightsOpen()) renderInsightsView();
      if (!updated?.lastReview) {
        showToast("这条内容现在不需要重温。");
        return;
      }
      const days = updated.lastReview.schedule.intervalDays;
      showToast(action === "remembered" ? `已记住，${days} 天后可再次重温。` : "已安排 1 天后再次重温。");
    } finally {
      state.recallUpdating = false;
      if (button.isConnected) button.disabled = false;
    }
    return;
  }

  const idx = Number(button.dataset.cardIndex);
  const card = Number.isInteger(idx) ? cards[idx] : null;
  if (!card) return;

  if (action === "card") {
    window.QuoteCardStudio?.openQuoteCard?.({
      quote: card.quote,
      note: card.note || "",
      title: card.articleTitle || "",
      site: card.siteTitle || card.siteDomain || "",
      url: card.articleUrl || "",
      date: card.createdAt || Date.now()
    });
    return;
  }

  if (action === "source") return window.readerApi.openExternalArticle(card.articleUrl);
  if (action === "reread") {
    if (card.articleId && card.offlineReadable && window.KnowledgeUI?.openArticleInRereader) {
      const returnToRecall = async () => {
        await openInsightsView();
        if (isInsightsOpen()) {
          (elements.recallCardSlot.querySelector('[data-recall-action="reread"]') || elements.insightsButton)
            ?.focus({ preventScroll: true });
        }
      };
      const opened = await window.KnowledgeUI.openArticleInRereader(card.articleId, card.kind === "mark" ? card.quote : "", {
        onBack: returnToRecall, backLabel: "← 返回重温"
      });
      if (opened) return;
      if (window.KnowledgeUI.isOpen()) await returnToRecall();
    }
    showToast("这篇文章暂时没有可打开的本地正文。");
  }
}

function formatInsightsWords(words = 0) {
  const n = Math.max(0, Math.round(Number(words) || 0));
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)} 万字`;
  return `${n.toLocaleString("zh-CN")} 字`;
}

function formatRelativeRecallDate(value) {
  const ts = Date.parse(value || "");
  if (!Number.isFinite(ts)) return "";
  const days = Math.max(0, Math.floor((Date.now() - ts) / 86_400_000));
  if (days === 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  return new Date(ts).toLocaleDateString("zh-CN");
}
