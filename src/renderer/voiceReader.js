(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.VoiceReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const PLAYBACK_RATES = [0.85, 1.0, 1.25, 1.5, 1.8];
  const PREFERRED_ZH_VOICES = ["tingting", "sinji", "meijia", "yating", "siri", "xiaoxiao", "zh-cn"];
  const PREFERRED_EN_VOICES = ["samantha", "daniel", "alex", "karen", "moira", "ava", "allison", "siri", "en-us"];

  function detectTextLanguage(text = "") {
    const normalized = String(text || "").trim();
    if (!normalized) return "zh-CN";
    const kanaCount = (normalized.match(/[\u3040-\u30ff]/g) || []).length;
    if (kanaCount >= 2 || kanaCount / Math.max(normalized.length, 1) >= 0.05) return "ja-JP";
    const cjkCount = (normalized.match(/[\u3400-\u9fff]/g) || []).length;
    const ratio = cjkCount / Math.max(normalized.length, 1);
    if (ratio >= 0.12) return "zh-CN";
    if (/[àâçéèêëîïôùûüÿœæ]/i.test(normalized) && /\b(le|la|les|des|une|dans|pour|avec|est|sont|mais|nous|vous)\b/i.test(normalized)) {
      return "fr-FR";
    }
    return "en-US";
  }

  function pickBestVoice(voices = [], lang = "zh-CN") {
    // Web Speech voices may be remote. A preference score is not a privacy
    // boundary; never pass article text to a remote or unspecified voice.
    const list = Array.isArray(voices) ? voices.filter(voice => voice?.localService === true) : [];
    if (!list.length) return null;
    const lowerLang = String(lang || "").toLowerCase();
    const prefix = lowerLang.split("-")[0] || "en";
    const isZh = prefix === "zh";
    const preferred = isZh ? PREFERRED_ZH_VOICES : PREFERRED_EN_VOICES;

    const matching = list.filter((v) => String(v?.lang || "").toLowerCase().startsWith(prefix));
    if (!matching.length) return null;

    const scoreVoice = (voice) => {
      const name = String(voice?.name || "").toLowerCase();
      const vLang = String(voice?.lang || "").toLowerCase();
      let score = 0;
      if (isZh && (vLang === "zh-cn" || vLang === "zh_cn")) score += 15;
      if (!isZh && (vLang === "en-us" || vLang === "en_us")) score += 12;
      if (/enhanced|premium|natural|neural|siri/.test(name)) score += 18;
      for (let i = 0; i < preferred.length; i += 1) {
        if (name.includes(preferred[i])) {
          score += 30 - i * 2;
          break;
        }
      }
      if (voice?.default) score += 4;
      return score;
    };

    return [...matching].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] || matching[0];
  }

  function estimateSpeechSeconds(text = "", rate = 1.0) {
    const normalized = String(text || "").trim();
    if (!normalized) return 0;
    const safeRate = Math.max(0.5, Math.min(2.5, Number(rate) || 1.0));
    const cjkChars = (normalized.match(/[\u3400-\u9fff]/g) || []).length;
    const latinWords = normalized.replace(/[\u3400-\u9fff]/g, " ").split(/\s+/).filter(Boolean).length;
    // Natural spoken pace: ~255 CJK chars/min, ~160 English words/min
    const baseSeconds = (cjkChars / 255) * 60 + (latinWords / 160) * 60;
    return Math.max(1, baseSeconds / safeRate);
  }

  function estimateRemainingMinutes(paragraphs = [], currentIndex = 0, rate = 1.0) {
    const items = Array.isArray(paragraphs) ? paragraphs : [];
    const start = Math.max(0, Math.min(items.length, Number(currentIndex) || 0));
    let totalSeconds = 0;
    for (let i = start; i < items.length; i += 1) {
      const text = typeof items[i] === "string" ? items[i] : items[i]?.text || "";
      totalSeconds += estimateSpeechSeconds(text, rate);
    }
    if (totalSeconds <= 0) return 0;
    return Math.max(1, Math.round(totalSeconds / 60));
  }

  function formatVoiceProgress(currentIndex, total, remainingMinutes) {
    if (!total) return "暂无可朗读段落";
    const humanIndex = Math.min(total, Math.max(1, Number(currentIndex) + 1));
    const mins = Math.max(1, Number(remainingMinutes) || 1);
    return `第 ${humanIndex} / ${total} 段 · 约剩 ${mins} 分钟`;
  }

  function extractReadableParagraphs(articleElement) {
    if (!articleElement || typeof articleElement.querySelectorAll !== "function") return [];
    const selector = "h1, h2, h3, p, blockquote, li";
    const rawNodes = [...articleElement.querySelectorAll(selector)];
    const selected = [];

    for (const node of rawNodes) {
      if (node.closest?.(".article-eyebrow, .reader-meta, .reader-notice, .empty-state, .article-skeleton")) {
        continue;
      }
      // Skip outer blockquote/li if it already contains child p/li/blockquote elements that will be read individually.
      if ((node.tagName === "BLOCKQUOTE" || node.tagName === "LI") && node.querySelector?.("p, blockquote, li")) {
        continue;
      }
      const text = String(node.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length < 2) continue;
      selected.push({
        index: selected.length,
        element: node,
        text,
        lang: detectTextLanguage(text)
      });
    }
    return selected;
  }

  const runtime = {
    configured: false,
    options: {},
    elements: {},
    paragraphs: [],
    currentIndex: 0,
    rateIndex: 1, // 1.0x
    playing: false,
    paused: false,
    generation: 0,
    activeElement: null
  };

  function getSynth() {
    if (typeof window === "undefined") return null;
    if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== "function") return null;
    return window.speechSynthesis;
  }

  function configure(options = {}) {
    runtime.options = options;
    if (runtime.configured || typeof document === "undefined") return;
    runtime.configured = true;

    const $ = (id) => document.getElementById(id);
    runtime.elements = {
      toggleBtn: $("listenButton"),
      bar: $("voicePlayerBar"),
      playPauseBtn: $("voicePlayPauseButton"),
      prevBtn: $("voicePrevButton"),
      nextBtn: $("voiceNextButton"),
      rateBtn: $("voiceRateButton"),
      progressText: $("voiceProgressText"),
      closeBtn: $("voiceCloseButton")
    };

    try {
      const savedRate = Number(window.localStorage?.getItem("suiyue.voiceRate"));
      const idx = PLAYBACK_RATES.indexOf(savedRate);
      if (idx >= 0) runtime.rateIndex = idx;
    } catch {
      // Ignore storage errors.
    }

    const e = runtime.elements;
    e.playPauseBtn?.addEventListener("click", () => togglePlayPause());
    e.prevBtn?.addEventListener("click", () => stepParagraph(-1));
    e.nextBtn?.addEventListener("click", () => stepParagraph(1));
    e.rateBtn?.addEventListener("click", () => cycleRate());
    e.closeBtn?.addEventListener("click", () => stop());

    window.addEventListener("beforeunload", () => {
      stop({ silent: true });
    });
    try { getSynth()?.getVoices?.(); } catch { /* warm up voices */ }
    updateUi();
  }

  function currentRate() {
    return PLAYBACK_RATES[runtime.rateIndex] || 1.0;
  }

  function notify(message) {
    runtime.options?.onStatus?.(message);
  }

  function clearHighlight() {
    if (runtime.activeElement) {
      runtime.activeElement.classList.remove("is-speaking-paragraph");
      runtime.activeElement = null;
    }
  }

  function highlightCurrent() {
    clearHighlight();
    const item = runtime.paragraphs[runtime.currentIndex];
    if (!item?.element) return;
    runtime.activeElement = item.element;
    item.element.classList.add("is-speaking-paragraph");
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    item.element.scrollIntoView?.({ behavior: reduceMotion ? "instant" : "smooth", block: "center" });
  }

  function speakCurrent() {
    const synth = getSynth();
    if (!synth) {
      stop({ silent: true });
      notify("当前系统环境暂不支持本地语音朗读。");
      return false;
    }
    const item = runtime.paragraphs[runtime.currentIndex];
    if (!item) {
      stop({ silent: true });
      notify("已朗读完毕。");
      return false;
    }

    let voices = [];
    try { voices = synth.getVoices?.() || []; } catch { /* no available voices */ }
    if (!voices.length && typeof synth.addEventListener === "function" && !runtime.awaitedVoices) {
      runtime.awaitedVoices = true;
      const onVoices = () => {
        synth.removeEventListener("voiceschanged", onVoices);
        if (runtime.paragraphs.length) speakCurrent();
      };
      synth.addEventListener("voiceschanged", onVoices);
      setTimeout(() => {
        synth.removeEventListener("voiceschanged", onVoices);
      }, 800);
      return false;
    }
    const voice = pickBestVoice(voices, item.lang);
    if (!voice) {
      stop({ silent: true });
      notify("未找到适合此段的本地语音。可在系统语音设置中安装后再试。");
      return false;
    }
    const gen = ++runtime.generation;
    try { synth.cancel(); } catch { /* previous playback already stopped */ }
    runtime.playing = true;
    runtime.paused = false;
    highlightCurrent();
    updateUi();

    try {
      const utterance = new window.SpeechSynthesisUtterance(item.text);
      utterance.lang = item.lang;
      utterance.rate = currentRate();
      utterance.voice = voice;
      utterance.onend = () => {
        if (gen !== runtime.generation || !runtime.playing || runtime.paused) return;
        if (runtime.currentIndex + 1 < runtime.paragraphs.length) {
          runtime.currentIndex += 1;
          speakCurrent();
        } else {
          stop({ silent: true });
          notify("本篇随耳伴读已结束。");
        }
      };
      utterance.onerror = (event) => {
        if (gen !== runtime.generation) return;
        if (event?.error === "interrupted" || event?.error === "canceled") return;
        stop({ silent: true });
        notify("本地语音朗读被中断，可重新点击“听这篇”继续。");
      };
      synth.speak(utterance);
      return true;
    } catch {
      stop({ silent: true });
      notify("无法启动本地语音朗读。");
      return false;
    }
  }

  function start(articleElement) {
    configure(runtime.options);
    const synth = getSynth();
    if (!synth) {
      notify("当前环境不支持本地语音朗读（SpeechSynthesis 不可用）。");
      return false;
    }
    const target = articleElement || runtime.options?.getArticleElement?.();
    const paragraphs = extractReadableParagraphs(target);
    if (!paragraphs.length) {
      notify("当前页面没有可朗读的正文段落。");
      return false;
    }
    runtime.paragraphs = paragraphs;
    runtime.currentIndex = 0;
    runtime.playing = true;
    runtime.paused = false;
    return speakCurrent();
  }

  function toggle(articleElement) {
    if (runtime.playing) {
      stop();
      return false;
    }
    return start(articleElement);
  }

  function togglePlayPause() {
    if (!runtime.paragraphs.length) {
      start();
      return;
    }
    const synth = getSynth();
    if (!synth) return;

    if (runtime.playing && !runtime.paused) {
      runtime.paused = true;
      runtime.generation += 1;
      try {
        synth.cancel();
      } catch {
        // Ignore cancel errors.
      }
      updateUi();
      return;
    }
    // Resume cleanly from the current paragraph (cancel + re-speak is far more reliable on macOS Electron than synth.resume()).
    speakCurrent();
  }

  function stepParagraph(delta) {
    if (!runtime.paragraphs.length) return;
    const nextIdx = Math.max(0, Math.min(runtime.paragraphs.length - 1, runtime.currentIndex + delta));
    runtime.currentIndex = nextIdx;
    if (runtime.paused) {
      highlightCurrent();
      updateUi();
    } else {
      speakCurrent();
    }
  }

  function cycleRate() {
    runtime.rateIndex = (runtime.rateIndex + 1) % PLAYBACK_RATES.length;
    try {
      window.localStorage?.setItem("suiyue.voiceRate", String(currentRate()));
    } catch {
      // Ignore storage errors.
    }
    if (runtime.playing && !runtime.paused) {
      speakCurrent();
    } else {
      updateUi();
    }
  }

  function stop({ silent = false } = {}) {
    const wasActive = runtime.playing || runtime.paused || Boolean(runtime.activeElement);
    runtime.generation += 1;
    runtime.playing = false;
    runtime.paused = false;
    runtime.paragraphs = [];
    runtime.currentIndex = 0;
    clearHighlight();
    const synth = getSynth();
    if (synth) {
      try {
        synth.cancel();
      } catch {
        // Ignore cancel errors.
      }
    }
    updateUi();
    if (wasActive && !silent) {
      notify("已结束随耳伴读。");
    }
  }

  function isActive() {
    return runtime.playing || runtime.paused;
  }

  function updateUi() {
    const e = runtime.elements;
    const active = isActive();
    if (e.bar) e.bar.classList.toggle("hidden", !active);
    if (e.toggleBtn) {
      e.toggleBtn.classList.toggle("is-active", active);
      e.toggleBtn.setAttribute("aria-pressed", active ? "true" : "false");
      e.toggleBtn.textContent = active ? (runtime.paused ? "已暂停" : "正在听") : "听这篇";
    }
    if (e.playPauseBtn) {
      e.playPauseBtn.textContent = runtime.paused ? "继续" : "暂停";
    }
    if (e.rateBtn) {
      e.rateBtn.textContent = `${currentRate().toFixed(currentRate() % 1 === 0 ? 1 : currentRate() === 0.85 || currentRate() === 1.25 ? 2 : 1)}x`;
    }
    if (e.prevBtn) e.prevBtn.disabled = runtime.currentIndex <= 0;
    if (e.nextBtn) e.nextBtn.disabled = runtime.currentIndex >= Math.max(0, runtime.paragraphs.length - 1);
    if (e.progressText) {
      const rem = estimateRemainingMinutes(runtime.paragraphs, runtime.currentIndex, currentRate());
      e.progressText.textContent = formatVoiceProgress(runtime.currentIndex, runtime.paragraphs.length, rem);
    }
  }

  return {
    PLAYBACK_RATES,
    configure,
    cycleRate,
    detectTextLanguage,
    estimateRemainingMinutes,
    estimateSpeechSeconds,
    extractReadableParagraphs,
    formatVoiceProgress,
    isActive,
    pickBestVoice,
    start,
    stepParagraph,
    stop,
    toggle,
    togglePlayPause
  };
});
