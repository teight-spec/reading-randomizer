(() => {
  const ACTIVE_TARGET_MS = 180_000;
  const SCROLL_TARGET = 0.9;
  const BOTTOM_DWELL_TARGET_MS = 5_000;
  const IDLE_TIMEOUT_MS = 180_000;
  const SAVE_INTERVAL_MS = 15_000;
  const TICK_INTERVAL_MS = 1_000;

  class ReadingProgressTracker {
    configure(options) {
      this.options = options;
      this.scrollElement = options.scrollElement;
      this.lastInteractionAt = Date.now();
      this.lastTickAt = Date.now();
      this.session = null;
      this.flushPromise = null;
      this.nextFlushPromise = null;
      this.scrollRaf = 0;
      this.bound = false;
      this.lookup = null;
      this.scrollHold = null;
      this.bind();
    }

    bind() {
      if (this.bound || !this.scrollElement) return;
      this.bound = true;
      this.scrollElement.addEventListener("scroll", () => {
        this.recordInteraction();
        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          if (this.scrollRaf) return;
          this.scrollRaf = window.requestAnimationFrame(() => {
            this.scrollRaf = 0;
            this.updateScrollDepth();
          });
        } else {
          this.updateScrollDepth();
        }
      }, { passive: true });
      for (const name of ["wheel", "touchmove", "pointerdown"]) {
        this.scrollElement.addEventListener(name, (event) => {
          if (event.isTrusted) this.recordScrollIntent();
        }, { passive: true });
      }
      document.addEventListener("keydown", (event) => {
        if (event.isTrusted && this.scrollElement.contains(event.target) &&
            ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
          this.recordScrollIntent();
        }
      });
      document.addEventListener("pointerdown", () => this.recordInteraction(), { passive: true });
      document.addEventListener("keydown", () => this.recordInteraction(), { passive: true });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") this.flush();
      });
      window.addEventListener("blur", () => this.flush());
      window.addEventListener("focus", () => this.recordInteraction());
      window.addEventListener("beforeunload", () => this.flush());
    }

    start() {
      const context = this.options?.getContext?.();
      if (!context?.articleUrl) return;
      if (this.session?.articleUrl === context.articleUrl) {
        this.updateScrollDepth();
        return;
      }
      if (this.session) this.stop();
      this.lookup = this.scrollHold = null;
      const timestamp = new Date().toISOString();
      this.session = {
        ...context,
        sessionId: (context.readingMode === "shelf" ? "shelf:" : "") + createSessionId(),
        startedAt: timestamp,
        activeMs: 0,
        maxScrollDepth: 0,
        bottomDwellMs: 0,
        reportedActiveMs: 0,
        reportedScrollDepth: 0,
        reportedBottomDwellMs: 0,
        currentScrollDepth: 0,
        lastSavedAt: Date.now(),
        targets: {
          activeMs: ACTIVE_TARGET_MS,
          scrollDepth: SCROLL_TARGET,
          bottomDwellMs: BOTTOM_DWELL_TARGET_MS
        },
        completed: false
      };
      this.lastInteractionAt = Date.now();
      this.lastTickAt = Date.now();
      this.updateScrollDepth();
      this.renderProgress();
      clearInterval(this.interval);
      this.interval = setInterval(() => this.tick(), TICK_INTERVAL_MS);
    }

    async stop() {
      this.drainPendingScroll();
      const session = this.session;
      const anchor = session ? this.progressAnchor() : null;
      clearInterval(this.interval);
      this.interval = null;
      this.session = null;
      if (!session) {
        if (!this.session) this.options?.onProgress?.(null);
        return null;
      }
      const pendingFlush = this.nextFlushPromise || this.flushPromise;
      if (pendingFlush) await pendingFlush.catch(() => null);
      const result = await this.flushSession(session, anchor);
      if (!this.session) this.options?.onProgress?.(null);
      return result;
    }

    tick() {
      if (!this.session) return;
      const now = Date.now();
      const elapsed = Math.max(0, Math.min(now - this.lastTickAt, 2_000));
      this.lastTickAt = now;
      this.updateScrollDepth();
      if (this.isActivelyReading(now)) {
        this.session.activeMs += elapsed;
        if (this.canCountScroll() && this.currentScrollDepth() >= SCROLL_TARGET) {
          this.session.bottomDwellMs += elapsed;
        }
      }
      this.renderProgress();
      const targets = this.session.targets;
      const completionCandidate =
        Math.max(this.session.activeMs, this.session.reportedActiveMs) >= targets.activeMs &&
        Math.max(this.session.maxScrollDepth, this.session.reportedScrollDepth) >= targets.scrollDepth &&
        Math.max(this.session.bottomDwellMs, this.session.reportedBottomDwellMs) >= targets.bottomDwellMs;
      if (
        (completionCandidate && !this.session.completed) ||
        now - this.session.lastSavedAt >= SAVE_INTERVAL_MS
      ) this.flush();
    }

    recordInteraction() {
      this.lastInteractionAt = Date.now();
    }

    isActivelyReading(now) {
      return Boolean(
        this.session && !this.lookup &&
        document.visibilityState === "visible" &&
        document.hasFocus() &&
        this.options?.isReaderVisible?.() &&
        now - this.lastInteractionAt <= IDLE_TIMEOUT_MS
      );
    }

    currentScrollDepth() {
      if (!this.scrollElement) return 0;
      const scrollHeight = Math.max(this.scrollElement.scrollHeight, 1);
      return Math.max(0, Math.min(1, (this.scrollElement.scrollTop + this.scrollElement.clientHeight) / scrollHeight));
    }

    updateScrollDepth() {
      if (!this.session || !this.canCountScroll()) return;
      const currentDepth = this.currentScrollDepth();
      this.session.currentScrollDepth = currentDepth;
      this.session.maxScrollDepth = Math.max(this.session.maxScrollDepth, currentDepth);
    }

    pauseForLookup(anchor) {
      if (!this.session || this.lookup) return;
      this.lookup = { anchor, sessionId: this.session.sessionId };
    }

    resumeAfterLookup(keep) {
      const lookup = this.lookup;
      this.lookup = null;
      if (!lookup || this.session?.sessionId !== lookup.sessionId) return;
      this.scrollHold = {
        top: this.scrollElement.scrollTop,
        anchor: keep ? this.options?.getAnchor?.() : lookup.anchor,
        intendedAt: null
      };
      this.lastTickAt = Date.now();
      this.recordInteraction();
      // A chosen location can resume here next time. Looking at a hit alone
      // never contributes to scroll progress, dwell, or the daily closeout.
      if (keep) void this.flush();
    }

    isLookingUp() { return Boolean(this.lookup); }

    recordScrollIntent() {
      if (!this.lookup && this.scrollHold) {
        this.scrollHold.intendedAt = Date.now();
        this.scrollHold.top = this.scrollElement.scrollTop;
      }
    }

    canCountScroll(explicit = false) {
      if (this.lookup) return false;
      if (this.scrollHold) {
        // Resize, paper changes, and native focus restoration also send
        // scroll events. They don't turn a lookup into completed reading.
        const recentIntent = this.scrollHold.intendedAt !== null && Date.now() - this.scrollHold.intendedAt < 1200;
        if (!recentIntent || Math.abs(this.scrollElement.scrollTop - this.scrollHold.top) <= 1) return explicit;
        this.scrollHold = null;
      }
      return true;
    }

    progressAnchor() {
      return this.lookup?.anchor || this.scrollHold?.anchor || this.options?.getAnchor?.() || null;
    }

    drainPendingScroll() {
      if (this.scrollRaf && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(this.scrollRaf);
        this.scrollRaf = 0;
      }
      this.updateScrollDepth();
    }

    getProgressSnapshot() {
      if (!this.session) return null;
      this.drainPendingScroll();
      const anchor = this.progressAnchor();
      return {
        sessionId: this.session.sessionId,
        articleUrl: this.session.articleUrl,
        articleTitle: this.session.articleTitle,
        siteId: this.session.siteId,
        siteTitle: this.session.siteTitle,
        siteDomain: this.session.siteDomain,
        startedAt: this.session.startedAt,
        activeMs: Math.round(this.session.activeMs || 0),
        maxScrollDepth: Number(this.session.maxScrollDepth || 0),
        bottomDwellMs: Math.round(this.session.bottomDwellMs || 0),
        progressPercent: Number(anchor?.progressPercent || Math.round((this.session.maxScrollDepth || 0) * 100)),
        anchor
      };
    }

    async flush() {
      if (!this.session) return null;
      this.drainPendingScroll();
      if (this.flushPromise) {
        if (!this.nextFlushPromise) {
          const current = this.flushPromise;
          this.nextFlushPromise = current.catch(() => null).then(() => {
            this.nextFlushPromise = null;
            return this.flush();
          });
        }
        return this.nextFlushPromise;
      }
      const snapshot = { ...this.session };
      const promise = this.flushSession(snapshot, this.progressAnchor());
      this.flushPromise = promise;
      try {
        return await promise;
      } finally {
        if (this.flushPromise === promise) this.flushPromise = null;
      }
    }

    async flushSession(session, anchor) {
      if (!session?.articleUrl || !window.readerApi?.saveReadingProgress) return null;
      try {
        const result = await window.readerApi.saveReadingProgress({
          sessionId: session.sessionId,
          articleUrl: session.articleUrl,
          articleTitle: session.articleTitle,
          siteId: session.siteId,
          siteTitle: session.siteTitle,
          siteDomain: session.siteDomain,
          startedAt: session.startedAt,
          activeMs: Math.round(session.activeMs),
          maxScrollDepth: session.maxScrollDepth,
          bottomDwellMs: Math.round(session.bottomDwellMs),
          progressPercent: Number(anchor?.progressPercent || 0),
          anchor
        });
        if (this.session?.sessionId === session.sessionId) {
          this.session.lastSavedAt = Date.now();
        }
        if (this.session?.sessionId === session.sessionId && result?.completed) {
          const firstNotification = !this.session.completed;
          this.session.completed = true;
          if (firstNotification && result.newlyCompleted) this.options?.onCompleted?.(result);
        }
        if (this.session?.sessionId === session.sessionId && result) {
          this.session.reportedActiveMs = Math.max(this.session.reportedActiveMs || 0, Number(result.activeMs || 0));
          this.session.reportedScrollDepth = Math.max(this.session.reportedScrollDepth || 0, Number(result.maxScrollDepth || 0));
          this.session.reportedBottomDwellMs = Math.max(
            this.session.reportedBottomDwellMs || 0,
            Number(result.bottomDwellMs || 0)
          );
          if (result.thresholds) {
            this.session.targets = {
              activeMs: Number(result.thresholds.activeMs || ACTIVE_TARGET_MS),
              scrollDepth: Number(result.thresholds.scrollDepth || SCROLL_TARGET),
              bottomDwellMs: Number(result.thresholds.bottomDwellMs || BOTTOM_DWELL_TARGET_MS)
            };
          }
          this.renderProgress();
        }
        return result;
      } catch (error) {
        this.options?.onError?.(error);
        return null;
      }
    }

    renderProgress() {
      if (!this.session) return;
      this.options?.onProgress?.({
        activeMs: Math.max(this.session.activeMs, this.session.reportedActiveMs || 0),
        maxScrollDepth: Math.max(this.session.maxScrollDepth, this.session.reportedScrollDepth || 0),
        currentScrollDepth: this.session.currentScrollDepth,
        bottomDwellMs: Math.max(this.session.bottomDwellMs, this.session.reportedBottomDwellMs || 0),
        completed: this.session.completed,
        targets: this.session.targets
      });
    }

    getDisplayPercent(progress) {
      const depth = Number(progress?.maxScrollDepth || 0);
      return Math.round(Math.max(0, Math.min(1, depth)) * 100);
    }

    resetScroll() {
      if (!this.scrollElement) return;
      if (typeof this.scrollElement.scrollTo === "function") {
        this.scrollElement.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }
      this.scrollElement.scrollTop = 0;
      this.scrollElement.scrollLeft = 0;
    }
  }

  function createSessionId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `reading-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  window.ReaderProgressTracker = new ReadingProgressTracker();
})();
