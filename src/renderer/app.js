const {
  clamp,
  escapeHtml,
  estimateReadingMinutes,
  formatBytes,
  formatReadingDuration,
  hostFromUrl,
  localizeReadingError,
  sleep
} = window.ReaderUtils;

const state = {
  currentSite: null,
  currentArticle: null,
  currentArticleSource: "",
  bypassUrls: [],
  readerArticle: null,
  readerFontSize: 20,
  readerWidth: 720,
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
  translationCache: (typeof window !== "undefined" && window.ReaderCache && window.ReaderCache.BoundedCache)
    ? new window.ReaderCache.BoundedCache({ maxSize: 200, ttlMs: 30 * 60 * 1000 })
    : new Map(),
  lastSelectionKey: "",
  lastSelection: {
    text: "",
    articleId: "",
    key: "",
    capturedAt: 0
  },
  selectionTimer: null,
  lastSelectionInput: null,
  lastSelectionRange: null,
  isPointerSelecting: false,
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
  resumeOffer: null,
  resumeTimer: null,
  undoReadLater: null,
  readerTheme: "paper",
  zenMode: false,
  currentArticleMinutes: 0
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
  closeShelfButton: document.querySelector("#closeShelfButton"),
  resumePrompt: document.querySelector("#resumePrompt"),
  todayButton: document.querySelector("#todayButton"),
  libraryButton: document.querySelector("#libraryButton"),
  libraryManageButton: document.querySelector("#libraryManageButton"),
  closeLibraryButton: document.querySelector("#closeLibraryButton"),
  knowledgeButton: document.querySelector("#knowledgeButton"),
  sourceManagerButton: document.querySelector("#sourceManagerButton"),
  originalButton: document.querySelector("#originalButton"),
  aiSettingsButton: document.querySelector("#aiSettingsButton"),
  drawer: document.querySelector("#drawer"),
  drawerTitle: document.querySelector("#drawerTitle"),
  closeDrawerButton: document.querySelector("#closeDrawerButton"),
  sourcePanel: document.querySelector("#sourcePanel"),
  aiSettingsPanel: document.querySelector("#aiSettingsPanel"),
  aiSettingsStatus: document.querySelector("#aiSettingsStatus"),
  translationEngineStatus: document.querySelector("#translationEngineStatus"),
  groqSettingsForm: document.querySelector("#groqSettingsForm"),
  groqApiKeyInput: document.querySelector("#groqApiKeyInput"),
  clearGroqApiKeyButton: document.querySelector("#clearGroqApiKeyButton"),
  groqModelForm: document.querySelector("#groqModelForm"),
  groqModelInput: document.querySelector("#groqModelInput"),
  translationConsentInput: document.querySelector("#translationConsentInput"),
  addSiteForm: document.querySelector("#addSiteForm"),
  importChromeButton: document.querySelector("#importChromeButton"),
  clearCacheButton: document.querySelector("#clearCacheButton"),
  cacheUsage: document.querySelector("#cacheUsage"),
  addBypassForm: document.querySelector("#addBypassForm"),
  quickTranslate: document.querySelector("#quickTranslate"),
  quickTranslateSource: document.querySelector("#quickTranslateSource"),
  quickTranslateResult: document.querySelector("#quickTranslateResult"),
  quickTranslateMeta: document.querySelector("#quickTranslateMeta"),
  pinTranslateButton: document.querySelector("#pinTranslateButton"),
  closeQuickTranslateButton: document.querySelector("#closeQuickTranslateButton"),
  readingProgress: document.querySelector("#readingProgress"),
  readingProgressBar: document.querySelector("#readingProgressBar"),
  issueNumber: document.querySelector("#issueNumber"),
  resumeContinueButton: document.querySelector("#resumeContinueButton"),
  resumeFreshButton: document.querySelector("#resumeFreshButton"),
  nextReadingNotice: document.querySelector("#nextReadingNotice"),
  insightsButton: document.querySelector("#insightsButton"),
  closeInsightsButton: document.querySelector("#closeInsightsButton"),
  generateDnaCardButton: document.querySelector("#generateDnaCardButton"),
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
    try {
      state.lastSelectionRange = range.cloneRange();
    } catch {
      state.lastSelectionRange = null;
    }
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
    state.lastSelectionRange = null;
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

function isGroqGateError(error) {
  const code = error?.code || error?.error;
  if (code === "GROQ_CONSENT_REQUIRED" || code === "GROQ_BUDGET_EXCEEDED") return true;
  return /尚未同意使用云端 Groq|今日 Groq 翻译已达上限/.test(String(error?.message || error?.translatedText || ""));
}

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
          selectionKey: compactSelectionKey(key)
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
        if (!(state.translationCache instanceof (window.ReaderCache?.BoundedCache || Function)) && state.translationCache.size > 200) {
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
        if (isGroqGateError(error)) break;
        if (attempt === 0) await sleep(250);
      }
    }

    const rateLimited = isRateLimited(lastError);
    const gateError = isGroqGateError(lastError);
    setTranslationState(rateLimited ? TRANSLATION_STATES.RATE_LIMITED : TRANSLATION_STATES.FAILED, {
      event: rateLimited ? "rate_limited" : gateError ? "groq_gate_rejected" : "translate_request_failed",
      source,
      textLength: snapshot.text.length,
      error: lastError?.message || "未知翻译错误"
    });
    showToast(gateError ? lastError.message : rateLimited ? "翻译请求过于频繁，请稍后重试。" : "翻译失败，请重试。");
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
      window.InsightsUI?.refresh?.()?.catch?.(() => {});
      if (result?.removedFromLater) {
        showUndoToast("已读完，已移出稍后读", async () => {
          await window.readerApi.restoreReadLater(result.removedFromLater);
          await window.ShelfUI?.refresh?.();
        });
      } else {
        showToast("文章已读完，并已收录到知识库。AI 分析正在排队。");
      }
      window.ShelfUI?.refresh?.();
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
      window.ShelfUI?.setOriginBeforeFind?.();
      clearTimeout(state.selectionTimer);
      if (!state.translatePinned) closeQuickTranslate({ explicit: false });
      window.ReaderProgressTracker?.pauseForLookup(anchor);
    },
    onStop: keep => {
      window.ShelfUI?.clearOriginBeforeFind?.();
      window.ReaderProgressTracker?.resumeAfterLookup(keep);
    }
  });
  window.KnowledgeUI?.configure({
    onOpen: () => {
      mainFind?.close({ focus: false });
      if (!state.undoReadLater) setStatus("就绪");
      setZenMode(false);
      window.VoiceReader?.stop?.({ silent: true });
      window.InsightsUI?.hide?.();
      elements.todayButton?.classList.remove("active");
      elements.libraryButton?.classList.remove("active");
      window.ReaderProgressTracker?.flush();
    },
    onClose: () => {
      const isQueued = Boolean(window.ShelfUI?.isQueuedReading?.());
      elements.shelfButton?.classList.toggle("active", isQueued);
      elements.todayButton?.classList.toggle("active", !isQueued);
      window.ReaderProgressTracker?.recordInteraction();
    },
    onOpenAiSettings: (opener) => openDrawer("ai", opener),
    setStatus: showToast
  });
  window.InsightsUI?.configure?.({
    onBeforeOpen: () => {
      mainFind?.close({ focus: false });
      window.ShelfUI?.cancelOpen?.();
    },
    onPrepareView: () => prepareSecondaryViewOpen(),
    showToast
  });
  window.OnboardingUI?.configure?.({
    onPrepareShow: () => {
      mainFind?.close({ focus: false });
      window.VoiceReader?.stop?.({ silent: true });
      setZenMode(false);
      elements.readerModeView.classList.add("hidden");
      window.LibrarySourcesUI?.hide?.();
      window.ShelfUI?.hide?.();
      window.InsightsUI?.hide?.();
      elements.todayButton?.classList.add("active");
      elements.libraryButton?.classList.remove("active");
      elements.shelfButton?.classList.remove("active");
      elements.insightsButton?.classList.remove("active");
      elements.knowledgeButton?.classList.remove("active");
    },
    refreshSites: () => window.LibrarySourcesUI?.refreshSites?.(),
    startReadingLoop,
    renderEmptyLibrary,
    setStatus,
    showToast,
    hasReaderArticle: () => Boolean(state.readerArticle)
  });
  window.ShelfUI?.configure?.({
    getCurrentReading: () => ({
      site: state.currentSite,
      article: state.currentArticle,
      readerArticle: state.readerArticle
    }),
    getReaderElements: () => ({
      readerModeView: elements.readerModeView,
      readerArticle: elements.readerArticle
    }),
    isReaderVisible,
    isMainFindOpen: () => Boolean(mainFind?.isOpen()),
    setBusy,
    onPrepareView: () => prepareSecondaryViewOpen({ cancelNextReading: true }),
    prepareKnowledgeView,
    showReader,
    dismissResumePrompt,
    hideNextReadingNotice,
    renderCurrentReading,
    renderReaderArticle,
    inspectPaywall,
    resetReaderScroll,
    mirrorActionHtml,
    setArticleMeta: (title, meta) => {
      elements.articleTitle.textContent = title;
      elements.siteMeta.textContent = meta;
    },
    setCurrentReading: (reading) => {
      state.currentSite = reading.site;
      state.currentArticle = reading.article;
      state.currentArticleSource = reading.source || "";
      state.readerArticle = reading.readerArticle;
      if (reading.marks !== undefined) state.currentMarks = reading.marks;
      if (reading.paywallDetection !== undefined) state.paywallDetection = reading.paywallDetection;
      state.bypassUrls = reading.bypassUrls || [];
    },
    refreshIssueNumber,
    setStatus,
    showToast,
    reportRuntimeError
  });
  window.LibrarySourcesUI?.configure?.({
    onPrepareView: () => prepareSecondaryViewOpen(),
    loadSiteReading,
    getCurrentReading: () => ({
      site: state.currentSite,
      article: state.currentArticle,
      articleSource: state.currentArticleSource
    }),
    setStatus,
    showToast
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
  window.QueueCapture?.configure({
    onSaved: (result) => window.ShelfUI?.showCapturedLink?.(result),
    notify: showToast
  });
  window.QuoteCardStudio?.configure?.({ onStatus: showToast });
  window.VoiceReader?.configure?.({
    getArticleElement: () => elements.readerArticle,
    onStatus: showToast
  });
  initReaderTheme();
  configureReadingLoopView();
  bindEvents();
  await window.LibrarySourcesUI?.refreshSites?.();
  await refreshCacheUsage();
  await window.LibrarySourcesUI?.refreshBypassSources?.();
  await restoreReaderSettings();
  await refreshIssueNumber();
  await window.ShelfUI?.refresh?.();
  window.InsightsUI?.refresh?.()?.catch?.(() => {});
  const onboarding = await window.readerApi.getOnboardingState?.();
  if (onboarding?.siteCount === 0 && (window.ShelfUI?.getLaterCount?.() || 0) > 0 && !window.QueueCapture?.isOpen?.() &&
      !window.KnowledgeUI?.isOpen?.() && !isLibraryOpen() && !isInsightsOpen() &&
      !window.LocalIntake?.isOpen?.() && !window.LibraryBackup?.isOpen?.() && !elements.drawer?.open) {
    await window.ShelfUI?.open?.();
    return;
  }
  if (onboarding?.show) {
    window.OnboardingUI?.show?.(onboarding, "first-run");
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
  document.addEventListener("pointerdown", (event) => {
    recordQuickTranslateInput(event);
    if (!isInsideQuickTranslate(event.target) && elements.readerArticle?.contains(event.target)) {
      state.isPointerSelecting = true;
    }
  }, true);
  document.addEventListener("pointercancel", () => {
    state.isPointerSelecting = false;
  }, true);
  document.addEventListener("pointerup", (event) => {
    const wasPointerSelecting = state.isPointerSelecting;
    state.isPointerSelecting = false;
    recordQuickTranslateInput(event);
    if (
      wasPointerSelecting &&
      !event.altKey &&
      !isInsideQuickTranslate(event.target) &&
      elements.readerArticle
    ) {
      window.SelectionSnap?.applyExpandedSelection?.(
        window.getSelection(),
        elements.readerArticle,
        "word"
      );
    }
    handleReaderSelectionEvent(event);
  }, true);
  document.addEventListener("keyup", (event) => {
    recordQuickTranslateInput(event);
    handleReaderSelectionEvent(event);
  }, true);
  document.addEventListener("selectionchange", handleSelectionChange);
  window.addEventListener("resize", () => syncReadingColumnShift());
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

  if (button.id === "keepQueuedCopy") { runAction("reading:keepQueueCopy", () => window.ShelfUI?.keepCurrentQueueCopy?.()); return; }
  if (button === elements.nextButton) { runAction("reading:skip", requestLoopSkip); return; }
  if (button === elements.saveAndNextButton) { runAction("reading:saveAndSkip", saveCurrentAndSkip); return; }
  if (button === elements.readLaterButton) { runAction("reading:saveLater", () => window.ShelfUI?.toggleReadLater?.()); return; }
  if (button === elements.todayButton) { runAction("reading:today", returnToToday); return; }
  if (button === elements.libraryButton) { runAction("library:open", () => window.LibrarySourcesUI?.open?.()); return; }
  if (button === elements.closeLibraryButton) { showReader(); return; }
  if (button.id === "readerLayoutButton") { openDrawer("sources", button, { expandSources: false }); return; }
  if (button === elements.libraryManageButton) { openDrawer("sources", button, { expandSources: true }); return; }
  if (button === elements.knowledgeButton) { runAction("knowledge:toggle", toggleKnowledgeView); return; }
  if (button === elements.shelfButton) { runAction("shelf:open", () => window.ShelfUI?.open?.()); return; }
  if (button === elements.closeShelfButton) { runAction("reading:today", returnToToday); return; }
  if (button.dataset.shelfReturn) { runAction("shelf:back", () => window.ShelfUI?.returnToQueue?.()); return; }
  if (button.dataset.queueCapture) { window.QueueCapture?.open(button); return; }
  if (button === elements.insightsButton) { runAction("insights:open", () => window.InsightsUI?.open?.()); return; }
  if (button === elements.closeInsightsButton) { showReader(); return; }
  if (button === elements.generateDnaCardButton) { window.InsightsUI?.openDnaCard?.(); return; }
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
  if (button.id === "onboardingStartButton") { runAction("onboarding:chooseBookmarks", () => window.OnboardingUI?.chooseWelcomeBookmarks?.()); return; }
  if (button.id === "onboardingPacksButton") { window.OnboardingUI?.setStep?.(3); return; }
  if (button.dataset.onboardingBack === "true") { window.OnboardingUI?.setStep?.(1); return; }
  if (button.id === "onboardingSkipButton") { runAction("onboarding:skip", () => window.OnboardingUI?.skip?.()); return; }
  if (button.id === "onboardingFoldersNextButton") { runAction("onboarding:folders", () => window.OnboardingUI?.advanceFromFolderStep?.()); return; }
  if (button.id === "onboardingFoldersCancelButton") { showReader(); return; }
  if (button.id === "onboardingFinishButton") { runAction("onboarding:finish", () => window.OnboardingUI?.finish?.()); return; }
  if (button === elements.resumeContinueButton) { runAction("reading:resume", continueResume); return; }
  if (button === elements.resumeFreshButton) { runAction("reading:fresh", dismissResumeAndReadNew); return; }
  if (button.id === "openMirrorButton") { runAction("article:openArchive", openNextBypass); return; }
  if (button.id === "removeFailedShelfButton") { runAction("shelf:removeFailed", () => window.ShelfUI?.removeFailedArticle?.()); return; }
  if (button.id === "backToShelfButton") { runAction("shelf:back", () => window.ShelfUI?.open?.()); return; }
  if (button.id === "retryLibraryButton") { runAction("library:retry", () => window.LibrarySourcesUI?.refreshSites?.()); return; }
  if (button.id === "retryShelfButton") { runAction("shelf:retry", () => window.ShelfUI?.refresh?.()); return; }
  if (button.id === "retryInsightsButton") { runAction("insights:retry", () => window.InsightsUI?.refresh?.()); return; }
  if (button.id === "undoReadLaterButton") {
    const undo = state.undoReadLater;
    state.undoReadLater = null;
    if (undo) runAction("shelf:undo", undo);
    return;
  }
  if (button === elements.closeDrawerButton) { closeDrawer(); return; }
  if (button === elements.importChromeButton) { runAction("sites:importChrome", () => window.OnboardingUI?.importChromeSites?.()); return; }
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
    window.LibrarySourcesUI?.selectFolder?.(button.dataset.libraryFolder);
    return;
  }
  if (button.dataset.siteAction) { runAction(`site:${button.dataset.siteAction}`, () => window.LibrarySourcesUI?.handleSiteAction?.(button)); return; }
  if (button.dataset.sourceAction) { runAction(`source:${button.dataset.sourceAction}`, () => window.LibrarySourcesUI?.handleSourceAction?.(button)); return; }
  if (button.dataset.bypassAction) { runAction(`bypass:${button.dataset.bypassAction}`, () => window.LibrarySourcesUI?.handleBypassAction?.(button)); return; }
  if (button.dataset.shelfTab) { window.ShelfUI?.setTab?.(button.dataset.shelfTab); return; }
  if (button.dataset.shelfAction) { runAction(`shelf:${button.dataset.shelfAction}`, () => window.ShelfUI?.handleAction?.(button)); return; }
  if (button.dataset.nextReadingAction) {
    runAction(`reading:${button.dataset.nextReadingAction}`, () => handleNextReadingNoticeAction(button));
    return;
  }
  if (button.dataset.themeChoice) {
    setReaderTheme(button.dataset.themeChoice);
    return;
  }
  if (button.dataset.insightsRange) {
    window.InsightsUI?.setRange?.(button.dataset.insightsRange);
    return;
  }
  if (button.dataset.footprintFilter) {
    window.InsightsUI?.setFootprintFilter?.(button.dataset.footprintFilter);
    return;
  }
  if (button.dataset.footprintMore) {
    window.InsightsUI?.toggleFootprintsExpanded?.();
    return;
  }
  if (button.dataset.footprintAction) {
    runAction(`insights:${button.dataset.footprintAction}`, () => window.InsightsUI?.handleFootprintAction?.(button));
    return;
  }
  if (button.dataset.recallAction) {
    runAction(`insights:${button.dataset.recallAction}`, () => window.InsightsUI?.handleRecallAction?.(button));
    return;
  }
  if (button.dataset.quickTranslateAction) {
    runAction(`translate:${button.dataset.quickTranslateAction}`, () => handleQuickTranslateAction(button));
  }
}

function handleDocumentChange(event) {
  if (event.target?.dataset?.siteCategorySelect !== undefined) {
    runAction("site:changeCategory", () => window.LibrarySourcesUI?.handleCategorySelectChange?.(event.target));
    return;
  }
  window.OnboardingUI?.handleInputChange?.(event.target);
}

function isLibraryOpen() {
  return Boolean(window.LibrarySourcesUI?.isOpen?.());
}

function isShelfOpen() {
  return Boolean(window.ShelfUI?.isOpen?.());
}

function isOnboardingOpen() {
  return Boolean(window.OnboardingUI?.isOpen?.());
}

function isInsightsOpen() {
  return Boolean(window.InsightsUI?.isOpen?.());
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
  if (window.LibrarySourcesUI?.handleCategoryKeydown?.(event)) return;
  if (elements.drawer?.open || window.LocalIntake?.isOpen?.() || window.LibraryBackup?.isOpen?.() ||
      window.QueueCapture?.isOpen?.() || window.QuoteCardStudio?.isOpen?.()) return;
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && !event.isComposing &&
      String(event.key).toLowerCase() === "l") {
    event.preventDefault();
    window.QueueCapture?.open(document.activeElement);
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing || mainFind?.isOpen()) return;
  if (event.key === "Escape" && elements.quickTranslate && !elements.quickTranslate.classList.contains("hidden")) {
    event.preventDefault();
    closeQuickTranslate({ explicit: true });
    return;
  }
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
    if (!state.currentArticle?.url || window.ShelfUI?.isQueuedReading?.()) return;
    event.preventDefault();
    runAction("reading:saveLater", () => window.ShelfUI?.toggleReadLater?.());
  }
  if (key === "n") {
    event.preventDefault();
    if (window.ShelfUI?.isQueuedReading?.()) {
      runAction("shelf:back", () => window.ShelfUI?.returnToQueue?.());
      return;
    }
    dismissResumePrompt();
    runAction("reading:skip", requestLoopSkip);
  }
}

