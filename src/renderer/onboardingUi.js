(() => {
  const { escapeHtml } = window.ReaderUtils;

  const state = {
    configured: false,
    options: {},
    elements: null,
    onboarding: null,
    step: 1,
    mode: "first-run",
    selectedFolderPaths: new Set(),
    selectedPackIds: new Set()
  };

  function getElements() {
    if (!state.elements) {
      const $ = (id) => document.getElementById(id);
      state.elements = {
        view: $("onboardingView"),
        stepWelcome: $("onboardingStepWelcome"),
        stepFolders: $("onboardingStepFolders"),
        stepPacks: $("onboardingStepPacks"),
        foldersEyebrow: $("onboardingFoldersEyebrow"),
        foldersTitle: $("onboardingFoldersTitle"),
        foldersCancelButton: $("onboardingFoldersCancelButton"),
        foldersNextButton: $("onboardingFoldersNextButton"),
        finishButton: $("onboardingFinishButton"),
        folderTree: $("bookmarkFolderTree"),
        folderHint: $("bookmarkFolderHint"),
        folderSummary: $("bookmarkFolderSummary"),
        packList: $("sourcePackList"),
        readerModeView: $("readerModeView")
      };
    }
    return state.elements;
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
    const els = getElements();
    if (!els.folderSummary || !window.OnboardingSelection?.summarizeFolderSelection) return;
    const summary = window.OnboardingSelection.summarizeFolderSelection(
      state.onboarding?.folders || [],
      [...state.selectedFolderPaths]
    );
    els.folderSummary.textContent = window.OnboardingSelection.formatFolderSummary(summary);
  }

  function renderFolders() {
    const els = getElements();
    if (!els.folderTree) return;
    const folders = state.onboarding?.folders || [];
    els.folderTree.innerHTML = folders.length
      ? renderFolderNodes(folders)
      : "";
    updateFolderSummary();
  }

  function renderPacks() {
    const els = getElements();
    if (!els.packList) return;
    const packs = state.onboarding?.packs || [];
    els.packList.innerHTML = packs.map((pack) => {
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
    const els = getElements();
    if (!els.finishButton) return;
    const selected = state.selectedFolderPaths.size > 0 || state.selectedPackIds.size > 0;
    els.finishButton.textContent = selected ? "完成，读第一篇" : "以后再说";
  }

  const OnboardingUI = {
    configure(options = {}) {
      state.options = options;
      state.configured = true;
      getElements();
    },

    isOpen() {
      const els = getElements();
      return Boolean(els.view && !els.view.classList.contains("hidden"));
    },

    hideView() {
      getElements().view?.classList.add("hidden");
    },

    hide() {
      const els = getElements();
      els.view?.classList.add("hidden");
      els.readerModeView?.classList.remove("hidden");
    },

    show(onboarding, mode) {
      const els = getElements();
      state.options.onPrepareShow?.();
      state.onboarding = onboarding;
      state.mode = mode;
      const saved = Array.isArray(onboarding?.selectedBookmarkFolders) ? onboarding.selectedBookmarkFolders : [];
      const defaults = window.OnboardingSelection?.defaultSelectedFolderPaths?.(onboarding?.folders || []) || [];
      state.selectedFolderPaths = new Set(saved.length ? saved : defaults);
      state.selectedPackIds = new Set();
      els.view?.classList.remove("hidden");
      renderFolders();
      renderPacks();
      if (els.folderHint) {
        const showHint = onboarding?.chromeAvailable === false;
        els.folderHint.textContent = showHint
          ? "没找到 Chrome 书签，可以直接用下一步的推荐来源。"
          : "";
        els.folderHint.classList.toggle("hidden", !showHint);
      }
      const settingsMode = mode === "settings";
      els.foldersEyebrow?.classList.toggle("hidden", settingsMode);
      if (els.foldersTitle) {
        els.foldersTitle.textContent = settingsMode ? "导入书签" : "选择书签文件夹";
      }
      els.foldersCancelButton?.classList.toggle("hidden", !settingsMode);
      els.stepFolders?.querySelector("[data-onboarding-back]")?.classList.toggle("hidden", settingsMode);
      if (els.foldersNextButton) {
        els.foldersNextButton.textContent = settingsMode ? "导入所选文件夹" : "下一步";
      }
      this.setStep(mode === "settings" ? 2 : 1);
      updateFinishButton();
    },

    setStep(step) {
      const els = getElements();
      state.step = step;
      els.stepWelcome?.classList.toggle("hidden", step !== 1);
      els.stepFolders?.classList.toggle("hidden", step !== 2);
      els.stepPacks?.classList.toggle("hidden", step !== 3 || state.mode === "settings");
    },

    handleInputChange(input) {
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
    },

    async chooseWelcomeBookmarks() {
      const folders = await window.readerApi.getBookmarkFolders();
      this.show({ ...state.onboarding, ...folders }, "first-run");
      this.setStep(2);
    },

    async importChromeSites() {
      const [onboarding, folders] = await Promise.all([
        window.readerApi.getOnboardingState(), window.readerApi.getBookmarkFolders()
      ]);
      this.show({ ...onboarding, ...folders }, "settings");
    },

    async advanceFromFolderStep() {
      if (state.mode === "settings") {
        await this.importSelectedFolders();
        return;
      }
      this.setStep(3);
      updateFinishButton();
    },

    async importSelectedFolders() {
      state.options.setStatus?.("正在导入来源…");
      const result = await window.readerApi.applyOnboarding({
        folderPaths: [...state.selectedFolderPaths],
        packIds: []
      });
      this.hide();
      await state.options.refreshSites?.();
      state.options.setStatus?.(`已添加 ${result.added} 个来源，跳过 ${result.duplicates} 个重复链接。`);
    },

    async finish() {
      const selected = state.selectedFolderPaths.size > 0 || state.selectedPackIds.size > 0;
      if (!selected) {
        await window.readerApi.completeOnboarding();
        this.hide();
        state.options.renderEmptyLibrary?.("还没有阅读来源，请添加网站或导入书签。");
        return;
      }
      state.options.setStatus?.("正在导入来源…");
      const result = await window.readerApi.applyOnboarding({
        folderPaths: [...state.selectedFolderPaths],
        packIds: [...state.selectedPackIds]
      });
      this.hide();
      await state.options.refreshSites?.();
      await state.options.startReadingLoop?.();
      if (state.options.hasReaderArticle?.()) state.options.showToast?.(`已添加 ${result.added} 个来源`);
    },

    async skip() {
      await window.readerApi.completeOnboarding();
      this.hide();
      state.options.renderEmptyLibrary?.("还没有阅读来源，请添加网站或导入书签。");
    }
  };

  window.OnboardingUI = OnboardingUI;
})();
