module.exports = function registerGroqTranslatorTests({ test, fs, path, assert, os }) {
  const {
    GroqTranslator,
    MAX_DAILY_CHARS,
    MAX_DAILY_REQUESTS,
    CONSENT_REQUIRED_MESSAGE,
    BUDGET_EXCEEDED_MESSAGE,
    shanghaiCalendarDate
  } = require("../src/main/services/groqTranslator");
  const { Translator } = require("../src/main/services/translator");

  async function withTempDir(prefix, fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    try {
      return await fn(dir);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  function makeStore(dir, { consent = true, apiKey = "test-groq-key-with-enough-length", model = "qwen/qwen3.6-27b" } = {}) {
    return {
      filePath: path.join(dir, "secure-settings.json"),
      getGroqApiKey: async () => apiKey,
      getModel: async () => model,
      getPublicSettings: async () => ({ translationConsent: consent === true })
    };
  }

  function successRequest(calls) {
    return async () => {
      calls.count += 1;
      return {
        ok: true,
        status: 200,
        text: JSON.stringify({ choices: [{ message: { content: "译文" } }] })
      };
    };
  }

  test("shanghaiCalendarDate uses the Asia/Shanghai calendar day, not UTC", () => {
    assert.equal(shanghaiCalendarDate(new Date("2026-11-26T15:59:59.000Z")), "2026-11-26");
    assert.equal(shanghaiCalendarDate(new Date("2026-11-26T16:00:00.000Z")), "2026-11-27");
  });

  test("GroqTranslator refuses to call the cloud API when translation consent is missing", async () => {
    await withTempDir("groq-consent-", async (dir) => {
      const calls = { count: 0 };
      const translator = new GroqTranslator({
        settingsStore: makeStore(dir, { consent: false }),
        request: successRequest(calls)
      });
      await assert.rejects(
        () => translator.translate({ text: "Hello world", target: "zh-CN" }),
        (error) => error.code === "GROQ_CONSENT_REQUIRED" && error.message === CONSENT_REQUIRED_MESSAGE
      );
      assert.equal(calls.count, 0);
      const budgetPath = path.join(dir, "translation-budget.json");
      assert.equal(await fs.access(budgetPath).then(() => true, () => false), false);
    });
  });

  test("GroqTranslator refuses an 81st request in the same Shanghai day without calling the API", async () => {
    await withTempDir("groq-req-limit-", async (dir) => {
      const calls = { count: 0 };
      const now = () => new Date("2026-11-27T08:00:00.000+08:00");
      const translator = new GroqTranslator({
        settingsStore: makeStore(dir),
        request: successRequest(calls),
        now
      });
      await fs.writeFile(
        path.join(dir, "translation-budget.json"),
        JSON.stringify({ date: "2026-11-27", requests: MAX_DAILY_REQUESTS, chars: 100 }) + "\n",
        "utf8"
      );
      await assert.rejects(
        () => translator.translate({ text: "Hello", target: "zh-CN" }),
        (error) => error.code === "GROQ_BUDGET_EXCEEDED" && error.message === BUDGET_EXCEEDED_MESSAGE
      );
      assert.equal(calls.count, 0);
      const status = translator.getBudgetStatus();
      assert.equal(status.requestsUsed, MAX_DAILY_REQUESTS);
      assert.equal(status.charsUsed, 100);
    });
  });

  test("GroqTranslator refuses a request that would exceed 80,000 Shanghai-day characters without calling the API", async () => {
    await withTempDir("groq-char-limit-", async (dir) => {
      const calls = { count: 0 };
      const now = () => new Date("2026-11-27T08:00:00.000+08:00");
      const translator = new GroqTranslator({
        settingsStore: makeStore(dir),
        request: successRequest(calls),
        now
      });
      await fs.writeFile(
        path.join(dir, "translation-budget.json"),
        JSON.stringify({ date: "2026-11-27", requests: 3, chars: MAX_DAILY_CHARS - 10 }) + "\n",
        "utf8"
      );
      await assert.rejects(
        () => translator.translate({ text: "abcdefghijk", target: "zh-CN" }),
        (error) => error.code === "GROQ_BUDGET_EXCEEDED" && error.message === BUDGET_EXCEEDED_MESSAGE
      );
      assert.equal(calls.count, 0);
    });
  });

  test("GroqTranslator resets the daily budget at the next Asia/Shanghai calendar day", async () => {
    await withTempDir("groq-day-reset-", async (dir) => {
      const calls = { count: 0 };
      let current = new Date("2026-11-26T23:30:00.000+08:00");
      const translator = new GroqTranslator({
        settingsStore: makeStore(dir),
        request: successRequest(calls),
        now: () => current
      });
      await fs.writeFile(
        path.join(dir, "translation-budget.json"),
        JSON.stringify({ date: "2026-11-26", requests: MAX_DAILY_REQUESTS, chars: MAX_DAILY_CHARS }) + "\n",
        "utf8"
      );
      await assert.rejects(
        () => translator.translate({ text: "Hello", target: "zh-CN" }),
        (error) => error.code === "GROQ_BUDGET_EXCEEDED"
      );
      assert.equal(calls.count, 0);

      current = new Date("2026-11-27T00:00:00.000+08:00");
      const result = await translator.translate({ text: "Hello", target: "zh-CN" });
      assert.equal(result.translatedText, "译文");
      assert.equal(calls.count, 1);
      const budget = JSON.parse(await fs.readFile(path.join(dir, "translation-budget.json"), "utf8"));
      assert.equal(budget.date, "2026-11-27");
      assert.equal(budget.requests, 1);
      assert.equal(budget.chars, 5);
    });
  });

  test("Translator surfaces Groq consent and budget errors instead of silently falling through", async () => {
    const consentError = new Error(CONSENT_REQUIRED_MESSAGE);
    consentError.code = "GROQ_CONSENT_REQUIRED";
    const budgetError = new Error(BUDGET_EXCEEDED_MESSAGE);
    budgetError.code = "GROQ_BUDGET_EXCEEDED";

    const consentTranslator = new Translator({
      groqTranslator: { translate: async () => { throw consentError; } }
    });
    await assert.rejects(
      () => consentTranslator.translate({ text: "Hello world", direction: "auto" }),
      (error) => error.code === "GROQ_CONSENT_REQUIRED" && error.message === CONSENT_REQUIRED_MESSAGE
    );

    const budgetTranslator = new Translator({
      groqTranslator: { translate: async () => { throw budgetError; } }
    });
    await assert.rejects(
      () => budgetTranslator.translate({ text: "Hello world", direction: "auto" }),
      (error) => error.code === "GROQ_BUDGET_EXCEEDED" && error.message === BUDGET_EXCEEDED_MESSAGE
    );
  });

  test("Translator linear fallback chain marks fallback provenance and settings drawer folds source forms progressively", async () => {
    const notConfigured = new Error("Groq not configured");
    notConfigured.code = "GROQ_NOT_CONFIGURED";
    const translator = new Translator({
      groqTranslator: { translate: async () => { throw notConfigured; } }
    });
    translator.translateChunks = async () => "谷歌回退译文";
    const result = await translator.translate({ text: "Fallback check", direction: "zh" });
    assert.equal(result.translatedText, "谷歌回退译文");
    assert.equal(result.provider, "google-translate");
    assert.equal(result.fallback, true);
    assert.equal(result.cached, false);

    const second = await translator.translate({ text: "Fallback check", direction: "zh" });
    assert.equal(second.cached, true);
    assert.equal(second.fallback, true);

    const html = await fs.readFile(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
    assert.match(html, /<details id="sourceManagementDetails"/);
    assert.match(html, /添加网站与导入书签/);
  });

  test("LibreTranslate failures are attributed to LibreTranslate, not Google", async () => {
    const previousLibre = process.env.LIBRETRANSLATE_URL;
    const previousDeepL = process.env.DEEPL_API_KEY;
    process.env.LIBRETRANSLATE_URL = "http://127.0.0.1:9";
    process.env.DEEPL_API_KEY = "test-deepl-key";
    try {
      const groqError = new Error("Groq not configured");
      groqError.code = "GROQ_NOT_CONFIGURED";
      const translator = new Translator({
        groqTranslator: { translate: async () => { throw groqError; } }
      });
      const chain = translator.buildProviderChain({ text: "Hello ecosystem", source: "auto", target: "zh-CN" });
      assert.equal(chain.find((item) => item.name === "libretranslate").label, "LibreTranslate");
      translator.buildProviderChain = function buildFailingChain(args) {
        return Translator.prototype.buildProviderChain.call(this, args).map((candidate) => ({
          ...candidate,
          run: async () => {
            throw new Error(`${candidate.name} down`);
          }
        }));
      };
      const result = await translator.translate({ text: "Hello ecosystem", direction: "zh" });
      assert.match(result.translatedText, /LibreTranslate: libretranslate down/);
      assert.match(result.translatedText, /MyMemory: mymemory down/);
      assert.match(result.translatedText, /DeepL: deepl down/);
      assert.equal(result.translatedText.includes("Google:"), false);
      assert.equal(result.provider, "libretranslate+deepl");
      assert.equal(result.error, "libretranslate down");
    } finally {
      if (previousLibre === undefined) delete process.env.LIBRETRANSLATE_URL;
      else process.env.LIBRETRANSLATE_URL = previousLibre;
      if (previousDeepL === undefined) delete process.env.DEEPL_API_KEY;
      else process.env.DEEPL_API_KEY = previousDeepL;
    }
  });

  test("Google remains the attributed primary when LibreTranslate is not configured", async () => {
    const previousLibre = process.env.LIBRETRANSLATE_URL;
    delete process.env.LIBRETRANSLATE_URL;
    try {
      const translator = new Translator({});
      translator.buildProviderChain = function buildFailingChain(args) {
        return Translator.prototype.buildProviderChain.call(this, args).map((candidate) => ({
          ...candidate,
          run: async () => {
            throw new Error(`${candidate.name} down`);
          }
        }));
      };
      const result = await translator.translate({ text: "Hello ecosystem", direction: "zh" });
      assert.match(result.translatedText, /Google: google-translate down/);
      assert.match(result.translatedText, /MyMemory: mymemory down/);
      assert.equal(result.translatedText.includes("LibreTranslate:"), false);
      assert.equal(result.provider, "google-translate");
    } finally {
      if (previousLibre === undefined) delete process.env.LIBRETRANSLATE_URL;
      else process.env.LIBRETRANSLATE_URL = previousLibre;
    }
  });
};
