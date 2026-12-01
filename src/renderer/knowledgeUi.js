(() => {
  const state = { configured:false, categories:[], selectedId:null, article:null, searchTimer:null,
    listEpoch:0, selectionEpoch:0, opened:0, rows:[], before:null, more:false, filter:null, rereader:null };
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
        stats:$("knowledgeStats"), list:$("knowledgeList"), detail:$("knowledgeDetail"), local:$("knowledgeRereader"),
        back:$("closeRereader"), find:$("rereaderFind"), prev:$("rereaderPrev"), next:$("rereaderNext"),
        hits:$("rereaderHits"), locator:$("rereaderLocator"), source:$("rereaderSource"), title:$("rereaderTitle"), body:$("rereaderBody"), scroll:$("rereaderScroll")
      };
      const e = this.elements;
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
      e.find.addEventListener("input", () => this.updateHits(state.rereader?.find(e.find.value)));
      e.prev.addEventListener("click", () => this.updateHits(state.rereader?.step(-1)));
      e.next.addEventListener("click", () => this.updateHits(state.rereader?.step(1)));
      e.view.addEventListener("keydown", evt => {
        if (!state.rereader) return;
        if (evt.key === "Escape") { evt.preventDefault(); this.leaveLocal(); }
        else if ((evt.metaKey || evt.ctrlKey) && evt.key.toLowerCase()==="f") {
          evt.preventDefault(); e.find.focus(); e.find.select();
        } else if (evt.target===e.find && evt.key==="Enter") {
          evt.preventDefault(); this.updateHits(state.rereader.step(evt.shiftKey?-1:1));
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
    async openArticleInRereader(articleId, highlightQuery = "") {
      const targetId = Number(articleId);
      if (!Number.isSafeInteger(targetId) || targetId <= 0) return false;
      await this.open();
      await this.select(targetId);
      const a = state.article;
      if (!a || Number(a.id) !== targetId) return false;
      const text = await window.readerApi.getLibraryText(targetId);
      if (!text) {
        state.options?.setStatus?.("本地没有保存这篇的正文。");
        return false;
      }
      const e = this.elements;
      state.listScroll = e.list.scrollTop;
      e.source.textContent = [a.siteTitle || a.siteDomain, "本地存档"].filter(Boolean).join(" / ");
      e.title.textContent = a.title;
      e.locator.textContent = a.title;
      e.local.hidden = false;
      e.view.classList.add("is-rereading");
      state.rereader = window.LocalRereader.mount(e.body, text);
      e.find.value = String(highlightQuery || "").trim().slice(0, 60);
      e.scroll.scrollTop = 0;
      e.scroll.focus({ preventScroll: true });
      this.updateHits(state.rereader.find(e.find.value));
      return true;
    },
    invalidate() {
      ++state.listEpoch; ++state.selectionEpoch; state.more=false;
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
      e.stats.textContent=`已收录 ${stats.total} 篇 · 已分析 ${stats.analyzed} 篇 · 待分析 ${stats.pending} 篇`;
      this.drawList(); e.list.scrollTop=scroll;
      const id = rows.some(r=>r.id===preferred)?preferred:rows[0]?.id;
      if(id) await this.select(id);
      else {state.selectedId=null; this.renderEmptyDetail(Boolean(filter.query||filter.category||filter.status));}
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
      detail.innerHTML=renderDetail(article,state.categories); detail.scrollTop=0;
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
      if(button.dataset.knowledgeAction==="source") return window.readerApi.openExternalArticle(a.originalUrl);
      if(button.dataset.knowledgeAction==="retry") {
        await window.readerApi.retryKnowledgeAnalysis(a.id);
        if(epoch===state.selectionEpoch) { state.options?.setStatus?.("已重新加入分析队列。"); await this.refresh({keepPages:true}); }
      }
      if(button.dataset.knowledgeAction==="read") {
        button.disabled=true;
        try {
          const text=await window.readerApi.getLibraryText(a.id);
          if(epoch!==state.selectionEpoch) return;
          if(!text) { state.options?.setStatus?.("本地没有保存这篇的正文。"); return; }
          const e=this.elements; state.listScroll=e.list.scrollTop;
          e.source.textContent=[a.siteTitle||a.siteDomain, "本地存档"].filter(Boolean).join(" / "); e.title.textContent=a.title; e.locator.textContent=a.title;
          e.local.hidden=false; e.view.classList.add("is-rereading");
          state.rereader=window.LocalRereader.mount(e.body,text);
          e.find.value=state.filter?.query||""; e.scroll.scrollTop=0; e.scroll.focus({preventScroll:true});
          this.updateHits(state.rereader.find(e.find.value));
        } finally {if(button.isConnected) button.disabled=false;}
      }
    },
    updateHits(result) {
      if(!result) return;
      const e=this.elements;
      e.hits.textContent=e.find.value.trim()?(result.count?`${result.index} / ${result.count}`:"无匹配"):"";
      e.prev.disabled=e.next.disabled=result.count<2;
    },
    leaveLocal(focus = true) {
      if(!state.rereader) return;
      const e=this.elements; state.rereader=null; e.body.replaceChildren(); e.local.hidden=true; e.view.classList.remove("is-rereading");
      e.list.scrollTop=state.listScroll||0;
      if(focus) e.detail.querySelector('[data-knowledge-action="read"]')?.focus({preventScroll:true});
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

  function renderDetail(article, categories) {
    const canRetry = article.knowledgeStatus === "analysis_failed";
    return `
      <header class="knowledge-detail-head">
        <span class="eyebrow">${escapeHtml(article.siteTitle || article.siteDomain || "阅读记录")}</span>
        <h2>${escapeHtml(article.title)}</h2>
        <div class="knowledge-detail-meta">
          <span>${formatDate(article.completedAt)}</span>
          ${article.activeReadingMs>0 ? `<span>${formatDuration(article.activeReadingMs)}</span>` : ""}
          <span>阅读深度 ${Math.round(Number(article.maxScrollDepth || 0) * 100)}%</span>
        </div>
        <div class="button-row">
          ${article.offlineReadable ? '<button data-knowledge-action="read">阅读本地全文</button>' : ""}
          <button class="ghost" data-knowledge-action="source">前往原网站 ↗</button>
          ${canRetry ? '<button class="ghost" data-knowledge-action="retry">重新分析</button>' : ""}
        </div>
      </header>
      ${article.thesis ? `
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
      ` : `<div class="analysis-pending"><strong>${escapeHtml(article.contentLabel || statusLabel(article.knowledgeStatus))}</strong><span>${article.offlineReadable ? "本地正文已保存，无需等待分析即可阅读。" : "正文未保存。进度和原文入口仍保留，但不能离线阅读。"}</span></div>`}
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
    `;
  }

  function statusLabel(status) {
    return ({
      analyzed: "已分析",
      pending_analysis: "等待 AI 分析",
      analysis_failed: "分析失败",
      content_missing: "正文未保存"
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
