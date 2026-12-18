(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.TranslatePresentation = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const FALLBACK_ENGINE_LABELS = {
    "google-translate": "Google 免费翻译",
    mymemory: "MyMemory 免费翻译",
    deepl: "DeepL 翻译",
    libretranslate: "LibreTranslate"
  };

  const TRANSLATE_PANEL_LAYOUT = {
    widePanelWidth: 344,
    narrowPanelWidth: 320,
    narrowViewportMax: 1120,
    panelInset: 16,
    gap: 28,
    minLeftInset: 12,
    minComfortSlack: 48,
    sidebarWidth: 172,
    narrowSidebarWidth: 168
  };

  function isFallbackTranslationProvider(provider) {
    return Object.prototype.hasOwnProperty.call(FALLBACK_ENGINE_LABELS, String(provider || ""));
  }

  function shouldShowFallbackBadge(result) {
    if (!result || !isFallbackTranslationProvider(result.provider)) return false;
    if (String(result.provider) === "google-translate") return result.fallback === true;
    return true;
  }

  function shouldOfferAiUpgrade(result) {
    return Boolean(result) && isFallbackTranslationProvider(result.provider);
  }

  function formatTranslationProviderLabel(result) {
    if (!result) return "";
    const provider = String(result.provider || "");
    if (provider === "groq") {
      return result.model ? `Groq AI 精译 · ${result.model}` : "Groq AI 精译";
    }
    const base = FALLBACK_ENGINE_LABELS[provider];
    if (base) {
      return shouldShowFallbackBadge(result) ? `${base}（回退）` : base;
    }
    if (provider === "local-stub") return "本地测试翻译";
    return provider;
  }

  function computeReadingColumnShift({
    viewportWidth,
    readerWidth,
    sidebarWidth = 0,
    zenMode = false,
    panelWidth,
    panelInset = 0,
    gap = 0,
    minLeftInset = 0
  } = {}) {
    const viewport = Number(viewportWidth);
    const measure = Number(readerWidth);
    if (!Number.isFinite(viewport) || !Number.isFinite(measure) || viewport <= 0 || measure <= 0) return 0;
    const sidebar = zenMode ? 0 : Math.max(0, Number(sidebarWidth) || 0);
    const stage = Math.max(0, viewport - sidebar);
    const freeSpace = (stage - measure) / 2;
    const panelSpan = Math.max(0, Number(panelWidth) || 0) + Math.max(0, Number(panelInset) || 0);
    const needed = Math.max(0, panelSpan - freeSpace + Math.max(0, Number(gap) || 0));
    const maxShift = freeSpace - Math.max(0, Number(minLeftInset) || 0);
    if (maxShift <= 0) return 0;
    return Math.round(Math.min(needed, maxShift));
  }

  function resolveTranslatePanelFrame({
    viewportWidth,
    readerWidth,
    sidebarWidth,
    zenMode = false
  } = {}) {
    const viewport = Number(viewportWidth) || 0;
    const measure = Number(readerWidth) || 0;
    const narrow = viewport <= TRANSLATE_PANEL_LAYOUT.narrowViewportMax;
    const sidebar = zenMode
      ? 0
      : Math.max(0, Number.isFinite(Number(sidebarWidth))
        ? Number(sidebarWidth)
        : (narrow ? TRANSLATE_PANEL_LAYOUT.narrowSidebarWidth : TRANSLATE_PANEL_LAYOUT.sidebarWidth));
    let panelWidth = narrow ? TRANSLATE_PANEL_LAYOUT.narrowPanelWidth : TRANSLATE_PANEL_LAYOUT.widePanelWidth;
    const stage = Math.max(0, viewport - sidebar);
    const wideSlack = stage - measure - (TRANSLATE_PANEL_LAYOUT.widePanelWidth + TRANSLATE_PANEL_LAYOUT.panelInset);
    if (!narrow && wideSlack < TRANSLATE_PANEL_LAYOUT.minComfortSlack) {
      panelWidth = TRANSLATE_PANEL_LAYOUT.narrowPanelWidth;
    }
    return {
      panelWidth,
      shift: computeReadingColumnShift({
        viewportWidth: viewport,
        readerWidth: measure,
        sidebarWidth: sidebar,
        zenMode: false,
        panelWidth,
        panelInset: TRANSLATE_PANEL_LAYOUT.panelInset,
        gap: TRANSLATE_PANEL_LAYOUT.gap,
        minLeftInset: TRANSLATE_PANEL_LAYOUT.minLeftInset
      })
    };
  }

  return {
    FALLBACK_ENGINE_LABELS,
    TRANSLATE_PANEL_LAYOUT,
    isFallbackTranslationProvider,
    shouldShowFallbackBadge,
    shouldOfferAiUpgrade,
    formatTranslationProviderLabel,
    computeReadingColumnShift,
    resolveTranslatePanelFrame
  };
});
