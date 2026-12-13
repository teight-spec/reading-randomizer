(() => {
  const state = { configured:false, categories:[], selectedId:null, article:null, searchTimer:null,
    listEpoch:0, selectionEpoch:0, opened:0, rows:[], before:null, more:false, filter:null, rereader:null, placeTracker:null, placeTail:Promise.resolve(), latest:null, latestLoad:0, localLaunch:0 };
  const PAGE_SIZE = 40;
  const ui = {
    configure(options = {}) {
      state.options = options;
      if (state.configured) return;
      state.configured = true;
      const $ = id => document.getElementById(id);
      this.elements = {
        view:$("knowledgeView"), reader:$("readerModeView"), button:$("knowledgeButton"), closeButton:$("closeKnowledgeButton"),
        search:$("knowledgeSearchInput"), category:$("knowledgeCategoryFilter"), status:$("knowledgeStatusFilter"),
        stats:$("knowledgeStats"), continue:$("knowledgeContinue"), list:$("knowledgeList"), detail:$("knowledgeDetail"), local:$("knowledgeRereader"),
        back:$("closeRereader"), locator:$("rereaderLocator"), source:$("rereaderSource"), title:$("rereaderTitle"), body:$("rereaderBody"), scroll:$("rereaderScroll")
      };
      const e = this.elements;
      this.find = window.DocumentFind.configure({
        slot: $("rereaderFindSlot"), toggle: $("rereaderFindToggle"), scroll: e.scroll, plainText: true,
        active: () => this.isOpen() && !e.local.hidden && Boolean(state.rereader),
        capture: () => state.rereader?.capture(e.scroll),
        restore: offset => state.rereader?.restore(e.scroll, offset || 0),
        onStart: () => state.placeTracker?.pause(),
        onStop: keep => state.placeTracker?.resume(keep)
      });
      e.closeButton.addEventListener("click", () => this.close());
      e.search.addEventListener("input", () => {
        // Retire old work now, not only when the debounce timer fires.
        this.invalidate(); clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => this.run(() => this.refresh()),180);
      });
      for (const input of [e.category,e.status]) input.addEventListener("change", () => {
        clearTimeout(state.searchTimer); this.run(() => this.refresh());
      });
      e.list.addEventListener("click", event => {
        if (event.target.closest("[data-library-retry]")) return this.run(() => this.refresh());
        if (event.target.closest("[data-knowledge-next]")) return this.run(() => this.loadMore());
        const row = event.target.closest("[data-knowledge-id]");
        if (row) this.run(() => this.select(Number(row.dataset.knowledgeId)));
      });
      e.detail.addEventListener("submit", event => { event.preventDefault(); this.run(() => this.saveMetadata(event)); });
      e.detail.addEventListener("click", event => this.run(() => this.handleDetailClick(event)));
      e.back.addEventListener("click", () => this.leaveLocal());
      e.continue.addEventListener("click", () => this.run(() => this.launchLatest()));
      e.view.addEventListener("keydown", evt => {
        if (state.rereader && evt.key === "Escape" && !evt.defaultPrevented && !evt.isComposing) {
          evt.preventDefault();
          this.leaveLocal();
        }
      });
    },
    isOpen() { return Boolean(this.elements && !this.elements.view.classList.contains("hidden")); },
    async open() {
      const open = ++state.opened;
      state.options?.onOpen?.();
      this.elements.reader.classList.add("hidden"); this.elements.view.classList.remove("hidden"); this.elements.button.classList.add("active");
      if (!state.categories.length) {
        const categories = await window.readerApi.listKnowledgeCategories();
        if (open !== state.opened) return;
        state.categories = categories;
        this.elements.category.innerHTML = '<option value="">全部分类</option>' + categories.map(c =>
          `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.name)}</option>`).join("");
      }
      await this.refresh();
    },
    close() {
      ++state.opened; this.invalidate(); clearTimeout(state.searchTimer); this.leaveLocal(false);
      this.elements.view.classList.add("hidden"); this.elements.reader.classList.remove("hidden"); this.elements.button.classList.remove("active");
      state.options?.onClose?.();
    },
    async openArticleInRereader(articleId, highlightQuery = "", { onBack, backLabel } = {}) {
      const targetId = Number(articleId);
      if (!Number.isSafeInteger(targetId) || targetId <= 0) return false;
      const opening = this.open();
      const open = state.opened;
      await opening;
      if (open !== state.opened || !this.isOpen()) return false;
      await this.select(targetId);
      const article = state.article;
      if (open !== state.opened || article?.id !== targetId) return false;
      const query = String(highlightQuery || "").trim().slice(0, 120);
      const opener = this.elements.detail.querySelector("[data-reread-actions] button") || this.elements.closeButton;
      return this.openLocal(article, query ? "read" : article.hasRereadPlace ? "continue" : "start", opener, {
        query, onBack, backLabel
      });
    },
    invalidate() {
      ++state.listEpoch; ++state.selectionEpoch; ++state.localLaunch; state.more=false;
      this.elements.continue.hidden = true;
      state.before=null; state.article=null;
    },
    async refresh({ keepPages = false } = {}) {
      const e=this.elements, desired=keepPages?Math.max(state.rows.length,PAGE_SIZE):PAGE_SIZE;
      const scroll=keepPages?e.list.scrollTop:0, preferred=state.selectedId;
      this.invalidate(); this.leaveLocal(false);
      const epoch=state.listEpoch, filter={query:e.search.value.trim(),category:e.category.value,status:e.status.value,limit:PAGE_SIZE};
      state.filter=filter;
      let rows, before, stats;
      try {
        const [first, counts] = await Promise.all([window.readerApi.listLibraryPage(filter), window.readerApi.getKnowledgeStats()]);
        if (epoch !== state.listEpoch) return;
        rows = [...first.articles]; before = first.before; stats = counts;
        while (before && rows.length < desired) {
          const page = await window.readerApi.listLibraryPage({ ...filter, before });
          if (epoch !== state.listEpoch) return;
          rows.push(...page.articles); before = page.before;
        }
      } catch (error) {
        if (epoch !== state.listEpoch) return;
        state.rows = []; state.before = null; state.selectedId = null;
        e.list.innerHTML = '<div class="knowledge-empty" role="status"><strong>暂时读不到知识库</strong><button class="ghost" data-library-retry>重试</button></div>';
        e.detail.replaceChildren();
        throw error;
      }
      state.rows=rows; state.before=before;
      e.stats.textContent = `已收录 ${stats.total} 篇 · 已分析 ${stats.analyzed} 篇 · 待分析 ${stats.pending} 篇`
        + (stats.localImports ? ` · 本地导入 ${stats.localImports} 篇` : "");
      this.drawList(); e.list.scrollTop=scroll;
      this.loadLatest(epoch);
      const id = rows.some(r=>r.id===preferred)?preferred:rows[0]?.id;
      if(id) await this.select(id);
      else {state.selectedId=null; this.renderEmptyDetail(Boolean(filter.query||filter.category||filter.status));}
    },
    loadLatest(epoch = state.listEpoch) {
      const filter = state.filter;
      if (!filter || filter.query || filter.category || filter.status) return;
      const load = ++state.latestLoad;
      this.run(async () => {
        const latest = await window.readerApi.getLatestReread();
        if (load !== state.latestLoad || epoch !== state.listEpoch || !this.isOpen()) return;
        state.latest = latest;
        const button = this.elements.continue;
        button.hidden = !latest;
        button.querySelector("strong").textContent = latest?.title || "";
      });
    },
    async launchLatest() {
      const latest = state.latest, launch = ++state.localLaunch;
      if (!latest) return;
      const article = await window.readerApi.getLibraryOverview(latest.id);
      if (launch !== state.localLaunch || !this.isOpen()) return;
      if (article) await this.openLocal(article, "continue", this.elements.continue);
      else this.loadLatest();
    },
    drawList() {
      const filtered=Boolean(state.filter?.query||state.filter?.category||state.filter?.status);
      this.elements.list.innerHTML=state.rows.length ? state.rows.map(r=>renderListItem(r,r.id===state.selectedId,state.filter?.query)).join("") :
        `<div class="knowledge-empty"><strong>${filtered?"没有匹配的文章":"还没有已读文章"}</strong></div>`;
      if(state.before) this.elements.list.insertAdjacentHTML("beforeend", '<button class="ghost knowledge-more" data-knowledge-next>加载较早的文章</button>');
    },
    async loadMore() {
      if(!state.before || state.more) return;
      const epoch=state.listEpoch, button=this.elements.list.querySelector("[data-knowledge-next]");
      state.more=true; if(button) button.disabled=true;
      try {
        const page=await window.readerApi.listLibraryPage({...state.filter,before:state.before});
        if(epoch!==state.listEpoch) return;
        const scroll=this.elements.list.scrollTop;
        state.rows.push(...page.articles); state.before=page.before; this.drawList(); this.elements.list.scrollTop=scroll;
        if(page.articles[0]) this.elements.list.querySelector(`[data-knowledge-id="${page.articles[0].id}"]`)?.focus({preventScroll:true});
      } finally { if(epoch===state.listEpoch){state.more=false; if(button?.isConnected) button.disabled=false;} }
    },
    async select(articleId) {
      const epoch=++state.selectionEpoch, list=state.listEpoch;
      ++state.localLaunch;
      state.selectedId=articleId; state.article=null;
      this.elements.list.querySelectorAll("[data-knowledge-id]").forEach(row=>{
        const current=Number(row.dataset.knowledgeId)===articleId;
        row.classList.toggle("active",current); if(current) row.setAttribute("aria-current","true"); else row.removeAttribute("aria-current");
      });
      const detail=this.elements.detail;
      detail.innerHTML='<div class="knowledge-empty" role="status">正在打开…</div>';
      let article;
      try { article = await window.readerApi.getLibraryOverview(articleId); }
      catch (error) {
        if (epoch !== state.selectionEpoch || list !== state.listEpoch) return;
        detail.innerHTML = '<div class="knowledge-empty" role="status"><strong>这篇资料暂时打不开</strong><button class="ghost" data-overview-retry>重试</button></div>';
        throw error;
      }
      if(epoch!==state.selectionEpoch||list!==state.listEpoch) return;
      if(!article){this.renderEmptyDetail(true); return;}
      state.article=article;
      detail.innerHTML=renderDetail(article,state.categories,this.hasBodyMatch(articleId)); detail.scrollTop=0;
    },
    async saveMetadata(event) {
      const target=event.target, id=Number(target.dataset.articleId);
      if(target.id!=="knowledgeMetadataForm" || !id || id!==state.article?.id) return;
      const list=state.listEpoch, form=new FormData(target);
      await window.readerApi.updateKnowledgeArticle(id,{categorySlug:form.get("categorySlug"),tags:String(form.get("tags")||"").split(/[,，]/)});
      if(list===state.listEpoch && id===state.article?.id) {
        state.options?.setStatus?.("分类和标签已保存。"); await this.refresh({keepPages:true});
      }
    },
    async handleDetailClick(event) {
      if (event.target.closest("[data-overview-retry]") && state.selectedId) return this.select(state.selectedId);
      const button=event.target.closest("button[data-knowledge-action]"), a=state.article;
      if(!button || !a) return;
      const epoch=state.selectionEpoch;
      if (button.dataset.knowledgeAction === "source" && a.originalUrl) return window.readerApi.openExternalArticle(a.originalUrl);
      if (button.dataset.knowledgeAction === "configure-ai") {
        state.options?.onOpenAiSettings?.(button);
        return;
      }
      if (a.knowledgeStatus === "local_only") {
        const action = button.dataset.knowledgeAction;
        const confirmation = this.elements.detail.querySelector("[data-local-remove-confirmation]");
        if (action === "remove-local") {
          confirmation.hidden = false;
          confirmation.querySelector("button").focus();
          return;
        }
        if (action === "cancel-remove-local") {
          confirmation.hidden = true;
          this.elements.detail.querySelector('[data-knowledge-action="remove-local"]').focus();
          return;
        }
        if (action === "confirm-remove-local") {
          const removed = await window.readerApi.removeLocalArticle(a.id);
          if (epoch === state.selectionEpoch && removed) {
            state.options?.setStatus?.("已移除这篇本地副本。");
            await this.refresh({keepPages:true});
          }
          return;
        }
      }
      if(button.dataset.knowledgeAction==="retry") {
        await window.readerApi.retryKnowledgeAnalysis(a.id);
        if(epoch===state.selectionEpoch) { state.options?.setStatus?.("已重新加入分析队列。"); await this.refresh({keepPages:true}); }
      }
      if (["read","continue","start"].includes(button.dataset.knowledgeAction)) {
        await this.openLocal(a, button.dataset.knowledgeAction, button);
      }
    },
    hasBodyMatch(id) { return Boolean(state.rows.find(row => row.id === id)?.bodyExcerpt); },
    async openLocal(article, action, opener, { query, onBack, backLabel = "← 知识库" } = {}) {
      const launch = ++state.localLaunch;
      opener.disabled = true;
      try {
        await state.placeTail;
        if (launch !== state.localLaunch || !this.isOpen()) return;
        const saved = await window.readerApi.openSavedReread(article.id);
        if (launch !== state.localLaunch || !this.isOpen()) return;
        if (!saved?.text) {
          state.options?.setStatus?.("本地没有保存这篇的正文。");
          return;
        }
        const e = this.elements;
        state.listScroll = e.list.scrollTop;
        state.localReturn = opener;
        state.localOnBack = onBack;
        e.back.textContent = backLabel;
        state.localArticleId = article.id;
        e.source.textContent = [article.siteTitle || article.siteDomain, "本地存档"].filter(Boolean).join(" / ");
        e.title.textContent = e.locator.textContent = article.title;
        e.local.hidden = false;
        e.view.classList.add("is-rereading");
        const reader = state.rereader = window.LocalRereader.mount(e.body, saved.text);
        const bodyQuery = this.hasBodyMatch(article.id) ? state.filter?.query : "";
        const lookup = action === "read" ? (query ?? bodyQuery ?? "").trim() : "";
        this.find.setBody(e.body);
        e.scroll.scrollTop = 0;
        e.scroll.focus({preventScroll:true});
        if (action === "continue" || (lookup && saved.savedOffset)) {
          if (saved.savedOffset) reader.restore(e.scroll, saved.savedOffset);
          else state.options?.setStatus?.("此处的正文已变更，从开头打开。");
        }
        state.placeTracker = window.LocalRereader.trackPlace({
          scroll: e.scroll,
          initial: saved.savedOffset,
          readOffset: () => reader.capture(e.scroll),
          save: (offset) => window.readerApi.saveRereadPlace(article.id, { revision:saved.revision, offset }),
          onError: () => {
            if (launch === state.localLaunch) state.options?.setStatus?.("阅读位置暂时没保存，正文仍可阅读。");
          }
        });
        if (lookup) this.find.open(lookup, { fromStart: true, focus: false });
        return true;
      } finally { if (opener.isConnected) opener.disabled = false; }
    },
    flushPlace() {
      return state.placeTracker?.flush() || state.placeTail;
    },
    leaveLocal(focus = true) {
      if (!state.rereader) return;
      const e = this.elements, opener = state.localReturn, id = state.localArticleId, onBack = state.localOnBack;
      const epoch = ++state.localLaunch;
      this.find.setBody(null);
      state.placeTail = state.placeTracker?.dispose() || state.placeTail;
      state.placeTracker = state.rereader = state.localReturn = state.localOnBack = null;
      e.body.replaceChildren(); e.local.hidden = true; e.view.classList.remove("is-rereading");
      e.list.scrollTop = state.listScroll || 0;
      if (focus && onBack) {
        this.close();
        this.run(onBack);
        return;
      }
      if (focus) opener?.focus({preventScroll:true});
      this.run(async () => {
        await state.placeTail;
        if (epoch !== state.localLaunch || !this.isOpen()) return;
        this.loadLatest();
        if (state.article?.id !== id) return;
        const overview = await window.readerApi.getLibraryOverview(id);
        const actions = e.detail.querySelector("[data-reread-actions]");
        if (epoch !== state.localLaunch || !overview || !actions) return;
        if (overview.hasRereadPlace === state.article.hasRereadPlace) return;
        const refocus = actions.contains(document.activeElement);
        state.article = overview;
        actions.innerHTML = renderActions(overview, this.hasBodyMatch(id));
        if (refocus) actions.querySelector("button")?.focus({preventScroll:true});
      });
    },
    renderEmptyDetail(filtered) {
      const el=this.elements.detail; el.innerHTML='<div class="knowledge-empty"><strong></strong><span></span></div>';
      el.querySelector("strong").textContent=filtered?"没有可显示的资料":window.KnowledgeCopy?.emptyTitle||"完成的阅读会出现在这里。";
      el.querySelector("span").textContent=filtered?"换个关键词或调整筛选条件。":window.KnowledgeCopy?.emptyBody||"";
    },
    async run(task) {
      try {return await task();} catch(error) {
        state.options?.setStatus?.(`知识库操作失败：${error.message}`);
        window.readerRuntimeReporter?.report?.("knowledge_ui_failed",error,{},()=>({})); return null;
      }
    }
  };
  function matchedExcerpt(excerpt, query) {
    const text=String(excerpt||""), key=String(query||"").trim();
    const start=key ? window.LocalRereader.fold(text).indexOf(window.LocalRereader.fold(key)) : -1;
    if(start<0) return escapeHtml(text);
    return escapeHtml(text.slice(0,start)) + "<mark>" + escapeHtml(text.slice(start,start+key.length))
      + "</mark>" + escapeHtml(text.slice(start+key.length));
  }

  function renderListItem(article, active, query) {
    return `
      <button class="knowledge-row ${active ? "active" : ""}" data-knowledge-id="${article.id}" ${active ? 'aria-current="true"' : ""}>
        <span class="knowledge-row-top">
          <strong>${escapeHtml(article.title)}</strong>
          <em>${escapeHtml(statusLabel(article.knowledgeStatus))}</em>
        </span>
        <span class="knowledge-row-meta">${escapeHtml(article.categoryName || "未分类")} · ${escapeHtml(article.siteTitle || article.siteDomain || "未知来源")}</span>
        ${article.bodyExcerpt ? `<span class="knowledge-match"><b>正文</b>${matchedExcerpt(article.bodyExcerpt,query)}</span>` : article.thesis ? `<span class="knowledge-row-summary">${escapeHtml(article.thesis)}</span>` : ""}
        ${article.tags.length ? `<span class="knowledge-tag-line">${article.tags.map((tag) => `<i>${escapeHtml(tag)}</i>`).join("")}</span>` : ""}
      </button>
    `;
  }

  function renderActions(article, matched) {
    let actions = "";
    if (article.offlineReadable) {
      if (article.hasRereadPlace && !matched) {
        actions = '<button data-knowledge-action="continue">继续离线阅读</button><button class="ghost" data-knowledge-action="start">从头读</button>';
      } else {
        actions = '<button data-knowledge-action="read">阅读本地全文</button>';
        if (article.hasRereadPlace) actions += '<button class="ghost" data-knowledge-action="continue">上次位置</button>';
      }
    }
    if (article.originalUrl) actions += '<button class="ghost" data-knowledge-action="source">打开出处链接 ↗</button>';
    if (article.knowledgeStatus === "analysis_failed") actions += '<button class="ghost" data-knowledge-action="retry">重新分析</button>';
    return actions;
  }

  function renderDetail(article, categories, matched) {
    const local = article.knowledgeStatus === "local_only";
    return `
      <header class="knowledge-detail-head">
        <span class="eyebrow">${escapeHtml(article.siteTitle || article.siteDomain || "阅读记录")}</span>
        <h2>${escapeHtml(article.title)}</h2>
        <div class="knowledge-detail-meta">
          <span>${local ? "收录于 " : ""}${formatDate(article.completedAt)}</span>
          ${article.activeReadingMs>0 ? `<span>${formatDuration(article.activeReadingMs)}</span>` : ""}
          ${local ? "" : `<span>阅读深度 ${Math.round(Number(article.maxScrollDepth || 0) * 100)}%</span>`}
        </div>
        <div class="button-row" data-reread-actions>${renderActions(article, matched)}</div>
      </header>
      ${local ? '<section class="local-file-note"><strong>仅本机正文</strong><p>你手动收录的副本，不会进入 AI 分析队列。</p></section>' : article.thesis ? `
        <section class="knowledge-summary-card">
          <span class="eyebrow">核心主旨</span>
          <p class="knowledge-thesis">${escapeHtml(article.thesis)}</p>
        </section>
        <section class="knowledge-detail-section">
          <h3>核心观点</h3>
          <ul>${article.keyPoints.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
        </section>
        ${article.evidence.length ? `<section class="knowledge-detail-section"><h3>关键事实与论据</h3><ul>${article.evidence.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : ""}
        <section class="knowledge-detail-section">
          <h3>为什么值得记住</h3>
          <p>${escapeHtml(article.whyItMatters)}</p>
        </section>
        ${article.entities.length ? `<section class="knowledge-detail-section"><h3>涉及对象</h3><p>${article.entities.map(escapeHtml).join(" · ")}</p></section>` : ""}
      ` : renderPendingAnalysisCard(article)}
      <form id="knowledgeMetadataForm" class="knowledge-metadata-form" data-article-id="${article.id}">
        <label>分类
          <select name="categorySlug">
            <option value="">未分类</option>
            ${categories.map((category) => `<option value="${escapeHtml(category.slug)}" ${category.slug === article.categorySlug ? "selected" : ""}>${escapeHtml(category.name)}</option>`).join("")}
          </select>
        </label>
        <label>标签
          <input name="tags" value="${escapeHtml(article.tags.join(", "))}" placeholder="人工智能、媒体、公共政策">
        </label>
        <button type="submit">保存</button>
      </form>
      ${local ? `<div class="local-file-actions">
        <button class="ghost" data-knowledge-action="remove-local">移除本地副本…</button>
        <div data-local-remove-confirmation hidden>
          <p>将从本机知识库移除这篇文章及其续读位置，不会修改原文件或网站。</p>
          <div class="button-row">
            <button class="ghost" data-knowledge-action="cancel-remove-local">保留</button>
            <button data-knowledge-action="confirm-remove-local">确认移除</button>
          </div>
        </div>
      </div>` : ""}
    `;
  }

  function renderPendingAnalysisCard(article) {
    const heading = escapeHtml(article.contentLabel || statusLabel(article.knowledgeStatus));
    if (!article.offlineReadable) {
      return `<div class="analysis-pending"><strong>${heading}</strong><span>正文未保存。进度和原文入口仍保留，但不能离线阅读。</span></div>`;
    }
    if (article.knowledgeStatus === "analysis_failed") {
      return `
        <div class="analysis-pending">
          <strong>${heading}</strong>
          <span>本地正文已保存，可随时离线阅读；上次 AI 摘要未完成，可点击上方“重新分析”或检查 Groq 密钥配置。</span>
          <div class="analysis-pending-actions">
            <button type="button" class="ghost" data-knowledge-action="configure-ai">检查 AI 配置…</button>
          </div>
        </div>
      `;
    }
    return `
      <div class="analysis-pending">
        <strong>${heading}</strong>
        <span>本地正文已保存，无需等待分析即可阅读；配置 Groq 密钥后将自动生成核心主旨与观点摘要。</span>
        <div class="analysis-pending-actions">
          <button type="button" class="ghost" data-knowledge-action="configure-ai">配置 AI 摘要…</button>
        </div>
      </div>
    `;
  }

  function statusLabel(status) {
    return ({
      analyzed: "已分析",
      pending_analysis: "等待 AI 分析",
      analysis_failed: "分析失败",
      content_missing: "正文未保存",
      local_only: "本地导入"
    })[status] || status || "已收录";
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN");
  }

  function formatDuration(ms) {
    const minutes = Math.max(1, Math.round(Number(ms || 0) / 60_000));
    return `有效阅读 ${minutes} 分钟`;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  window.KnowledgeUI = ui;
})();
