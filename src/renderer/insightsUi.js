(() => {
  const { escapeHtml, formatInsightsWords, formatRelativeRecallDate } = window.ReaderUtils;

  const state = {
    configured: false,
    options: {},
    elements: null,
    insights: null,
    recallIndex: 0,
    recallUpdating: false
  };

  function getElements() {
    if (!state.elements) {
      const $ = (id) => document.getElementById(id);
      state.elements = {
        view: $("insightsView"),
        button: $("insightsButton"),
        badge: $("insightsBadge"),
        streakPill: $("sidebarStreakPill"),
        streakText: $("sidebarStreakText"),
        subtitle: $("insightsSubtitle"),
        recallSectionMeta: $("recallSectionMeta"),
        recallCardSlot: $("recallCardSlot"),
        readingDnaContent: $("readingDnaContent")
      };
    }
    return state.elements;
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

    async openDnaCard() {
      const insights = state.insights || (await this.refresh());
      if (!insights) {
        state.options.showToast?.("暂时无法生成阅读基因卡。");
        return;
      }
      window.QuoteCardStudio?.openDnaCard?.(insights);
    },

    async refresh() {
      if (!window.readerApi?.getReadingInsights) return null;
      const els = getElements();
      if (this.isOpen() && !state.insights && els.recallCardSlot && els.readingDnaContent) {
        els.recallCardSlot.innerHTML = `<div class="insights-state-box" role="status">正在读取重温记录…</div>`;
        els.readingDnaContent.innerHTML = `<div class="insights-state-box" role="status">正在汇总本地阅读统计…</div>`;
      }
      try {
        const insights = await window.readerApi.getReadingInsights();
        if (!insights) throw new Error("未获取到阅读统计数据");
        state.insights = insights;
        this.updateSidebar(insights);
        if (this.isOpen()) this.render();
        return insights;
      } catch (error) {
        if (this.isOpen() && els.recallCardSlot && els.readingDnaContent) {
          els.recallCardSlot.innerHTML = `
            <div class="insights-state-box" role="alert">
              <span>未能加载今日重温：${escapeHtml(error.message || "未知错误")}</span>
              <button id="retryInsightsButton" class="ghost" type="button">重试</button>
            </div>
          `;
          els.readingDnaContent.innerHTML = `<div class="insights-state-box">暂时无法读取本地统计。</div>`;
        }
        return null;
      }
    },

    updateSidebar(insights) {
      if (!insights) return;
      const els = getElements();
      const due = Number(insights.recallSummary?.dueCount || 0);
      if (els.badge) {
        els.badge.textContent = String(due);
        els.badge.classList.toggle("hidden", due <= 0);
      }
      const streak = Number(insights.streak?.currentStreak || 0);
      const readToday = Boolean(insights.streak?.readToday);
      if (els.streakText) {
        els.streakText.textContent = streak > 0
          ? `连续 ${streak} 天`
          : "开启今日阅读";
      }
      if (els.streakPill) {
        els.streakPill.classList.toggle("is-active-today", readToday);
      }
    },

    async open() {
      state.options.onBeforeOpen?.();
      if (this.isOpen()) {
        await this.refresh();
        return;
      }
      await state.options.onPrepareView?.();
      const els = getElements();
      els.view?.classList.remove("hidden");
      els.button?.classList.add("active");
      state.recallIndex = 0;
      await this.refresh();
    },

    render() {
      const insights = state.insights;
      const els = getElements();
      if (!insights || !els.recallCardSlot || !els.readingDnaContent) return;

      const streak = insights.streak || { currentStreak: 0, longestStreak: 0, readToday: false, activeDaysTotal: 0 };
      const milestones = insights.milestones || { totalFinished: 0, totalMarks: 0, totalWords: 0, bookEquivalent: { label: "" } };
      const persona = insights.persona || { title: "新芽探索者", badge: "成长", description: "", traits: [] };
      const cards = Array.isArray(insights.recallCards) ? insights.recallCards : [];
      const summary = insights.recallSummary || { dueCount: 0, totalPoolCount: 0, reviewedTodayCount: 0 };

      if (els.subtitle) {
        els.subtitle.textContent = streak.currentStreak > 0
          ? `已连续阅读 ${streak.currentStreak} 天 · 累计沉淀 ${milestones.totalFinished} 篇文章与 ${milestones.totalMarks} 条金句`
          : "让读过的句子与想法，在恰当的时候再次回到眼前。";
      }

      if (els.recallSectionMeta) {
        els.recallSectionMeta.textContent = cards.length
          ? `待重温 ${summary.dueCount} 条 · 今日已复习 ${summary.reviewedTodayCount} 条`
          : summary.reviewedTodayCount > 0
            ? `今日已完成 ${summary.reviewedTodayCount} 条重温`
            : "间隔重复 · 100% 本地";
      }

      if (!cards.length) {
        const completedToday = summary.reviewedTodayCount > 0 || summary.totalPoolCount > 0;
        els.recallCardSlot.innerHTML = `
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
        els.recallCardSlot.innerHTML = `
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

      els.readingDnaContent.innerHTML = `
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
        const bar = els.readingDnaContent.querySelector(`[data-bar-index="${idx}"]`);
        if (bar) {
          const pct = Math.max(8, Math.round((Number(site.count || 0) / maxSiteCount) * 100));
          bar.style.width = `${pct}%`;
        }
      });
    },

    async handleRecallAction(button) {
      const els = getElements();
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
          this.updateSidebar(updated);
          if (this.isOpen()) this.render();
          if (!updated?.lastReview) {
            state.options.showToast?.("这条内容现在不需要重温。");
            return;
          }
          const days = updated.lastReview.schedule.intervalDays;
          state.options.showToast?.(action === "remembered" ? `已记住，${days} 天后可再次重温。` : "已安排 1 天后再次重温。");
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
            await this.open();
            if (this.isOpen()) {
              (els.recallCardSlot.querySelector('[data-recall-action="reread"]') || els.button)
                ?.focus({ preventScroll: true });
            }
          };
          const opened = await window.KnowledgeUI.openArticleInRereader(card.articleId, card.kind === "mark" ? card.quote : "", {
            onBack: returnToRecall, backLabel: "← 返回重温"
          });
          if (opened) return;
          if (window.KnowledgeUI.isOpen()) await returnToRecall();
        }
        state.options.showToast?.("这篇文章暂时没有可打开的本地正文。");
      }
    }
  };

  window.InsightsUI = InsightsUI;
})();