function handleDocumentSubmit(event) {
  if (event.target === elements.addSiteForm) runAction("sites:add", () => window.LibrarySourcesUI?.addSite?.(event));
  if (event.target === elements.addBypassForm) runAction("bypass:add", () => window.LibrarySourcesUI?.addBypassSource?.(event));
  if (event.target === elements.groqSettingsForm) runAction("knowledge:saveApiKey", () => saveGroqApiKey(event));
  if (event.target === elements.groqModelForm) runAction("knowledge:saveModel", () => saveGroqModel(event));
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
  if (state.isPointerSelecting) return;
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
  let pendingTimer = null;
  if (hasCurrent && pendingStatus) {
    pendingTimer = setTimeout(() => {
      if (nextReadingSession.isCurrent(generation) && state.busy) {
        setStatus(pendingStatus);
      }
    }, 260);
  } else if (pendingStatus) {
    setStatus(pendingStatus);
  }
  if (!hasCurrent) renderReaderLoading();

  try {
    const result = await fetchReading();
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    const settled = window.NextReadingSession.settleRequest(
      nextReadingSession,
      generation,
      { result, action, offline: navigator.onLine === false },
      { article: state.currentArticle }
    );
    if (!settled.accepted) return;
    await applySettledReading(settled, result);
  } catch (error) {
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    const settled = window.NextReadingSession.settleRequest(
      nextReadingSession,
      generation,
      { error, action, offline: navigator.onLine === false },
      { article: state.currentArticle }
    );
    if (!settled.accepted) return;
    await applySettledReading(settled, null);
  } finally {
    if (pendingTimer) clearTimeout(pendingTimer);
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
    window.ShelfUI?.setQueuedReading?.();
    state.currentSite = view.nextReading.site;
    state.currentArticle = view.nextReading.article;
    state.currentArticleSource = view.nextReading.article.source || "";
    state.readerArticle = view.nextReading.readerArticle;
    state.currentMarks = [];
    state.bypassUrls = [];
    state.nextReadingFailedUrl = "";
    renderCurrentReading();
    renderReaderArticle(view.nextReading.readerArticle);
    showReader();
    scrollReaderToTopInstant();
    setStatus("");
    window.ShelfUI?.rememberRecentArticle?.();
    window.ReadingLoopView?.setReliableEnd?.({
      paywalled: false,
      infiniteOrUnknownEnd: false
    });
    window.ReadingLoopView?.setSkipLabel?.(true);
    window.LibrarySourcesUI?.refreshSites?.().catch?.(() => {});
    void inspectPaywall(state.currentArticle?.url);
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
  window.ShelfUI?.cancelOpen?.();
  forceCloseQuickTranslate();
  closeDrawer();
  window.LibrarySourcesUI?.hide?.();
  window.ShelfUI?.hide?.();
  window.OnboardingUI?.hideView?.();
}

async function prepareSecondaryViewOpen({ cancelNextReading = false } = {}) {
  mainFind?.close({ focus: false });
  window.ShelfUI?.cancelOpen?.();
  if (cancelNextReading) {
    nextReadingSession.begin();
    setBusy(false);
  }
  window.VoiceReader?.stop?.({ silent: true });
  setZenMode(false);
  await window.ReaderProgressTracker?.flush();
  forceCloseQuickTranslate();
  closeDrawer();
  if (window.KnowledgeUI?.isOpen?.()) window.KnowledgeUI.close();
  elements.readerModeView.classList.add("hidden");
  window.LibrarySourcesUI?.hide?.();
  window.ShelfUI?.hide?.();
  window.InsightsUI?.hide?.();
  window.OnboardingUI?.hideView?.();
  elements.todayButton?.classList.remove("active");
  elements.libraryButton?.classList.remove("active");
  elements.knowledgeButton?.classList.remove("active");
  elements.shelfButton?.classList.remove("active");
  elements.insightsButton?.classList.remove("active");
}

function getReadingTrackerContext() {
  if (!state.currentArticle?.url || !state.readerArticle?.content) return null;
  return {
    articleUrl: state.currentArticle.url,
    articleTitle: state.readerArticle.title || state.currentArticle.title,
    readingMode: window.ShelfUI?.isQueuedReading?.() ? "shelf" : "today",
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

async function inspectPaywall(expectedUrl = state.currentArticle?.url) {
  if (!expectedUrl || state.currentArticle?.url !== expectedUrl) return;

  try {
    const result = await window.readerApi.inspectArticle(expectedUrl);
    if (state.currentArticle?.url !== expectedUrl) return;
    state.bypassUrls = result.bypassUrls || [];
    state.paywallDetection = result;
    const extractedLength = String(state.readerArticle?.textContent || "").trim().length;
    const isShortOrPaywalled = Boolean(result.paywalled && result.outcome === "paywall") && extractedLength < 800;
    window.ReadingLoopView?.setReliableEnd?.({
      paywalled: isShortOrPaywalled,
      infiniteOrUnknownEnd: false
    });
    if (isShortOrPaywalled) {
      renderReaderNotice("检测到正文可能受付费墙限制，可点击右上角「原文」或使用镜像阅读。");
      return;
    }
    if (result.outcome === "no_paywall" || extractedLength >= 400) {
      renderReaderNotice("");
      return;
    }
  } catch {
    // Non-blocking background probe: do not disturb an already rendered article.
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

function renderReaderArticle(article, resume = null) {
  window.VoiceReader?.stop?.({ silent: true });
  invalidateTranslateContext();
  if (!state.translatePinned) {
    state.quickTranslateClosed = true;
    elements.quickTranslate.classList.add("hidden");
  }
  const hostname = hostFromUrl(article.url);
  const readingMinutes = estimateReadingMinutes(article.textContent || "");
  const isQueued = Boolean(window.ShelfUI?.isQueuedReading?.());
  state.currentArticleMinutes = readingMinutes;
  updateRemainingReadingTime(0, false);
  resetReaderScroll();
  elements.readerArticle.removeAttribute("aria-busy");
  elements.readerArticle.classList.add("editorial-paper");
  elements.readerArticle.classList.remove("reader-article-enter");
  void elements.readerArticle.offsetWidth;
  elements.readerArticle.classList.add("reader-article-enter");
  elements.readerArticle.innerHTML = `
    <div class="article-eyebrow">${isQueued ? "稍后读" : "今日精选"} · ${escapeHtml(hostname)}</div>
    <h1 class="editorial-title">${escapeHtml(article.title)}</h1>
    <div class="reader-meta">
      ${article.byline ? `<span>${escapeHtml(article.byline)}</span>` : ""}
      ${formatPublishedDate(article.publishedAt) ? `<span>${formatPublishedDate(article.publishedAt)}</span>` : ""}
      <span>约 ${readingMinutes} 分钟</span>
    </div>
    <div class="document-prose">${article.content}</div>
    ${isQueued ? '<footer class="queued-reader-end"><button class="ghost" data-shelf-return="true" type="button">返回稍后读</button></footer>' : ""}
  `;
  const prose = elements.readerArticle.querySelector(".document-prose");
  hideRepeatedHeading(prose, article.title);
  mainFind?.setBody(prose);
  decorateReaderLinks();
  window.ReadingMarks?.paintMarks?.(elements.readerArticle, state.currentMarks || []);
  applyReaderSettings();
  scrollReaderToTopInstant();
  window.ShelfUI?.updateReadLaterButton?.();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      if (state.currentArticle?.url !== article.url) return;
      restoreReadingPosition(resume);
      window.ReaderProgressTracker?.start();
      window.ReadingLoopView?.resetArticle?.({
        paywalled: Boolean(state.paywallDetection?.paywalled),
        infiniteOrUnknownEnd: Boolean(window.ShelfUI?.isQueuedReading?.())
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
  return window.LibrarySourcesUI?.isMirrorConfigured?.() ? `<button id="openMirrorButton" type="button">用镜像打开</button>` : "";
}

function showReader() {
  window.ShelfUI?.cancelOpen?.();
  if (window.KnowledgeUI?.isOpen?.()) window.KnowledgeUI.close();
  const isQueued = Boolean(window.ShelfUI?.isQueuedReading?.());
  window.LibrarySourcesUI?.hide?.();
  window.ShelfUI?.hide?.();
  window.InsightsUI?.hide?.();
  window.OnboardingUI?.hideView?.();
  elements.shelfButton?.classList.toggle("active", isQueued);
  elements.todayButton?.classList.toggle("active", !isQueued);
  elements.knowledgeButton?.classList.remove("active");
  state.showingOriginal = false;
  elements.readerModeView.classList.remove("hidden");
  window.ReaderProgressTracker?.recordInteraction();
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
  syncReadingColumnShift();
}

function syncReadingColumnShift(options = {}) {
  const presentation = window.TranslatePresentation;
  if (!presentation?.resolveTranslatePanelFrame || !document.documentElement) return;
  const open = options.open === true || (
    options.open !== false
    && elements.quickTranslate
    && !elements.quickTranslate.classList.contains("hidden")
  );
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
  const layout = presentation.TRANSLATE_PANEL_LAYOUT;
  const narrow = viewportWidth <= layout.narrowViewportMax;
  const sidebarRaw = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sidebar-width"));
  const sidebarWidth = Number.isFinite(sidebarRaw) && sidebarRaw > 0
    ? sidebarRaw
    : (narrow ? layout.narrowSidebarWidth : layout.sidebarWidth);
  const readerRaw = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--reader-width"));
  const readerWidth = Number.isFinite(readerRaw) && readerRaw > 0 ? readerRaw : state.readerWidth;
  const frame = presentation.resolveTranslatePanelFrame({
    viewportWidth,
    readerWidth,
    sidebarWidth,
    zenMode: document.body.classList.contains("is-zen-mode")
  });
  document.documentElement.style.setProperty("--translate-panel-width", `${frame.panelWidth}px`);
  document.documentElement.style.setProperty("--reading-column-shift", `${open ? frame.shift : 0}px`);
}

function openDrawer(panelName, opener, options = {}) {
  if (!elements.drawer.open) {
    state.drawerOpener = opener || document.activeElement;
    forceCloseQuickTranslate();
    elements.drawer.showModal();
  }
  elements.aiSettingsPanel.classList.toggle("hidden", panelName !== "ai");
  elements.sourcePanel?.classList.toggle("hidden", panelName !== "sources");
  const back = document.getElementById("settingsBackButton");
  if (back) back.hidden = panelName !== "ai";

  const sourceDetails = document.getElementById("sourceManagementDetails");
  if (sourceDetails && panelName === "sources" && typeof options.expandSources === "boolean") {
    sourceDetails.open = options.expandSources;
  }

  const titleMap = {
    ai: "隐私与 AI",
    sources: options.expandSources ? "管理阅读来源" : "设置"
  };
  elements.drawerTitle.textContent = titleMap[panelName] || "设置";
  elements.drawer.scrollTop = 0;
  elements.drawerTitle.focus();

  if (panelName === "ai") refreshAiSettings();
  if (panelName === "sources") {
    refreshCacheUsage();
    window.LibrarySourcesUI?.refreshBypassSources?.();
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
    showQuickTranslate(snapshot.text, "远程划词翻译尚未启用。可在“设置 → 隐私、翻译与 AI”中阅读说明并开启。", { loading: false });
    renderQuickTranslateMeta({ consentRequired: true });
    return;
  }

  if (!isCurrentTranslateToken(token)) return;
  showQuickTranslate(snapshot.text, snapshot.truncated ? "正在翻译前 4500 个字符…" : "正在翻译…", { loading: true });
  renderQuickTranslateMeta(null);

  try {
    const result = await TranslationService.translate({
      text: snapshot.text,
      direction: "auto",
      cacheKey: snapshot.key,
      source: "quick",
      token
    });
    if (result.stale || !isCurrentTranslateToken(token)) return;
    elements.quickTranslate.classList.remove("loading");
    if (result.error) {
      elements.quickTranslateResult.textContent = isGroqGateError(result)
        ? (result.translatedText || result.error)
        : "翻译服务暂时不可用。";
      renderQuickTranslateMeta({ failed: true });
      showToast(result.translatedText);
      return;
    }
    elements.quickTranslateResult.textContent = result.translatedText;
    renderQuickTranslateMeta({ result });
  } catch (error) {
    if (!isCurrentTranslateToken(token)) return;
    elements.quickTranslate.classList.remove("loading");
    elements.quickTranslateResult.textContent = isGroqGateError(error)
      ? error.message
      : "翻译服务暂时不可用。";
    renderQuickTranslateMeta({ failed: !isGroqGateError(error) });
    showToast(error.message);
  }
}

function formatTranslationProviderLabel(result) {
  return window.TranslatePresentation?.formatTranslationProviderLabel(result) || "";
}

function shouldOfferAiUpgrade(result) {
  return window.TranslatePresentation?.shouldOfferAiUpgrade(result) === true;
}

function renderQuickTranslateMeta(options) {
  if (!elements.quickTranslateMeta) return;
  if (!options) {
    elements.quickTranslateMeta.classList.add("hidden");
    elements.quickTranslateMeta.innerHTML = "";
    return;
  }
  if (options.consentRequired) {
    elements.quickTranslateMeta.innerHTML = `
      <div class="quick-meta-actions">
        <button type="button" class="quick-meta-btn" data-quick-translate-action="enable">立即启用翻译</button>
        <button type="button" class="ghost quick-meta-btn" data-quick-translate-action="open-settings">配置 Groq</button>
      </div>
    `;
    elements.quickTranslateMeta.classList.remove("hidden");
    return;
  }
  if (options.failed) {
    elements.quickTranslateMeta.innerHTML = `
      <div class="quick-meta-actions">
        <button type="button" class="ghost quick-meta-btn" data-quick-translate-action="retry">重试翻译</button>
        <button type="button" class="ghost quick-meta-btn" data-quick-translate-action="open-settings">检查设置</button>
      </div>
    `;
    elements.quickTranslateMeta.classList.remove("hidden");
    return;
  }
  if (options.result) {
    const label = formatTranslationProviderLabel(options.result);
    const parts = [label, options.result.cached ? "本地缓存" : ""].filter(Boolean);
    if (!parts.length) {
      elements.quickTranslateMeta.classList.add("hidden");
      elements.quickTranslateMeta.innerHTML = "";
      return;
    }
    const showUpgradeHint = shouldOfferAiUpgrade(options.result);
    elements.quickTranslateMeta.innerHTML = `
      <span>${escapeHtml(parts.join(" · "))}</span>
      ${showUpgradeHint ? '<button type="button" class="ghost quick-meta-btn" data-quick-translate-action="open-settings">启用 AI 精译</button>' : ""}
    `;
    elements.quickTranslateMeta.classList.remove("hidden");
  }
}

async function handleQuickTranslateAction(button) {
  const action = button.dataset.quickTranslateAction;
  if (action === "open-settings") {
    openDrawer("ai", button);
    return;
  }
  if (action === "enable") {
    const settings = await window.readerApi.saveTranslationConsent(true);
    state.translationConsent = settings?.translationConsent === true;
    if (elements.translationConsentInput) elements.translationConsentInput.checked = state.translationConsent;
    state.lastSelectionKey = "";
    showToast("远程划词翻译已启用。");
    await handleSelectionTranslation();
    return;
  }
  if (action === "expand-sentence" || action === "expand-paragraph") {
    const mode = action === "expand-paragraph" ? "paragraph" : "sentence";
    const selection = window.getSelection();
    const beforeText = (SelectionService.getSnapshot()?.text || "").trim();
    const expanded = window.SelectionSnap?.applyExpandedSelection?.(
      selection,
      elements.readerArticle,
      mode,
      state.lastSelectionRange
    );
    if (!expanded) {
      showToast("请先在正文中选择一段文字。");
      return;
    }
    try {
      state.lastSelectionRange = expanded.cloneRange();
    } catch {
      state.lastSelectionRange = null;
    }
    const snapshot = SelectionService.capture();
    if (!snapshot) return;
    if (snapshot.text === beforeText) {
      showToast(mode === "paragraph" ? "已经是完整段落了。" : "已经是完整句子了。");
      return;
    }
    clearTimeout(state.selectionTimer);
    state.lastSelectionKey = "";
    await handleSelectionTranslation();
    return;
  }
  if (action === "retry") {
    state.lastSelectionKey = "";
    await handleSelectionTranslation();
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

function compactSelectionKey(rawKey) {
  const input = String(rawKey || "");
  if (input.length <= 128) return input;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
  }
  return `sel:${input.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

function formatPublishedDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("zh-CN");
}

function showQuickTranslate(sourceText, resultText, { loading } = {}) {
  if (state.quickTranslateClosed) return;
  elements.quickTranslateSource.textContent = sourceText;
  elements.quickTranslateResult.textContent = resultText;
  const isLoading = typeof loading === "boolean" ? loading : /正在翻译|translating/i.test(resultText);
  elements.quickTranslate.classList.toggle("loading", isLoading);
  syncReadingColumnShift({ open: true });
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
  renderQuickTranslateMeta(null);
  elements.quickTranslate.classList.add("hidden");
  syncReadingColumnShift({ open: false });
}

function toggleTranslatePin() {
  state.translatePinned = !state.translatePinned;
  elements.quickTranslate.classList.toggle("pinned", state.translatePinned);
  elements.pinTranslateButton.textContent = state.translatePinned ? "已固定" : "固定";
}

function forceCloseQuickTranslate() {
  closeQuickTranslate({ explicit: true });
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

async function loadSiteReading(siteId) {
  state.nextReadingRetry = { type: "site", siteId };
  await requestNextReading({
    pendingStatus: "正在从这个来源查找文章…",
    action: "site",
    fetchReading: () => window.readerApi.readSite(siteId)
  });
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
    if (elements.translationEngineStatus) {
      if (settings.configured) {
        const budget = settings.translationBudget;
        const budgetNote = budget
          ? `（今日已用 ${budget.requestsUsed}/${budget.maxDailyRequests} 次）`
          : "";
        elements.translationEngineStatus.textContent = `划词翻译优先使用 Groq${budgetNote}`;
      } else {
        elements.translationEngineStatus.textContent = "划词翻译当前改用第三方翻译（保存 Groq 密钥后优先使用 Groq）";
      }
    }
    elements.groqApiKeyInput.placeholder = settings.configured ? "已配置 — 输入新密钥可替换" : "gsk_...";
    elements.groqApiKeyInput.disabled = !settings.secureStorageAvailable && settings.source !== "environment";
    if (elements.groqModelInput) {
      elements.groqModelInput.value = settings.model || "";
    }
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
window.flushReaderPreferences = flushReaderPreferences;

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
    state.translationCache?.clear?.();
    await refreshAiSettings();
    showToast("Groq API 密钥已安全保存，划词翻译和知识库分析都将使用 Groq。");
  } catch (error) {
    showToast(`设置未保存：${error.message}`);
    reportRuntimeError("groq_api_key_save_failed", error);
  }
}

async function saveGroqModel(event) {
  event.preventDefault();
  if (!window.readerApi.saveGroqModel || !elements.groqModelInput) return;
  const model = elements.groqModelInput.value.trim();
  try {
    await window.readerApi.saveGroqModel(model);
    state.translationCache?.clear?.();
    await refreshAiSettings();
    showToast(model ? `Groq 模型已更新为 ${model}。` : "已恢复默认 Groq 模型。");
  } catch (error) {
    showToast(`模型未保存：${error.message}`);
    reportRuntimeError("groq_model_save_failed", error);
  }
}

async function clearGroqApiKey() {
  try {
    await window.readerApi.saveGroqApiKey("");
    elements.groqApiKeyInput.value = "";
    state.translationCache?.clear?.();
    await refreshAiSettings();
    showToast("已清除保存的 Groq API 密钥，划词翻译将改用第三方翻译。");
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

function setBusy(isBusy) {
  state.busy = isBusy;
  elements.nextButton.disabled = isBusy;
  if (elements.saveAndNextButton) elements.saveAndNextButton.disabled = isBusy;
}

function setStatus(message) {
  elements.status.textContent = message;
  const visible = Boolean(message) && message !== "就绪";
  elements.status.classList.toggle("visible", visible);
  clearTimeout(state.toastTimer);
  if (visible && !/[…\.]{1,3}$/.test(String(message).trim())) {
    state.toastTimer = setTimeout(() => {
      elements.status.classList.remove("visible");
    }, 3600);
  }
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

function scrollReaderToTopInstant() {
  if (!elements.readerModeView) return;
  if (typeof elements.readerModeView.scrollTo === "function") {
    elements.readerModeView.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }
  elements.readerModeView.scrollTop = 0;
  elements.readerModeView.scrollLeft = 0;
}

function resetReaderScroll() {
  mainFind?.setBody(null);
  elements.readerArticle.classList.remove("editorial-paper");
  if (!elements.readerModeView) return;
  if (window.ReaderProgressTracker?.resetScroll) {
    window.ReaderProgressTracker.resetScroll();
    return;
  }
  scrollReaderToTopInstant();
}

async function returnToToday() {
  const isQueued = Boolean(window.ShelfUI?.isQueuedReading?.());
  if (!isQueued && state.currentArticle) {
    showReader();
    return;
  }
  if (isReaderVisible() && !isQueued && !state.currentArticle && state.busy) return;
  await window.ReaderProgressTracker?.stop();
  window.ShelfUI?.setQueuedReading?.();
  state.currentArticle = null;
  state.readerArticle = null;
  state.currentMarks = [];
  showReader();
  await startReadingLoop();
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
  await window.ShelfUI?.openSavedArticle?.(offer.articleUrl);
}

async function dismissResumeAndReadNew() {
  state.resumeOffer = null;
  dismissResumePrompt();
  await loadNextReading();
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
    if (typeof window.readerApi?.acceptReadingInvite === "function") {
      await acceptReadingInvite({ manageBusy: false });
    } else {
      window.ReadingLoopView?.hideInvite?.();
      await presentPickedReading(result);
      window.ReadingLoopView?.setSkipLabel?.(true);
    }
    setStatus("");
    return;
  }
  if (result?.mode === "replace" || result?.mode === "reading") {
    await presentPickedReading(result);
    window.ReadingLoopView?.setSkipLabel?.(true);
    setStatus("");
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

async function acceptReadingInvite({ manageBusy = true } = {}) {
  if (manageBusy) setBusy(true);
  try {
    const accepted = await window.readerApi.acceptReadingInvite();
    const pending = state.pendingLoopResult || {};
    const payload = {
      ...pending,
      ...accepted,
      site: accepted?.site || pending.site || null,
      article: accepted?.article || pending.article || null,
      readerArticle: accepted?.readerArticle || pending.readerArticle || null,
      resume: null
    };
    state.pendingLoopResult = null;
    window.ReadingLoopView?.hideInvite?.();
    await presentPickedReading(payload);
    window.ReadingLoopView?.setSkipLabel?.(true);
  } finally {
    if (manageBusy) setBusy(false);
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
  await window.ShelfUI?.saveCurrentIfUnsaved?.();
  await requestLoopSkip();
}

async function crossReadingLoop() {
  if (window.ShelfUI?.isQueuedReading?.()) return window.ShelfUI.returnToQueue();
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
    refreshIssueNumber().catch?.(() => {});
    window.ShelfUI?.refresh?.()?.catch?.(() => {});
    window.InsightsUI?.refresh?.()?.catch?.(() => {});
  } finally {
    state.loopCrossing = false;
  }
}

async function presentPickedReading(result, { resume = null } = {}) {
  window.ShelfUI?.setQueuedReading?.();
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
  state.currentMarks = Array.isArray(result.marks) ? result.marks : [];
  state.bypassUrls = [];
  renderCurrentReading();
  if (result.readerArticle) {
    renderReaderArticle(result.readerArticle, resume);
    showReader();
    if (!resume?.anchor) scrollReaderToTopInstant();
    window.ShelfUI?.rememberRecentArticle?.();
  } else {
    renderReaderFailure(localizeReadingError(result.readerError, "阅读模式暂时无法解析这篇文章。"));
    showReader();
    setStatus("已找到文章，但阅读模式解析失败；你仍可查看原文。");
  }
  window.ReadingLoopView?.setReliableEnd?.({
    paywalled: false,
    infiniteOrUnknownEnd: false
  });
  void inspectPaywall(state.currentArticle?.url);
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
  window.InsightsUI?.refresh?.()?.catch?.(() => {});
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
    window.ReadingLoopView?.hideBookmark?.();
    window.ReadingLoopView?.setSkipLabel?.(true);
    window.ReadingMarks?.scrollToMark?.(
      elements.readerArticle,
      elements.readerModeView,
      state.loopResult.bookmark
    );
    await window.readerApi.resolveReadingBookmark({ action: "view" }).catch(() => null);
    return;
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
  if (topbar) {
    topbar.inert = active;
    if (!active) {
      void window.getComputedStyle(topbar).visibility;
      void topbar.offsetHeight;
    }
  }
  if (elements.zenModeButton) {
    elements.zenModeButton.classList.toggle("is-active", active);
    elements.zenModeButton.setAttribute("aria-pressed", active ? "true" : "false");
  }
  elements.zenExitButton?.classList.toggle("hidden", !active);
  syncReadingColumnShift();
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
