(() => {
  const {
    compactTitle,
    escapeHtml,
    faviconLabel,
    hostFromUrl,
    normalizeComparableUrl
  } = window.ReaderUtils;

  const FALLBACK_SITE_CATEGORIES = [
    "文学板块",
    "时尚板块",
    "时事与评论",
    "影音评论",
    "科技与文库",
    "博客与平台",
    "综合阅读"
  ];

  const state = {
    configured: false,
    options: {},
    elements: null,
    libraryTree: [],
    siteCategories: [],
    selectedLibraryFolder: "",
    editingCategorySiteId: "",
    mirrorConfigured: false,
    searchTimer: null
  };

  function subscriptionStatus(payload, result) {
    const outcome = result?.subscriptionOutcome;
    if (outcome === "website-added-feed-kept") {
      return "网站已添加到资料库。这个订阅已经在别的来源上，没有再次挂上。";
    }
    if (outcome === "existing-feed-kept") return "这个网站已经在资料库里，订阅没有再次挂上。";
    if (outcome === "already") return "这个订阅已经在资料库里。";
    if (outcome === "attached") return "订阅已加到已有来源。下一篇会从这些文章里挑一篇。";
    if (outcome === "added" && payload.feedUrl && !payload.url) {
      return "订阅已添加。下一篇会从这些文章里挑一篇。";
    }
    return "网站已添加到资料库。";
  }

  function cssEscape(value) {
    if (window.CSS?.escape) return window.CSS.escape(value);
    return String(value).replace(/["\\]/g, "\\$&");
  }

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
        siteCategorySuggestions: $("siteCategorySuggestions"),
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

  function renderLibrarySiteCategoryControl(site) {
    const categories = state.siteCategories.length
      ? state.siteCategories
      : FALLBACK_SITE_CATEGORIES;
    const options = categories.includes(site.folderName)
      ? categories
      : [...categories, site.folderName];

    if (state.editingCategorySiteId === site.id) {
      return `
        <div class="library-site-category-custom">
          <input
            class="library-site-category-input"
            type="text"
            maxlength="40"
            placeholder="输入新分类"
            aria-label="输入自定义分类名称"
            data-site-category-input
            data-site-id="${escapeHtml(site.id)}"
            value=""
          >
          <button class="ghost" type="button" data-site-action="save-custom-category" data-site-id="${escapeHtml(site.id)}">保存</button>
          <button class="ghost" type="button" data-site-action="cancel-custom-category" data-site-id="${escapeHtml(site.id)}">取消</button>
        </div>
      `;
    }

    return `
      <select
        class="library-site-category-select"
        aria-label="调整「${escapeHtml(compactTitle(site.title))}」的来源分类"
        title="点击自由调整此来源的分类"
        data-site-category-select
        data-site-id="${escapeHtml(site.id)}"
      >
        ${options.map((category) => `
          <option value="${escapeHtml(category)}" ${category === site.folderName ? "selected" : ""}>${escapeHtml(category)}</option>
        `).join("")}
        <option value="__custom__">+ 新建分类…</option>
      </select>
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
            <small>${articleSources.length ? `${articleSources.length} 个文章入口` : "自动发现文章"}</small>
          </span>
        </button>
        <div class="library-site-side">
          ${renderLibrarySiteCategoryControl(site)}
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
      state.editingCategorySiteId = "";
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
        const [tree, categories] = await Promise.all([
          window.readerApi.getSiteTree(),
          window.readerApi.listSiteCategories
            ? window.readerApi.listSiteCategories().catch(() => [])
            : Promise.resolve([])
        ]);
        state.libraryTree = Array.isArray(tree) ? tree : [];
        const merged = new Set([
          ...(Array.isArray(categories) && categories.length ? categories : FALLBACK_SITE_CATEGORIES),
          ...state.libraryTree.map((folder) => folder.name)
        ]);
        state.siteCategories = [...merged].filter(Boolean);
        const selectedFolderExists = state.libraryTree.some((folder) => folder.name === state.selectedLibraryFolder);
        if (state.selectedLibraryFolder && !selectedFolderExists) state.selectedLibraryFolder = "";
        if (els.siteCategorySuggestions) {
          els.siteCategorySuggestions.innerHTML = state.siteCategories
            .map((category) => `<option value="${escapeHtml(category)}"></option>`)
            .join("");
        }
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
      const previousScrollTop = els.siteTree.scrollTop;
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
      els.siteTree.scrollTop = previousScrollTop;
      if (state.editingCategorySiteId) {
        const input = els.siteTree.querySelector(`[data-site-category-input][data-site-id="${cssEscape(state.editingCategorySiteId)}"]`);
        if (input) {
          input.focus();
          input.select();
        }
      }
    },

    async handleCategorySelectChange(select) {
      const siteId = select.dataset.siteId;
      const nextCategory = String(select.value || "").trim();
      if (!siteId || !nextCategory) return;
      if (nextCategory === "__custom__") {
        state.editingCategorySiteId = siteId;
        this.renderLibraryView();
        return;
      }
      await this.updateSiteCategory(siteId, nextCategory);
    },

    async saveCustomCategory(siteId, rawValue) {
      const nextCategory = String(rawValue || "").trim();
      if (!nextCategory) {
        state.options.showToast?.("请输入分类名称。");
        return;
      }
      state.editingCategorySiteId = "";
      await this.updateSiteCategory(siteId, nextCategory);
    },

    async updateSiteCategory(siteId, folderPath) {
      const allSites = state.libraryTree.flatMap((folder) => folder.sites);
      const existing = allSites.find((item) => item.id === siteId);
      const updated = await window.readerApi.updateSite(siteId, { folderPath });
      const finalCategory = updated?.folderPath || folderPath;
      await this.refreshSites();
      const label = compactTitle(updated?.title || existing?.title || "该来源");
      (state.options.showToast || state.options.setStatus)?.(`已将「${label}」调整至「${finalCategory}」。`);
    },

    handleCategoryKeydown(event) {
      if (event.target?.dataset?.siteCategoryInput === undefined) return false;
      if (event.key === "Enter") {
        event.preventDefault();
        this.saveCustomCategory(event.target.dataset.siteId, event.target.value);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        state.editingCategorySiteId = "";
        this.renderLibraryView();
        return true;
      }
      return false;
    },

    async handleSiteAction(button) {
      const siteId = button.dataset.siteId;
      const action = button.dataset.siteAction;
      const els = getElements();
      if (action === "save-custom-category") {
        const input = els.siteTree?.querySelector(`[data-site-category-input][data-site-id="${cssEscape(siteId)}"]`);
        await this.saveCustomCategory(siteId, input?.value || "");
        return;
      }
      if (action === "cancel-custom-category") {
        state.editingCategorySiteId = "";
        this.renderLibraryView();
        return;
      }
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
      const payload = {
        folderPath: els.siteFolderInput.value.trim(),
        title: els.siteTitleInput.value.trim(),
        url: els.siteUrlInput.value.trim(),
        feedUrl: els.siteFeedInput.value.trim()
      };
      let result;
      try {
        result = await window.readerApi.addSite(payload);
      } catch (error) {
        if (String(error?.message || "").includes("这个订阅地址解析不出文章，订阅没有添加。")) {
          state.options.setStatus?.("这个订阅地址解析不出文章，订阅没有添加。");
          return;
        }
        throw error;
      }
      els.siteFolderInput.value = "";
      els.siteTitleInput.value = "";
      els.siteUrlInput.value = "";
      els.siteFeedInput.value = "";
      await this.refreshSites();
      state.options.setStatus?.(subscriptionStatus(payload, result));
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
      if (action === "up" || action === "down") {
        const sorted = [...sources].sort((a, b) => Number(a.priority || 0) - Number(b.priority || 0));
        const index = sorted.findIndex((item) => item.id === sourceId);
        const swapWith = action === "up" ? index - 1 : index + 1;
        if (index >= 0 && swapWith >= 0 && swapWith < sorted.length) {
          const reordered = [...sorted];
          [reordered[index], reordered[swapWith]] = [reordered[swapWith], reordered[index]];
          for (let i = 0; i < reordered.length; i += 1) {
            const desired = i + 1;
            if (Number(reordered[i].priority) !== desired) {
              await window.readerApi.updateBypassSource(reordered[i].id, { priority: desired });
            }
          }
        }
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
