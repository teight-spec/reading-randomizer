(() => {
  const { escapeHtml, formatRelativeRecallDate } = window.ReaderUtils;

  const INITIAL_FOOTPRINTS_LIMIT = 8;

  const state = {
    configured: false,
    options: {},
    elements: null,
    insights: null,
    range: "30d",
    footprintFilter: "engaged",
    footprintsExpanded: false,
    browseIndex: 0,
    tuckedIds: new Set(),
    recallUpdating: false
  };

  function getElements() {
    if (!state.elements) {
      const $ = (id) => document.getElementById(id);
      state.elements = {
        view: $("insightsView"),
        button: $("insightsButton"),
        subtitle: $("insightsSubtitle"),
        rangeHint: $("insightsRangeHint"),
        readingDnaContent: $("readingDnaContent"),
        footprintsSectionMeta: $("footprintsSectionMeta"),
        footprintsSlot: $("insightsFootprintsSlot"),
        recallSectionMeta: $("recallSectionMeta"),
        recallCardSlot: $("recallCardSlot")
      };
    }
    return state.elements;
  }

  function formatDuration(minutes = 0, ms = 0) {
    const mins = Number(minutes || 0);
    if (mins >= 60) {
      const hours = (mins / 60).toFixed(1).replace(/\.0$/, "");
      return `${hours} 小时`;
    }
    if (mins >= 1) return `${mins} 分钟`;
    const secs = Math.round(Number(ms || 0) / 1000);
    if (secs >= 15) return "不到 1 分钟";
    return "0 分钟";
  }

  function formatFootprintDate(value) {
    const ts = Date.parse(String(value || ""));
    if (!Number.isFinite(ts)) return "";
    const diffDays = Math.floor((Date.now() - ts) / 86_400_000);
    if (diffDays <= 0) return "今天";
    if (diffDays === 1) return "昨天";
    if (diffDays < 7) return `${diffDays} 天前`;
    const date = new Date(ts);
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return `${month} 月 ${day} 日`;
  }

  function formatFootprintDepth(item) {
    if (item.isArchived) return "已归档";
    const mins = Math.round(Number(item.activeMs || 0) / 60_000);
    if (mins >= 1) return `读了 ${mins} 分钟`;
    const secs = Math.round(Number(item.activeMs || 0) / 1000);
    if (secs >= 20) return `停留 ${secs} 秒`;
    if (Number(item.progressPercent || 0) >= 10) return `读到 ${Math.round(item.progressPercent)}%`;
    return "翻过";
  }

  function rangeLabel(range) {
    if (range === "7d") return "近 7 天";
    if (range === "30d") return "近 30 天";
    return "全部";
  }

  function getActivePeriod(insights) {
    const periods = insights?.periods || {};
    return periods[state.range] || periods["30d"] || periods.all || {
      articlesRead: Number(insights?.milestones?.totalFinished || 0),
      archivedCount: Number(insights?.milestones?.totalArchived || 0),
      marksCount: Number(insights?.milestones?.totalMarks || 0),
      activeReadingMs: Number(insights?.milestones?.totalReadingMinutes || 0) * 60_000,
      activeReadingMinutes: Number(insights?.milestones?.totalReadingMinutes || 0),
      activeDays: Number(insights?.streak?.activeDaysTotal || 0),
      uniqueSources: Array.isArray(insights?.topSites) ? insights.topSites.length : 0,
      topSources: Array.isArray(insights?.topSites) ? insights.topSites : [],
      folderDistribution: [],
      footprints: []
    };
  }

  function getVisibleBrowseCards(insights) {
    const dueCards = Array.isArray(insights?.recallCards) ? insights.recallCards : [];
    const allCards = Array.isArray(insights?.browseCards) && insights.browseCards.length
      ? insights.browseCards
      : dueCards;
    const ordered = [];
    const seen = new Set();
    for (const card of [...dueCards, ...allCards]) {
      if (!card?.cardId || seen.has(card.cardId)) continue;
      if (state.tuckedIds.has(card.cardId)) continue;
      seen.add(card.cardId);
      ordered.push(card);
    }
    return ordered;
  }

  function filterFootprints(footprints = []) {
    if (state.footprintFilter === "all") {
      return { items: footprints, fellBack: false };
    }
    const engaged = footprints.filter(
      (item) => item.isArchived || Number(item.activeMs || 0) >= 20_000 || Number(item.progressPercent || 0) >= 15
    );
    if (engaged.length) {
      return { items: engaged, fellBack: false };
    }
    return { items: footprints, fellBack: footprints.length > 0 };
  }

  function syncToggleButtons() {
    document.querySelectorAll("[data-insights-range]").forEach((btn) => {
      const active = btn.dataset.insightsRange === state.range;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-footprint-filter]").forEach((btn) => {
      const active = btn.dataset.footprintFilter === state.footprintFilter;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  const InsightsUI = {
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

    setRange(range) {
      if (!["7d", "30d", "all"].includes(range) || state.range === range) return;
      state.range = range;
      state.footprintsExpanded = false;
      syncToggleButtons();
      if (this.isOpen() && state.insights) this.render();
    },

    setFootprintFilter(filter) {
      if (!["engaged", "all"].includes(filter) || state.footprintFilter === filter) return;
      state.footprintFilter = filter;
      state.footprintsExpanded = false;
      syncToggleButtons();
      if (this.isOpen() && state.insights) this.renderFootprints();
    },

    toggleFootprintsExpanded() {
      state.footprintsExpanded = !state.footprintsExpanded;
      if (this.isOpen() && state.insights) this.renderFootprints();
    },

    async openDnaCard() {
      const insights = state.insights || (await this.refresh({ force: true }));
      if (!insights) {
        state.options.showToast?.("暂时无法导出回顾卡片。");
        return;
      }
      window.QuoteCardStudio?.openDnaCard?.(insights);
    },

    async refresh({ force = false } = {}) {
      if (!window.readerApi?.getReadingInsights) return null;
      // Silent by design: never fetch or update anything in the background while closed.
      if (!force && !this.isOpen()) return state.insights;
      const els = getElements();
      if (this.isOpen() && !state.insights && els.readingDnaContent) {
        els.readingDnaContent.innerHTML = `<div class="insights-state-box" role="status">正在整理本地阅读记录…</div>`;
        if (els.footprintsSlot) els.footprintsSlot.innerHTML = "";
        if (els.recallCardSlot) els.recallCardSlot.innerHTML = "";
      }
      try {
        const insights = await window.readerApi.getReadingInsights();
        if (!insights) throw new Error("未获取到本地阅读记录");
        state.insights = insights;
        if (
          state.range === "30d" &&
          Number(insights.periods?.["30d"]?.articlesRead || 0) === 0 &&
          Number(insights.periods?.all?.articlesRead || 0) > 0
        ) {
          state.range = "all";
        }
        if (this.isOpen()) this.render();
        return insights;
      } catch (error) {
        if (this.isOpen() && els.readingDnaContent) {
          els.readingDnaContent.innerHTML = `
            <div class="insights-state-box" role="alert">
              <span>未能读取阅读记录：${escapeHtml(error.message || "未知错误")}</span>
              <button id="retryInsightsButton" class="ghost" type="button">重试</button>
            </div>
          `;
        }
        return null;
      }
    },

    updateSidebar() {
      // Intentionally silent: no unread badges, counters, or streak nudges in the sidebar.
    },

    async open() {
      state.options.onBeforeOpen?.();
      if (this.isOpen()) {
        await this.refresh({ force: true });
        return;
      }
      await state.options.onPrepareView?.();
      const els = getElements();
      els.view?.classList.remove("hidden");
      els.button?.classList.add("active");
      state.browseIndex = 0;
      state.tuckedIds = new Set();
      state.footprintsExpanded = false;
      syncToggleButtons();
      await this.refresh({ force: true });
    },

    render() {
      const insights = state.insights;
      const els = getElements();
      if (!insights || !els.readingDnaContent) return;

      syncToggleButtons();
      const period = getActivePeriod(insights);
      const milestones = insights.milestones || {};
      const rhythm = insights.rhythm || { summary: "慢慢读，记录会安静地留在这里" };
      const heatmap = Array.isArray(insights.heatmap30d) ? insights.heatmap30d : [];
      const topSources = Array.isArray(period.topSources) ? period.topSources : [];
      const folders = Array.isArray(period.folderDistribution) ? period.folderDistribution : [];
      const maxSourceCount = Math.max(1, ...topSources.map((item) => Number(item.count || 0)));

      if (els.subtitle) {
        if (period.articlesRead > 0) {
          const durationText = formatDuration(period.activeReadingMinutes, period.activeReadingMs);
          els.subtitle.textContent = `${rangeLabel(state.range)}翻阅了 ${period.articlesRead} 篇文章，累计停留 ${durationText}。`;
        } else {
          els.subtitle.textContent = "静静收着你读过的文章、留下的句子与阅读脉络，不打扰，不提醒。";
        }
      }

      const topSourceLabel = topSources[0]?.name ? `常读 ${topSources[0].name}` : "跨来源漫游";
      const marksAndSavedSub = milestones.laterShelfCount > 0
        ? `归档 ${milestones.totalArchived || 0} 篇 · 稍后读 ${milestones.laterShelfCount} 篇`
        : `知识库已归档 ${milestones.totalArchived || 0} 篇`;

      els.readingDnaContent.innerHTML = `
        <div class="insights-overview-stack">
          <div class="dna-stats-grid">
            <div class="dna-stat-card">
              <span class="dna-stat-label">读过文章</span>
              <strong class="dna-stat-value">${period.articlesRead} 篇</strong>
              <span class="dna-stat-sub">${period.archivedCount > 0 ? `其中归档 ${period.archivedCount} 篇` : "本地静默记录"}</span>
            </div>
            <div class="dna-stat-card">
              <span class="dna-stat-label">停留时长</span>
              <strong class="dna-stat-value">${escapeHtml(formatDuration(period.activeReadingMinutes, period.activeReadingMs))}</strong>
              <span class="dna-stat-sub">横跨 ${period.activeDays || 0} 个阅读日</span>
            </div>
            <div class="dna-stat-card">
              <span class="dna-stat-label">读过来源</span>
              <strong class="dna-stat-value">${period.uniqueSources || 0} 个</strong>
              <span class="dna-stat-sub">${escapeHtml(topSourceLabel)}</span>
            </div>
            <div class="dna-stat-card">
              <span class="dna-stat-label">留下痕迹</span>
              <strong class="dna-stat-value">${milestones.totalMarks || 0} 条</strong>
              <span class="dna-stat-sub">${escapeHtml(marksAndSavedSub)}</span>
            </div>
          </div>

          <div class="dna-bottom-grid">
            <section class="dna-panel">
              <div class="dna-panel-head">
                <strong>兴趣脉络与常读来源</strong>
                <span>${topSources.length ? `${rangeLabel(state.range)} · 前 ${topSources.length} 个` : "读过几篇后呈现"}</span>
              </div>
              ${folders.length ? `
                <div class="topic-mix-block">
                  <div class="topic-mix-bar" aria-label="主题分布">
                    ${folders.map((folder, idx) => `<span class="topic-mix-segment" data-rank="${idx}" data-topic-index="${idx}" title="${escapeHtml(`${folder.name} · ${folder.count} 篇（${folder.share}%）`)}"></span>`).join("")}
                  </div>
                  <div class="topic-mix-legend">
                    ${folders.map((folder, idx) => `
                      <span class="topic-mix-item">
                        <i class="topic-mix-dot" data-rank="${idx}" aria-hidden="true"></i>
                        <span>${escapeHtml(folder.name)}</span>
                        <em>${folder.share}%</em>
                      </span>
                    `).join("")}
                  </div>
                </div>
              ` : ""}
              ${topSources.length ? `
                <div class="source-bars">
                  ${topSources.map((site, idx) => `
                    <div class="source-bar-row">
                      <div class="source-bar-meta">
                        <strong>${escapeHtml(site.name)}</strong>
                        <span>${site.count} 篇${site.activeMinutes > 0 ? ` · ${site.activeMinutes} 分钟` : ""}</span>
                      </div>
                      <div class="source-bar-track">
                        <span class="source-bar-fill" data-bar-index="${idx}"></span>
                      </div>
                    </div>
                  `).join("")}
                </div>
              ` : `<p class="rhythm-caption">这一时段还没有来源分布，慢慢读就会自然长出来。</p>`}
            </section>

            <section class="dna-panel">
              <div class="dna-panel-head">
                <strong>近 30 天阅读节律</strong>
                <span>${heatmap.filter((c) => c.count > 0).length} 天有翻阅</span>
              </div>
              <p class="rhythm-caption">${escapeHtml(rhythm.summary || "")}</p>
              <div class="heatmap-grid" aria-label="近 30 天阅读节律图">
                ${heatmap.map((cell) => {
                  const title = `${cell.date} · ${cell.count > 0 ? `${cell.count} 次翻阅` : "未翻阅"}`;
                  return `<div class="heatmap-cell" data-level="${Number(cell.level || 0)}" title="${escapeHtml(title)}"></div>`;
                }).join("")}
              </div>
              <div class="heatmap-legend">
                <span>少</span>
                <i class="heatmap-cell" data-level="0"></i>
                <i class="heatmap-cell" data-level="1"></i>
                <i class="heatmap-cell" data-level="2"></i>
                <i class="heatmap-cell" data-level="3"></i>
                <i class="heatmap-cell" data-level="4"></i>
                <span>多</span>
              </div>
            </section>
          </div>
        </div>
      `;

      folders.forEach((folder, idx) => {
        const seg = els.readingDnaContent.querySelector(`[data-topic-index="${idx}"]`);
        if (seg) seg.style.width = `${Math.max(4, Number(folder.share || 0))}%`;
      });

      topSources.forEach((site, idx) => {
        const bar = els.readingDnaContent.querySelector(`[data-bar-index="${idx}"]`);
        if (bar) {
          const pct = Math.max(8, Math.round((Number(site.count || 0) / maxSourceCount) * 100));
          bar.style.width = `${pct}%`;
        }
      });

      this.renderFootprints();
      this.renderBrowseCard();
    },

    renderFootprints() {
      const insights = state.insights;
      const els = getElements();
      if (!insights || !els.footprintsSlot) return;

      const period = getActivePeriod(insights);
      const rawFootprints = Array.isArray(period.footprints) ? period.footprints : [];
      const { items, fellBack } = filterFootprints(rawFootprints);

      if (els.footprintsSectionMeta) {
        if (!items.length) {
          els.footprintsSectionMeta.textContent = `${rangeLabel(state.range)}暂无阅读记录`;
        } else if (fellBack) {
          els.footprintsSectionMeta.textContent = `共 ${items.length} 篇（本时段暂无长时间停留记录，展示全部翻过）`;
        } else {
          els.footprintsSectionMeta.textContent = `${rangeLabel(state.range)} · 共 ${items.length} 篇`;
        }
      }

      if (!items.length) {
        els.footprintsSlot.innerHTML = `
          <div class="insights-quiet-empty">这一时段还没有留下阅读足迹，可以切到「全部记录」看看，或回去读一篇新的。</div>
        `;
        return;
      }

      const visible = state.footprintsExpanded ? items : items.slice(0, INITIAL_FOOTPRINTS_LIMIT);
      els.footprintsSlot.innerHTML = `
        <div class="footprint-list">
          ${visible.map((item) => {
            const dateLabel = formatFootprintDate(item.lastReadAt);
            const depthLabel = formatFootprintDepth(item);
            return `
              <article class="footprint-row">
                <div class="footprint-main">
                  <div class="footprint-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
                  <div class="footprint-meta">
                    <strong>${escapeHtml(item.siteName || item.siteDomain || "来源")}</strong>
                    ${item.folderName ? `<span class="footprint-folder-tag">${escapeHtml(item.folderName)}</span>` : ""}
                    ${item.isArchived ? `<span class="footprint-archived-tag">离线可重读</span>` : ""}
                    ${depthLabel && !item.isArchived ? `<span>· ${escapeHtml(depthLabel)}</span>` : ""}
                    ${dateLabel ? `<span>· ${escapeHtml(dateLabel)}</span>` : ""}
                  </div>
                </div>
                <div class="footprint-actions">
                  ${item.offlineReadable && item.articleId
                    ? `<button class="ghost" type="button" data-footprint-action="reread" data-article-id="${escapeHtml(String(item.articleId))}">离线重读</button>`
                    : `<button class="ghost" type="button" data-footprint-action="open" data-article-url="${escapeHtml(item.url)}">原文 ↗</button>`}
                </div>
              </article>
            `;
          }).join("")}
        </div>
        ${items.length > INITIAL_FOOTPRINTS_LIMIT ? `
          <div class="footprint-more-wrap">
            <button class="ghost footprint-more-btn" type="button" data-footprint-more="true">
              ${state.footprintsExpanded ? "收起列表" : `查看全部 ${items.length} 篇足迹`}
            </button>
          </div>
        ` : ""}
      `;
    },

    renderBrowseCard() {
      const insights = state.insights;
      const els = getElements();
      if (!insights || !els.recallCardSlot) return;

      const cards = getVisibleBrowseCards(insights);
      if (els.recallSectionMeta) {
        els.recallSectionMeta.textContent = cards.length
          ? `自愿翻阅 · 共 ${cards.length} 条摘录与归档`
          : "自愿翻阅 · 划线与归档";
      }

      if (!cards.length) {
        els.recallCardSlot.innerHTML = `
          <div class="insights-quiet-empty">阅读时划选喜欢的句子「留在原文里」或归档文章后，想看的时候可以随时来这里随便翻翻。</div>
        `;
        return;
      }

      const safeIdx = ((state.browseIndex % cards.length) + cards.length) % cards.length;
      state.browseIndex = safeIdx;
      const card = cards[safeIdx];
      const kindLabel = card.kind === "mark" ? "划线摘录" : "归档摘记";
      const relativeTime = formatRelativeRecallDate(card.createdAt);

      els.recallCardSlot.innerHTML = `
        <article class="recall-card" data-recall-card-id="${escapeHtml(card.cardId)}">
          <div class="recall-card-top">
            <div class="recall-badges">
              <span class="recall-pill">${kindLabel}</span>
              ${relativeTime ? `<span class="recall-pill subtle">${escapeHtml(relativeTime)}</span>` : ""}
            </div>
            <span class="recall-counter">${safeIdx + 1} / ${cards.length}</span>
          </div>
          <blockquote class="recall-quote">${escapeHtml(card.quote)}</blockquote>
          ${card.note ? `<p class="recall-note">${escapeHtml(card.note)}</p>` : ""}
          <div class="recall-meta">
            <strong>${escapeHtml(card.articleTitle || "已收藏文章")}</strong>
            ${card.siteTitle ? `<span>· ${escapeHtml(card.siteTitle)}</span>` : ""}
          </div>
          <div class="recall-actions">
            ${cards.length > 1
              ? `<button class="ghost" type="button" data-recall-action="next">换一条</button>`
              : ""}
            <button class="ghost" type="button" data-recall-action="remembered" data-card-id="${escapeHtml(card.cardId)}">先收起</button>
            <span class="recall-actions-spacer" aria-hidden="true"></span>
            <button class="ghost" type="button" data-recall-action="card" data-card-index="${safeIdx}">制金句卡</button>
            ${card.offlineReadable && card.articleId
              ? `<button class="ghost" type="button" data-recall-action="reread" data-card-index="${safeIdx}">离线重读</button>`
              : card.articleUrl
                ? `<button class="ghost" type="button" data-recall-action="source" data-card-index="${safeIdx}">原文 ↗</button>`
                : ""}
          </div>
        </article>
      `;
    },

    async handleFootprintAction(button) {
      const action = button.dataset.footprintAction;
      if (action === "open") {
        const url = button.dataset.articleUrl;
        if (url) return window.readerApi?.openExternalArticle?.(url);
        return;
      }
      if (action === "reread") {
        const articleId = Number(button.dataset.articleId);
        if (!Number.isInteger(articleId) || articleId <= 0) return;
        await this.openRereader(articleId, "");
      }
    },

    async openRereader(articleId, highlightQuote = "") {
      const els = getElements();
      if (articleId && window.KnowledgeUI?.openArticleInRereader) {
        const returnToInsights = async () => {
          await this.open();
          if (this.isOpen()) {
            (els.recallCardSlot?.querySelector('[data-recall-action="reread"]') || els.button)
              ?.focus({ preventScroll: true });
          }
        };
        const opened = await window.KnowledgeUI.openArticleInRereader(articleId, highlightQuote, {
          onBack: returnToInsights,
          backLabel: "← 返回回顾"
        });
        if (opened) return true;
        if (window.KnowledgeUI.isOpen()) await returnToInsights();
      }
      state.options.showToast?.("这篇文章暂时没有可打开的本地正文。");
      return false;
    },

    async handleRecallAction(button) {
      const action = button.dataset.recallAction;
      const cards = getVisibleBrowseCards(state.insights);

      if (action === "next") {
        if (cards.length > 1) {
          state.browseIndex = (state.browseIndex + 1) % cards.length;
          this.renderBrowseCard();
        }
        return;
      }

      if (action === "remembered") {
        const cardId = button.dataset.cardId;
        if (!cardId || state.recallUpdating) return;
        state.recallUpdating = true;
        button.disabled = true;
        try {
          state.tuckedIds.add(cardId);
          if (window.readerApi?.submitReviewFeedback) {
            const updated = await window.readerApi.submitReviewFeedback({ cardId, outcome: "remembered" });
            if (updated) state.insights = updated;
          }
          state.browseIndex = 0;
          if (this.isOpen()) this.renderBrowseCard();
          state.options.showToast?.("已先收起这条，以后仍可在知识库里找到。");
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
        if (card.articleId && card.offlineReadable) {
          await this.openRereader(card.articleId, card.kind === "mark" ? card.quote : "");
          return;
        }
        state.options.showToast?.("这篇文章暂时没有可打开的本地正文。");
      }
    }
  };

  window.InsightsUI = InsightsUI;
})();
