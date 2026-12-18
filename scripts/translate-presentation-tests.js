module.exports = function registerTranslatePresentationTests({ test, fs, path, assert }) {
  const {
    formatTranslationProviderLabel,
    shouldOfferAiUpgrade,
    resolveTranslatePanelFrame,
    TRANSLATE_PANEL_LAYOUT
  } = require("../src/renderer/translatePresentation");

  const root = path.join(__dirname, "..");

  function meta(provider, extra = {}) {
    return { provider, translatedText: "译文", cached: false, ...extra };
  }

  test("fallback engines share the 回退 badge and the AI upgrade button when Groq is not active", () => {
    const libre = meta("libretranslate", { fallback: true });
    const librePlain = meta("libretranslate");
    const googleFallback = meta("google-translate", { fallback: true });
    const googlePrimary = meta("google-translate", { fallback: false });
    const myMemory = meta("mymemory", { fallback: true });
    const deepl = meta("deepl", { fallback: true });
    const groq = meta("groq", { model: "qwen/qwen3.6-27b" });

    for (const result of [libre, librePlain, myMemory, deepl]) {
      assert.match(formatTranslationProviderLabel(result), /（回退）$/);
      assert.equal(shouldOfferAiUpgrade(result), true);
    }
    assert.equal(formatTranslationProviderLabel(libre), "LibreTranslate（回退）");
    assert.equal(formatTranslationProviderLabel(googleFallback), "Google 免费翻译（回退）");
    assert.equal(shouldOfferAiUpgrade(googleFallback), true);
    assert.equal(formatTranslationProviderLabel(googlePrimary), "Google 免费翻译");
    assert.equal(shouldOfferAiUpgrade(googlePrimary), true);
    assert.equal(formatTranslationProviderLabel(myMemory), "MyMemory 免费翻译（回退）");
    assert.equal(formatTranslationProviderLabel(deepl), "DeepL 翻译（回退）");
    assert.equal(formatTranslationProviderLabel(groq), "Groq AI 精译 · qwen/qwen3.6-27b");
    assert.equal(shouldOfferAiUpgrade(groq), false);
    assert.equal(shouldOfferAiUpgrade(meta("local-stub")), false);
  });

  test("reading column shift clears the translate panel at 1280px and clamps on narrow or wide windows", () => {
    const desktop = resolveTranslatePanelFrame({
      viewportWidth: 1280,
      readerWidth: 720,
      sidebarWidth: 172
    });
    assert.equal(desktop.panelWidth, TRANSLATE_PANEL_LAYOUT.narrowPanelWidth);
    assert.equal(desktop.shift, 170);

    const roomy = resolveTranslatePanelFrame({
      viewportWidth: 1440,
      readerWidth: 720,
      sidebarWidth: 172
    });
    assert.equal(roomy.panelWidth, TRANSLATE_PANEL_LAYOUT.widePanelWidth);
    assert.equal(roomy.shift, 114);

    const wide = resolveTranslatePanelFrame({
      viewportWidth: 1680,
      readerWidth: 720,
      sidebarWidth: 172
    });
    assert.equal(wide.panelWidth, TRANSLATE_PANEL_LAYOUT.widePanelWidth);
    assert.equal(wide.shift, 0);

    const narrow = resolveTranslatePanelFrame({
      viewportWidth: 980,
      readerWidth: 720,
      sidebarWidth: 168
    });
    assert.equal(narrow.panelWidth, TRANSLATE_PANEL_LAYOUT.narrowPanelWidth);
    assert.equal(narrow.shift, 34);
    const narrowFree = (980 - 168 - 720) / 2;
    assert.ok(narrow.shift <= narrowFree - TRANSLATE_PANEL_LAYOUT.minLeftInset);

    const zen = resolveTranslatePanelFrame({
      viewportWidth: 1280,
      readerWidth: 720,
      sidebarWidth: 172,
      zenMode: true
    });
    assert.equal(zen.panelWidth, TRANSLATE_PANEL_LAYOUT.widePanelWidth);
    assert.equal(zen.shift, 108);

    const wideMeasure = resolveTranslatePanelFrame({
      viewportWidth: 1280,
      readerWidth: 1040,
      sidebarWidth: 172
    });
    assert.equal(wideMeasure.shift, 22);
  });

  test("settings copy, review README, and panel shift variable match the current reading surface", async () => {
    const html = await fs.readFile(path.join(root, "src/renderer/index.html"), "utf8");
    const readme = await fs.readFile(path.join(root, "README.md"), "utf8");
    const css = await fs.readFile(path.join(root, "src/renderer/refined.css"), "utf8");

    assert.match(html, /没有配置密钥，或 Groq 请求失败时/);
    assert.match(html, /默认先 Google，再 MyMemory/);
    assert.match(html, /LibreTranslate，会用它代替 Google/);
    assert.match(html, /DeepL，会排在最后/);
    assert.match(html, /知识库 AI 摘要只使用 Groq，不会回退到这些翻译服务/);
    assert.match(html, /src="\.\/translatePresentation\.js"/);

    assert.doesNotMatch(readme, /连续阅读天数|间隔重复|阅读人格|复习状态/);
    assert.match(readme, /静默记录，随时翻看/);
    assert.match(readme, /不推送提醒/);

    assert.match(css, /--reading-column-shift/);
    assert.match(css, /--translate-panel-width/);
    assert.doesNotMatch(css, /min\(156px/);
  });
};
