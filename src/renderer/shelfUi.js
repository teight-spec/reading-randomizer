(() => {
  const { escapeHtml } = window.ReaderUtils;

  const state = {
    configured: false,
    options: {},
    elements: null,
    shelf: { later: [], recent: [] },
    shelfTab: "later",
    shelfOpenGeneration: 0,
    shelfPendingUrl: "",
    shelfProblem: null,
    queuedReading: null,
    savedLaterUrls: new Set(),
    failedShelfUrl: "",
    failedShelfKind: "later"
  };

  function getElements() {
    if (!state.elements) {
      const $ = (id) => document.getElementById(id);
      state.elements = {
        view: $("shelfView"),
        button: $("shelfButton"),
        badge: $("shelfBadge"),
        heading: $("shelfHeading"),
        stats: $("shelfStats"),
        list: $("shelfList"),
        feedback: $("shelfFeedback"),
        readLaterButton: $("readLaterButton"),
        returnFromQueued: $("returnFromQueued"),
        keepQueuedCopy: $("keepQueuedCopy")
      };
    }
    return state.elements;
  }

  function formatShelfTime(value, now = Date.now()) {
    return window.ReadingAnchor.formatShelfTime(value, now);
  }

  function setFeedback(text = "") {
    const els = getElements();
    if (els.feedback) els.feedback.textContent = text;
  }

  function focusQueueItem(url, action = "open") {
    const els = getElements();
    const target = [...(els.list?.querySelectorAll("button[data-shelf-url]") || [])].find(
      (button) => button.dataset.shelfUrl === url && button.dataset.shelfAction === action
    );
    (target || els.heading)?.focus({ preventScroll: true });
  }

  function queuePassageLocator() {
    const { readerModeView, readerArticle } = state.options.getReaderElements?.() || {};
    return window.ReadingAnchor?.captureVisiblePassage?.(
      readerModeView,
      readerArticle?.querySelector(".document-prose")
    ) || null;
  }

  function renderUnavailableArticle() {
    const { readerArticle } = state.options.getReaderElements?.() || {};
    state.options.resetReaderScroll?.();
    state.options.setArticleMeta?.("随阅", "这篇暂时打不开");
    if (!readerArticle) return;
    readerArticle.innerHTML = `
      <div class="empty-state">
        <h1>这篇暂时打不开</h1>
        <p>保存的原文暂时无法解析。</p>
        <div class="onboarding-actions">
          <button id="backToShelfButton" class="ghost" type="button">返回列表</button>
          <button id="removeFailedShelfButton" type="button">移出</button>
          ${state.options.mirrorActionHtml?.() || ""}
        </div>
      </div>
    `;
  }

  const ShelfUI = {
    configure(options = {}) {
      state.options = options;
      state.configured = true;
      getElements();
    },

    isOpen() {
      const els = getElements();
      return Boolean(els.view && !els.view.classList.contains("hidden"));
    },

    hide() {
      const els = getElements();
      els.view?.classList.add("hidden");
      els.button?.classList.remove("active");
    },

    getQueuedReading() {
      return state.queuedReading;
    },

    isQueuedReading() {
      return Boolean(state.queuedReading);
    },

    getLaterCount() {
      return state.shelf.later.length;
    },

    hasLaterUrl(url) {
      return Boolean(url && state.savedLaterUrls.has(url));
    },

    setOriginBeforeFind() {
      if (state.queuedReading) state.queuedReading.originBeforeFind = queuePassageLocator();
    },

    clearOriginBeforeFind() {
      if (state.queuedReading) delete state.queuedReading.originBeforeFind;
    },

    currentPayload() {
      const { readerModeView, readerArticle } = state.options.getReaderElements?.() || {};
      const { site, article, readerArticle: parsed } = state.options.getCurrentReading?.() || {};
      const anchor = window.ReadingAnchor?.captureFromDom?.(readerModeView, readerArticle) || null;
      return {
        articleUrl: article?.url || "",
        articleTitle: parsed?.title || article?.title || "",
        siteId: site?.id || "",
        siteTitle: site?.title || "",
        siteDomain: site?.domain || "",
        progressPercent: Number(anchor?.progressPercent || 0),
        anchor
      };
    },

    updateReadLaterButton() {
      const els = getElements();
      if (!els.readLaterButton) return;
      const { article } = state.options.getCurrentReading?.() || {};
      const saved = Boolean(article?.url && state.savedLaterUrls.has(article.url));
      els.readLaterButton.textContent = saved ? "已存" : "稍后读";
      els.readLaterButton.classList.toggle("is-saved", saved);
      els.readLaterButton.setAttribute("aria-pressed", saved ? "true" : "false");
    },

    async refresh() {
      if (!window.readerApi?.listShelf) return;
      const els = getElements();
      try {
        const shelf = await window.readerApi.listShelf();
        state.shelf = {
          later: shelf.later || [],
          recent: shelf.recent || []
        };
        state.savedLaterUrls = new Set(state.shelf.later.map((item) => item.articleUrl));
        const count = state.shelf.later.length;
        if (els.badge) {
          els.badge.textContent = String(count);
          els.badge.classList.toggle("hidden", count <= 0);
        }
        this.updateReadLaterButton();
        if (this.isOpen()) this.render();
      } catch (error) {
        if (this.isOpen() && els.list) {
          els.list.innerHTML = `
            <div class="insights-state-box" role="alert">
              <span>未能读取稍后读列表：${escapeHtml(error.message || "未知错误")}</span>
              <button id="retryShelfButton" class="ghost" type="button">重试</button>
            </div>
          `;
        }
        state.options.setStatus?.(`加载稍后读失败：${error.message}`);
      }
    },

    async toggleReadLater() {
      const { article } = state.options.getCurrentReading?.() || {};
      if (!article?.url) return;
      const payload = this.currentPayload();
      if (state.savedLaterUrls.has(payload.articleUrl)) {
        await window.readerApi.removeShelfItem("later", payload.articleUrl);
      } else {
        const saved = await window.readerApi.saveForLater(payload);
        if (saved?.articleUrl) state.savedLaterUrls.add(saved.articleUrl);
      }
      await this.refresh();
    },

    async saveCurrentIfUnsaved() {
      const { article } = state.options.getCurrentReading?.() || {};
      if (article?.url && !state.savedLaterUrls.has(article.url)) {
        await window.readerApi.saveForLater(this.currentPayload());
        await this.refresh();
      }
    },

    rememberRecentArticle() {
      const { article } = state.options.getCurrentReading?.() || {};
      if (!article?.url || !window.readerApi?.touchRecent) return;
      window.readerApi.touchRecent(this.currentPayload())
        .then(() => this.refresh())
        .catch((error) => state.options.reportRuntimeError?.("recent_article_failed", error));
    },

    async open() {
      if (this.isOpen()) return;
      this.cancelOpen();
      await state.options.onPrepareView?.();
      const els = getElements();
      els.view?.classList.remove("hidden");
      els.button?.classList.add("active");
      await this.refresh();
    },

    setTab(tab) {
      const els = getElements();
      const next = tab === "recent" ? "recent" : "later";
      if (next !== state.shelfTab) this.cancelOpen();
      state.shelfTab = next;
      document.querySelectorAll("[data-shelf-tab]").forEach((button) => {
        const active = button.dataset.shelfTab === state.shelfTab;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      if (els.heading) els.heading.textContent = state.shelfTab === "recent" ? "最近阅读" : "稍后读";
      this.render();
    },

    render() {
      const els = getElements();
      if (!els.list) return;
      const items = state.shelfTab === "recent" ? state.shelf.recent : state.shelf.later;
      if (els.stats) {
        els.stats.textContent = state.shelfTab === "recent"
          ? `${items.length} 篇最近阅读`
          : `${items.length} 篇稍后读`;
      }
      if (!items.length) {
        els.list.innerHTML = state.shelfTab === "later"
          ? `<div class="empty-site-tree"><strong>还没有留下想读的文章。</strong><span>贴一个链接，或在阅读中存下来。</span></div>`
          : `<div class="empty-site-tree"><strong>还没有最近阅读。</strong></div>`;
        return;
      }
      els.list.innerHTML = items.map((item) => {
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
    },

    async handleAction(button) {
      const els = getElements();
      const url = button.dataset.shelfUrl;
      if (!url) return;
      if (button.dataset.shelfAction === "original") {
        await window.readerApi.openExternalArticle(url);
        return;
      }
      if (button.dataset.shelfAction === "remove") {
        const removed = await window.readerApi.removeShelfItem(state.shelfTab, url);
        if (state.shelfProblem?.url === url) state.shelfProblem = null;
        await this.refresh();
        if (removed) setFeedback("已从清单移除。知识库中的正文不变。");
        els.heading?.focus({ preventScroll: true });
        return;
      }
      await this.openQueueArticle(url);
    },

    cancelOpen() {
      state.shelfOpenGeneration += 1;
      state.shelfPendingUrl = "";
      state.shelfProblem = null;
      setFeedback();
    },

    async showCapturedLink(result) {
      this.setTab("later");
      await this.open();
      await this.refresh();
      setFeedback(result.created ? "链接已存好。" : "这篇已经在稍后读。");
      focusQueueItem(result.articleUrl);
    },

    setQueuedReading(reading = null) {
      state.queuedReading = reading;
      document.body.classList.toggle("is-queued-reading", Boolean(reading));
      const els = getElements();
      if (els.returnFromQueued) els.returnFromQueued.hidden = !reading;
      if (els.keepQueuedCopy) {
        els.keepQueuedCopy.hidden = !reading?.copyRevision;
        els.keepQueuedCopy.removeAttribute("aria-disabled");
        els.keepQueuedCopy.removeAttribute("aria-busy");
        els.keepQueuedCopy.textContent = "收进知识库";
      }
    },

    async keepCurrentQueueCopy() {
      const reading = state.queuedReading;
      const button = getElements().keepQueuedCopy;
      if (!reading?.copyRevision || reading.keeping || reading.kept || !state.options.isReaderVisible?.()) return;
      reading.keeping = true;
      button.setAttribute("aria-busy", "true");
      try {
        // A temporary search hit isn't where the reader stopped.
        const locator = state.options.isMainFindOpen?.() ? reading.originBeforeFind || null : queuePassageLocator();
        const result = await window.readerApi.keepQueueCopy(reading.url, reading.copyRevision, locator);
        if (state.queuedReading !== reading) return;
        if (!result?.id) {
          state.options.showToast?.("这份离线正文已变化，请重新打开后再保存。");
          return;
        }
        reading.kept = true;
        button.textContent = "已收进知识库";
        button.setAttribute("aria-disabled", "true");
        state.options.showToast?.(!result.created
          ? "这份正文已在知识库，重读位置未变。"
          : result.placeKept
            ? "正文和续读位置已收进知识库。"
            : "正文已收进知识库，未保存续读位置。");
        await state.options.refreshIssueNumber?.();
      } finally {
        reading.keeping = false;
        if (state.queuedReading === reading) button.removeAttribute("aria-busy");
      }
    },

    async returnToQueue(reading = state.queuedReading) {
      await window.ReaderProgressTracker?.stop();
      await this.open();
      if (reading?.tab) this.setTab(reading.tab);
      if (reading?.url) focusQueueItem(reading.url);
    },

    async openQueueArticle(url) {
      if (state.shelfPendingUrl === url || !this.isOpen()) return;
      const generation = ++state.shelfOpenGeneration;
      const reading = { url, tab: state.shelfTab };
      const current = () => generation === state.shelfOpenGeneration && this.isOpen();
      state.shelfPendingUrl = url;
      state.shelfProblem = null;
      setFeedback("正在打开这篇文章…");
      this.render();
      focusQueueItem(url);
      let result;
      try {
        result = await window.readerApi.openQueueItem(url, navigator.onLine === false);
      } catch {
        result = { reason: "unavailable" };
      }
      if (!current()) return;
      state.shelfPendingUrl = "";
      if (result?.archivedId) {
        state.options.prepareKnowledgeView?.();
        let opened = false;
        try {
          opened = await window.KnowledgeUI?.openArticleInRereader(result.archivedId, "", {
            backLabel: "← 稍后读", onBack: () => this.returnToQueue(reading)
          });
        } catch {}
        if (!opened && window.KnowledgeUI?.isOpen?.()) {
          await this.returnToQueue(reading);
          setFeedback("知识库中的正文暂时打不开。链接仍在清单里。");
        }
        return;
      }
      if (!result?.readerArticle) {
        state.shelfProblem = { url, reason: result?.reason || "unavailable" };
        setFeedback("没有打开正文。链接仍在清单里。");
        this.render();
        focusQueueItem(url, "retry");
        return;
      }
      await window.ReaderProgressTracker?.stop();
      if (!current()) return;
      state.options.dismissResumePrompt?.();
      this.setQueuedReading({ ...reading, copyRevision: result.copyRevision });
      state.options.setCurrentReading?.({
        site: result.site,
        article: result.article,
        source: "queued",
        readerArticle: result.readerArticle,
        marks: [],
        paywallDetection: null,
        bypassUrls: []
      });
      state.options.hideNextReadingNotice?.();
      state.options.renderCurrentReading?.();
      state.options.renderReaderArticle?.(result.readerArticle, result.resume);
      state.options.showReader?.();
      state.options.getReaderElements?.().readerModeView?.focus({ preventScroll: true });
      state.options.setStatus?.(result.offlineCopy ? "此篇已有离线正文。" : "正文可以阅读，暂未保存离线副本。");
    },

    async openSavedArticle(url) {
      await window.ReaderProgressTracker?.stop();
      state.options.dismissResumePrompt?.();
      state.options.setBusy?.(true);
      state.options.setStatus?.("正在打开保存的文章…");
      try {
        const result = await window.readerApi.openSavedArticle(url);
        if (!result || result.unavailable || !result.readerArticle) {
          state.failedShelfUrl = url;
          state.failedShelfKind = state.shelfTab;
          renderUnavailableArticle();
          state.options.showReader?.();
          state.options.setStatus?.("这篇暂时打不开");
          return;
        }
        this.setQueuedReading();
        state.options.setCurrentReading?.({
          site: result.site,
          article: result.article,
          source: result.article?.source || "",
          readerArticle: result.readerArticle,
          bypassUrls: []
        });
        state.options.renderCurrentReading?.();
        state.options.renderReaderArticle?.(result.readerArticle, result.resume);
        state.options.showReader?.();
        await this.refresh();
        await state.options.inspectPaywall?.();
      } finally {
        state.options.setBusy?.(false);
      }
    },

    async removeFailedArticle() {
      if (!state.failedShelfUrl) return;
      await window.readerApi.removeShelfItem(state.failedShelfKind || "later", state.failedShelfUrl);
      state.failedShelfUrl = "";
      await this.refresh();
      await this.open();
    }
  };

  window.ShelfUI = ShelfUI;
})();
