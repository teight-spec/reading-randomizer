(() => {
  const {
    compactTitle,
    escapeHtml,
    faviconLabel,
    hostFromUrl,
    normalizeComparableUrl
  } = window.ReaderUtils;

  const state = {
    configured: false,
    options: {},
    elements: null,
    libraryTree: [],
    selectedLibraryFolder: "",
    mirrorConfigured: false,
    searchTimer: null
  };

  function getElements() {
    if (!state.elements) {
      const $ = (id) => document.getElementById(id);
      state.elements = {
        view: $("libraryView"),
        button: $("libraryButton"),
        stats: $("libraryStats"),
        categories: $("libraryCategories"),
        sectionTitle: $("librarySectionTitle"),
        searchInput: $("searchInput"),
        siteTree: $("siteTree"),
        siteFolderInput: $("siteFolderInput"),
        siteTitleInput: $("siteTitleInput"),
        siteUrlInput: $("siteUrlInput"),
        siteFeedInput: $("siteFeedInput"),
        bypassList: $("bypassList"),
        bypassNameInput: $("bypassNameInput"),
        bypassTemplateInput: $("bypassTemplateInput")
      };
    }
    return state.elements;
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
    const { site: currentSite, article: currentArticle, articleSource: currentArticleSource } =
      state.options.getCurrentReading?.() || {};
    const isActive = site.id === currentSite?.id;
    const activeSource = normalizeComparableUrl(currentArticleSource || "");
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
        ${isActive && currentArticle ? `
          <div class="library-now-reading">
            <span>当前文章</span>
            <strong>${escapeHtml(currentArticle.title || "当前文章")}</strong>
          </div>
        ` : ""}
      </article>
    `;
  }

  function renderBypassItem(source) {
    return `
      <div class="list-item">
        <div class="list-item-title">${escapeHtml(source.priority)}. ${escapeHtml(source.name)}</div>
        <div class="list-item-meta">${escapeHtml(source.template)}<br>${source.enabled ? "已启用" : "已停用"}</div>
        <div class="button-row">
          <button class="ghost" data-bypass-action="toggle" data-source-id="${escapeHtml(source.id)}">${source.enabled ? "停用" : "启用"}</button>
          <button class="ghost" data-bypass-action="up" data-source-id="${escapeHtml(source.id)}">上移</button>
          <button class="ghost" data-bypass-action="down" data-source-id="${escapeHtml(source.id)}">下移</button>
          <button class="ghost" data-bypass-action="delete" data-source-id="${escapeHtml(source.id)}">删除</button>
        </div>
      </div>
    `;
  }

  const LibrarySourcesUI = {
    configure(options = {}) {
      state.options = options;
      const els = getElements();
      if (!state.configured && els.searchInput) {
        els.searchInput.addEventListener("input", () => {
          clearTimeout(state.searchTimer);
          state.searchTimer = setTimeout(() => this.renderLibraryView(), 120);
        });
      }
      state.configured = true;
    },

    isOpen() {
      const els = getElements();
      return Boolean(els.view && !els.view.classList.contains("hidden"));
    },

    isMirrorConfigured() {
      return state.mirrorConfigured;
    },

    hide() {
      const els = getElements();
      els.view?.classList.add("hidden");
      els.button?.classList.remove("active");
    },

    selectFolder(folderName) {
      state.selectedLibraryFolder = folderName;
      this.renderLibraryView();
    },

    async open() {
      if (this.isOpen()) return;
      await state.options.onPrepareView?.();
      const els = getElements();
      els.view?.classList.remove("hidden");
      els.button?.classList.add("active");
      await this.refreshSites();
    },

    async refreshSites() {
      const els = getElements();
      try {
        state.libraryTree = await window.readerApi.getSiteTree();
        const selectedFolderExists = state.libraryTree.some((folder) => folder.name === state.selectedLibraryFolder);
        if (state.selectedLibraryFolder && !selectedFolderExists) state.selectedLibraryFolder = "";
        this.renderLibraryView();
      } catch (error) {
        if (els.stats) els.stats.textContent = "未能加载来源列表。";
        if (els.siteTree) {
          els.siteTree.innerHTML = `
            <div class="insights-state-box" role="alert">
              <span>加载来源失败：${escapeHtml(error.message || "未知错误")}</span>
              <button id="retryLibraryButton" class="ghost" type="button">重试</button>
            </div>
          `;
        }
        state.options.setStatus?.(`加载来源失败：${error.message}`);
      }
    },

    renderLibraryView() {
      const els = getElements();
      if (!els.siteTree || !els.categories) return;
      const query = (els.searchInput?.value || "").trim().toLowerCase();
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

      if (els.stats) els.stats.textContent = `${state.libraryTree.length} 个分类 · ${allSites.length} 个来源`;
      if (els.sectionTitle) {
        els.sectionTitle.textContent = query
          ? `搜索结果 · ${visibleSites.length}`
          : `${state.selectedLibraryFolder || "全部来源"} · ${visibleSites.length}`;
      }
      els.categories.innerHTML = [
        renderLibraryCategory("", "全部来源", allSites.length),
        ...state.libraryTree.map((folder) => renderLibraryCategory(folder.name, folder.name, folder.sites.length))
      ].join("");
      els.siteTree.innerHTML = visibleSites.length
        ? visibleSites.map((site) => renderLibrarySiteItem(site)).join("")
        : renderEmptySiteTree(query);
    },

    async handleSiteAction(button) {
      const siteId = button.dataset.siteId;
      const action = button.dataset.siteAction;
      if (action === "read") {
        await state.options.loadSiteReading?.(siteId);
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
      await this.refreshSites();
    },

    async handleSourceAction(button) {
      if (button.dataset.sourceAction === "delete") {
        if (!window.confirm("确定移除这个文章入口吗？")) return;
        await window.readerApi.deleteArticleSource(button.dataset.siteId, button.dataset.sourceUrl);
        await this.refreshSites();
      }
    },

    async addSite(event) {
      event.preventDefault();
      const els = getElements();
      await window.readerApi.addSite({
        folderPath: els.siteFolderInput.value,
        title: els.siteTitleInput.value,
        url: els.siteUrlInput.value,
        feedUrl: els.siteFeedInput.value
      });
      els.siteFolderInput.value = "";
      els.siteTitleInput.value = "";
      els.siteUrlInput.value = "";
      els.siteFeedInput.value = "";
      await this.refreshSites();
      state.options.setStatus?.("网站已添加到资料库。");
    },

    async refreshBypassSources() {
      const els = getElements();
      try {
        const sources = await window.readerApi.listBypassSources();
        state.mirrorConfigured = sources.some((source) => source.enabled);
        if (els.bypassList) {
          els.bypassList.innerHTML = sources
            .map((source) => renderBypassItem(source))
            .join("");
        }
      } catch (error) {
        state.options.setStatus?.(`加载镜像来源失败：${error.message}`);
      }
    },

    async handleBypassAction(button) {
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
      await this.refreshBypassSources();
    },

    async addBypassSource(event) {
      event.preventDefault();
      const els = getElements();
      await window.readerApi.addBypassSource({
        name: els.bypassNameInput.value,
        template: els.bypassTemplateInput.value
      });
      els.bypassNameInput.value = "";
      els.bypassTemplateInput.value = "";
      await this.refreshBypassSources();
    }
  };

  window.LibrarySourcesUI = LibrarySourcesUI;
})();
