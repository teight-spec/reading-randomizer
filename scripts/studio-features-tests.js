module.exports = function registerStudioFeatureTests({ test, fs, path, assert, os }) {
  test("readingInsights computes consecutive streak, gap reset, longest streak, and 30-day heatmap", () => {
    const { computeStreakAndHeatmap, shiftDayKey } = require("../src/main/services/readingInsights");
    const { dayKey } = require("../src/main/services/readingLoopState");

    const now = Date.parse("2026-12-01T10:00:00+08:00");
    const today = dayKey(now);
    const d1 = shiftDayKey(today, -1);
    const d2 = shiftDayKey(today, -2);
    // Older 4-day streak separated by a gap
    const g5 = shiftDayKey(today, -5);
    const g6 = shiftDayKey(today, -6);
    const g7 = shiftDayKey(today, -7);
    const g8 = shiftDayKey(today, -8);

    const active = computeStreakAndHeatmap([
      { dateKey: today, count: 2, words: 3200 },
      { dateKey: d1, count: 1, words: 1800 },
      { dateKey: d2, count: 1, words: 1200 },
      { dateKey: g5, count: 1, words: 1000 },
      { dateKey: g6, count: 1, words: 1000 },
      { dateKey: g7, count: 1, words: 1000 },
      { dateKey: g8, count: 1, words: 1000 }
    ], { now, days: 30 });

    assert.equal(active.readToday, true);
    assert.equal(active.currentStreak, 3);
    assert.equal(active.longestStreak, 4);
    assert.equal(active.heatmap30d.length, 30);
    assert.equal(active.heatmap30d.at(-1).date, today);
    assert.equal(active.heatmap30d.at(-1).words, 3200);
    assert.ok(active.heatmap30d.at(-1).level >= 2);

    // Gap resets currentStreak to 0 while preserving longestStreak
    const broken = computeStreakAndHeatmap([
      { dateKey: g5, count: 1, words: 900 },
      { dateKey: g6, count: 1, words: 900 }
    ], { now, days: 30 });
    assert.equal(broken.readToday, false);
    assert.equal(broken.currentStreak, 0);
    assert.equal(broken.longestStreak, 2);

    // Yesterday active keeps streak alive until today ends
    const aliveFromYesterday = computeStreakAndHeatmap([
      { dateKey: d1, count: 1, words: 900 },
      { dateKey: d2, count: 1, words: 900 }
    ], { now, days: 30 });
    assert.equal(aliveFromYesterday.readToday, false);
    assert.equal(aliveFromYesterday.currentStreak, 2);
  });

  test("readingInsights computes book equivalents and reading personas accurately", () => {
    const { computeBookEquivalent, computeReadingPersona } = require("../src/main/services/readingInsights");

    const zero = computeBookEquivalent(0);
    assert.equal(zero.books, 0);
    assert.match(zero.label, /第一篇/);

    const walden = computeBookEquivalent(96_000);
    assert.equal(walden.books, 1.2);
    assert.match(walden.label, /1\.2 本《瓦尔登湖》/);

    const sprout = computeReadingPersona({ totalFinished: 0, totalMarks: 0 });
    assert.equal(sprout.id, "sprout");

    const nightOwl = computeReadingPersona({
      totalFinished: 5,
      totalMarks: 2,
      totalWords: 8000,
      activeHours: [23, 0, 1, 22, 14]
    });
    assert.equal(nightOwl.id, "night_owl");

    const quoteCollector = computeReadingPersona({
      totalFinished: 3,
      totalMarks: 8,
      totalWords: 6000,
      activeHours: [9, 10, 11]
    });
    assert.equal(quoteCollector.id, "quote_collector");

    const deepReader = computeReadingPersona({
      totalFinished: 4,
      totalMarks: 1,
      totalWords: 16_000,
      activeHours: [9, 10, 11]
    });
    assert.equal(deepReader.id, "deep_reader");

    const curator = computeReadingPersona({
      totalFinished: 5,
      totalMarks: 1,
      totalWords: 5000,
      topSites: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }],
      activeHours: [9, 10, 11]
    });
    assert.equal(curator.id, "curator");
  });

  test("readingInsights spaced repetition advances intervals on remembered and resets to 1d on again", () => {
    const { advanceReviewCard, REVIEW_INTERVAL_DAYS } = require("../src/main/services/readingInsights");
    const t0 = Date.parse("2026-12-01T00:00:00.000Z");

    let card = null;
    const expected = [...REVIEW_INTERVAL_DAYS, 60];
    for (const days of expected) {
      card = advanceReviewCard(card, "remembered", t0);
      assert.equal(card.intervalDays, days);
      assert.equal(Date.parse(card.nextReviewAt) - t0, days * 86_400_000);
    }

    const reset = advanceReviewCard(card, "again", t0);
    assert.equal(reset.intervalDays, 1);
    assert.equal(reset.stage, 0);
    assert.equal(reset.lastOutcome, "again");
    assert.throws(() => advanceReviewCard(card, "invalid", t0), /Unsupported review outcome/);
  });

  test("ReadingInsightsService mines marks and archived articles and persists review-state.json", async () => {
    const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
    const { ReadingLoopStore } = require("../src/main/services/readingLoopStore");
    const { HistoryStore } = require("../src/main/services/historyStore");
    const { ReadingInsightsService } = require("../src/main/services/readingInsights");
    const { addMarkToState } = require("../src/main/services/readingMarks");

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "suiyue-insights-"));
    const db = new KnowledgeDatabase(dir);
    const loopStore = new ReadingLoopStore(dir);
    const historyStore = new HistoryStore(dir);
    const now = Date.parse("2026-12-01T12:00:00+08:00");

    try {
      const archived = db.archiveCrossedReading({
        cachedItem: {
          site: { id: "s1", title: "Aeon", domain: "aeon.co" },
          article: { title: "Slow Thinking in a Fast Century", url: "https://aeon.co/essays/slow-thinking" },
          readerArticle: {
            title: "Slow Thinking in a Fast Century",
            excerpt: "Deep reading changes how the mind connects distant ideas over time.",
            content: "<p>Deep reading changes how the mind connects distant ideas over time.</p>",
            textContent: "Deep reading changes how the mind connects distant ideas over time. ".repeat(120)
          }
        },
        progress: {
          articleUrl: "https://aeon.co/essays/slow-thinking",
          articleTitle: "Slow Thinking in a Fast Century",
          siteId: "s1",
          siteTitle: "Aeon",
          siteDomain: "aeon.co",
          activeMs: 240_000,
          maxScrollDepth: 1,
          progressPercent: 100
        },
        crossedAt: now
      });

      await loopStore.mutate((state) => {
        const res = addMarkToState(state, "https://aeon.co/essays/slow-thinking", {
          id: "mark-1",
          quote: "Deep reading changes how the mind connects distant ideas.",
          note: "慢读带来跨学科联结"
        }, now);
        return { state: res.state };
      });

      const service = new ReadingInsightsService({
        userDataPath: dir,
        knowledgeDatabase: db,
        readingLoopStore: loopStore,
        historyStore
      });

      const first = await service.getInsights({ now });
      assert.equal(first.milestones.totalFinished, 1);
      assert.equal(first.milestones.totalMarks, 1);
      assert.ok(first.milestones.totalWords > 500);
      assert.equal(first.streak.currentStreak >= 1, true);
      assert.equal(first.topSites[0].name, "Aeon");
      assert.equal(first.recallCards.length, 2);
      assert.equal(first.recallCards[0].kind, "mark");
      assert.equal(first.recallCards[0].articleId, archived.articleId);
      assert.equal(first.recallCards[0].offlineReadable, true);

      // Submit feedback for the first card and confirm persistence + removal from today's due queue.
      const cardId = first.recallCards[0].cardId;
      const [afterRemember, duplicate] = await Promise.all([
        service.submitReviewFeedback({ cardId, outcome: "remembered" }, { now }),
        service.submitReviewFeedback({ cardId, outcome: "again" }, { now })
      ]);
      assert.equal(duplicate.lastReview, null);
      assert.equal(duplicate.recallSummary.reviewedTodayCount, 1);
      const nonexistent = await service.submitReviewFeedback({ cardId: "article:999999", outcome: "again" }, { now });
      assert.equal(nonexistent.lastReview, null);
      assert.equal(nonexistent.recallSummary.reviewedTodayCount, 1);
      assert.equal(afterRemember.lastReview.schedule.intervalDays, 1);
      assert.equal(afterRemember.recallSummary.reviewedTodayCount, 1);
      assert.equal(afterRemember.recallCards.some((c) => c.cardId === cardId), false);

      // Verify review-state.json exists on disk with restrictive permissions
      const stat = await fs.stat(path.join(dir, "review-state.json"));
      assert.equal(stat.mode & 0o777, 0o600);

      // 2 days later, card is due again and remembering advances to 3d.
      const later = now + 2 * 86_400_000;
      const dueAgain = await service.getInsights({ now: later });
      assert.equal(dueAgain.recallCards.some((c) => c.cardId === cardId), true);
      const afterSecond = await service.submitReviewFeedback({ cardId, outcome: "remembered" }, { now: later });
      assert.equal(afterSecond.lastReview.schedule.intervalDays, 3);
    } finally {
      db.close();
    }
  });

  test("inputValidation validates reading:submitReviewFeedback payloads strictly", () => {
    const { validateReviewFeedbackPayload } = require("../src/main/services/inputValidation");

    assert.deepEqual(
      validateReviewFeedbackPayload({ cardId: "mark:abc", outcome: "remembered" }),
      { cardId: "mark:abc", outcome: "remembered" }
    );
    assert.deepEqual(
      validateReviewFeedbackPayload({ cardId: "article:42", outcome: "again" }),
      { cardId: "article:42", outcome: "again" }
    );
    assert.throws(() => validateReviewFeedbackPayload(null), /must be an object/);
    assert.throws(() => validateReviewFeedbackPayload({ cardId: "", outcome: "remembered" }), /required/);
    assert.throws(() => validateReviewFeedbackPayload({ cardId: "mark:1", outcome: "skip" }), /Unsupported review outcome/);
    assert.throws(() => validateReviewFeedbackPayload({ cardId: "x".repeat(201), outcome: "again" }), /too long/);
  });

  test("quoteCardStudio wraps mixed CJK/Latin text cleanly and formats Markdown citations", () => {
    const studio = require("../src/renderer/quoteCardStudio");
    assert.deepEqual(Object.keys(studio.CARD_THEMES).sort(), ["aurora", "midnight", "paper", "swiss"]);

    // Fixed-width mock measurer: CJK = 16px, Latin/space = 9px
    const measure = (str) => [...str].reduce((sum, ch) => sum + (/[\u3000-\u9fff]/.test(ch) ? 16 : 9), 0);
    const mixed = "慢下来读一篇长文，let ideas settle slowly.\n第二段继续思考。";
    const lines = studio.wrapEditorialText(mixed, 140, measure);
    assert.ok(lines.length >= 3);
    assert.equal(lines.some((line) => line.includes("slowly.")), true);
    assert.equal(lines.at(-1).includes("第二段"), true);
    // Must not start a line with closing Chinese punctuation
    for (const line of lines) {
      assert.equal(/^[，。！？；：]/.test(line), false, `line should not start with closing punctuation: ${line}`);
    }

    const md = studio.formatMarkdownCitation({
      quote: "Simplicity is prerequisite for reliability.",
      note: "工程与阅读皆如此",
      title: "How Do We Tell Truths",
      site: "EWD",
      url: "https://example.com/ewd",
      date: Date.parse("2026-12-01T00:00:00Z")
    });
    assert.match(md, /^> Simplicity is prerequisite for reliability\./);
    assert.match(md, /\*\*批注\*\*：工程与阅读皆如此/);
    assert.match(md, /《How Do We Tell Truths》/);
    assert.match(md, /\[原文\]\(https:\/\/example\.com\/ewd\)/);

    const filename = studio.buildExportFilename("suiyue-quote", Date.parse("2026-12-01T12:00:00Z"));
    assert.match(filename, /^suiyue-quote-20261201\.png$/);

    const dna = studio.buildDnaCardModel({
      persona: { title: "金句收藏家", badge: "摘录", description: "好句子留火种" },
      streak: { currentStreak: 5, longestStreak: 9, readToday: true },
      milestones: { totalFinished: 12, totalMarks: 18, totalWords: 80000, bookEquivalent: { label: "相当于读完 1.0 本《瓦尔登湖》" } }
    });
    assert.equal(dna.mode, "dna");
    assert.equal(dna.persona.title, "金句收藏家");
  });

  test("voiceReader extracts non-duplicate paragraphs, detects language, picks voices, and estimates remaining time", () => {
    const { JSDOM } = require("jsdom");
    const voice = require("../src/renderer/voiceReader");

    assert.deepEqual(voice.PLAYBACK_RATES, [0.85, 1.0, 1.25, 1.5, 1.8]);
    assert.equal(voice.detectTextLanguage("慢下来，读一篇值得记住的长文。"), "zh-CN");
    assert.equal(voice.detectTextLanguage("Slow reading cultivates calm and durable thought."), "en-US");

    const voices = [
      { name: "Albert", lang: "en-US", localService: true },
      { name: "Samantha (Enhanced)", lang: "en-US", localService: true },
      { name: "Tingting", lang: "zh-CN", localService: true }
    ];
    assert.equal(voice.pickBestVoice(voices, "zh-CN")?.name, "Tingting");
    assert.equal(voice.pickBestVoice(voices, "en-US")?.name, "Samantha (Enhanced)");

    const dom = new JSDOM(`
      <div id="readerArticle">
        <div class="article-eyebrow">今日精选 · example.com</div>
        <h1>深度阅读的复利</h1>
        <div class="reader-meta"><span>作者</span></div>
        <p>第一段讨论为什么我们依然需要安静地读完一整篇长文。</p>
        <blockquote><p>引用块里面的段落不应该被重复朗读两次。</p></blockquote>
        <ul><li>列表项也可以被自然朗读。</li></ul>
      </div>
    `);
    const articleEl = dom.window.document.getElementById("readerArticle");
    const paragraphs = voice.extractReadableParagraphs(articleEl);
    assert.equal(paragraphs.length, 4);
    assert.equal(paragraphs[0].text, "深度阅读的复利");
    assert.equal(paragraphs[2].text, "引用块里面的段落不应该被重复朗读两次。");

    const longParagraphs = Array.from({ length: 10 }, () => ({ text: "这是一段用于估算朗读时长的中文正文内容。".repeat(12) }));
    const mins1x = voice.estimateRemainingMinutes(longParagraphs, 0, 1.0);
    const mins18x = voice.estimateRemainingMinutes(longParagraphs, 0, 1.8);
    assert.ok(mins1x > mins18x, `expected 1.0x (${mins1x}m) > 1.8x (${mins18x}m)`);
    assert.equal(voice.formatVoiceProgress(2, 18, 4), "第 3 / 18 段 · 约剩 4 分钟");
    dom.window.close();
  });

  test("voice playback does not send an utterance to a remote or unspecified default voice", async () => {
    const { JSDOM } = require("jsdom");
    const code = await fs.readFile(path.join(__dirname,"../src/renderer/voiceReader.js"),"utf8");
    const { window:w } = new JSDOM('<article id="sample"><p>Test only. No actual audio playback.</p></article>',{runScripts:"outside-only"});
    const remotelyAdvertised = { name:"Samantha Enhanced", lang:"en-US", default:true, localService:false };
    const unspecified = { name:"Unknown", lang:"en-US" };
    const offline = { name:"Neutral", lang:"en-US", localService:true };
    let voices = [remotelyAdvertised, unspecified], lastSpeech;
    const messages = [];
    w.speechSynthesis = { getVoices:()=>voices, cancel:()=>{}, speak:value=>{lastSpeech=value;} };
    w.SpeechSynthesisUtterance = function(text){this.text=text;};
    try {
      w.eval(code);
      w.VoiceReader.configure({onStatus:message=>messages.push(message)});
      const element = w.document.getElementById("sample");
      assert.equal(w.VoiceReader.start(element),false);
      assert.equal(lastSpeech,undefined);
      assert.match(messages.at(-1), /本地语音/);
      voices.push(offline);
      assert.equal(w.VoiceReader.start(element),true);
      assert.equal(lastSpeech.voice,offline);
      w.VoiceReader.stop({silent:true});
      voices = [];
      lastSpeech = null;
      assert.equal(w.VoiceReader.start(element),false);
      assert.equal(lastSpeech,null);
    } finally { w.close(); }
  });

  test("readingInsights cleans noisy publisher titles and summarizes reading footprints by period", () => {
    const {
      cleanPublisherName,
      buildReadingFootprints,
      buildPeriodSummary,
      computeReadingRhythm
    } = require("../src/main/services/readingInsights");

    assert.equal(cleanPublisherName("Vogue: Fashion, Beauty, Celebrity, Fashion Shows | Vogue", "vogue.com"), "Vogue");
    assert.equal(cleanPublisherName("World Edition - The Atlantic", "theatlantic.com"), "The Atlantic");
    assert.equal(cleanPublisherName("Aeon | a world of ideas", "aeon.co"), "Aeon");
    assert.equal(cleanPublisherName("Home | The New York Review of Books", "nybooks.com"), "The New York Review of Books");
    assert.equal(cleanPublisherName("Mode, Beauté, Recettes, Société, Horoscope, Célébrités", "madame.lefigaro.fr"), "madame.lefigaro.fr");

    const now = Date.parse("2026-12-10T10:00:00Z");
    const footprints = buildReadingFootprints({
      articles: [],
      sessions: [
        {
          articleUrl: "https://aeon.co/essays/a",
          articleTitle: "Essay A",
          siteTitle: "Aeon | a world of ideas",
          siteDomain: "aeon.co",
          activeMs: 180_000,
          progressPercent: 60,
          lastSeenAt: new Date(now - 2 * 86_400_000).toISOString()
        },
        {
          articleUrl: "https://www.vogue.com/article/b",
          articleTitle: "Feature B",
          siteTitle: "Vogue: Fashion, Beauty, Celebrity | Vogue",
          siteDomain: "vogue.com",
          activeMs: 120_000,
          progressPercent: 40,
          lastSeenAt: new Date(now - 20 * 86_400_000).toISOString()
        }
      ],
      shelf: [],
      sites: [
        { id: "s1", domain: "aeon.co", title: "Aeon", folderPath: "时事与评论" },
        { id: "s2", domain: "vogue.com", title: "Vogue", folderPath: "时尚板块" }
      ]
    });

    assert.equal(footprints.length, 2);
    assert.equal(footprints[0].siteName, "Aeon");
    assert.equal(footprints[0].folderName, "时事与评论");
    assert.equal(footprints[1].siteName, "Vogue");

    const p7 = buildPeriodSummary(footprints, { marksList: [], now, windowDays: 7 });
    const p30 = buildPeriodSummary(footprints, { marksList: [], now, windowDays: 30 });
    assert.equal(p7.articlesRead, 1);
    assert.equal(p7.activeReadingMinutes, 3);
    assert.equal(p30.articlesRead, 2);
    assert.equal(p30.activeReadingMinutes, 5);
    assert.equal(p30.folderDistribution.length, 2);

    const rhythm = computeReadingRhythm([23, 23, 0, 14], 8);
    assert.equal(rhythm.dominantWindow, "夜间");
    assert.match(rhythm.summary, /夜间/);
  });

  test("selectionSnap snaps partial English words cleanly while preserving CJK and supports sentence/paragraph expansion", () => {
    const { JSDOM } = require("jsdom");
    const snap = require("../src/renderer/selectionSnap");

    // Partial English words
    const s1 = "On American Amnesia in 2026";
    const b1 = snap.findEnglishWordBounds(s1, s1.indexOf("erican"), s1.indexOf("Amne") + 4);
    assert.equal(s1.slice(b1.start, b1.end), "American Amnesia");

    // Contractions and hyphenated compounds
    const s2 = "They don't build state-of-the-art tools.";
    const b2 = snap.findEnglishWordBounds(s2, s2.indexOf("n't"), s2.indexOf("n't") + 3);
    assert.equal(s2.slice(b2.start, b2.end), "don't");
    const b3 = snap.findEnglishWordBounds(s2, s2.indexOf("of-th"), s2.indexOf("of-th") + 5);
    assert.equal(s2.slice(b3.start, b3.end), "state-of-the-art");

    // Does not swallow surrounding quotes or alter CJK
    const s3 = "She said ‘hello’ and 阅读体验很好";
    const b4 = snap.findEnglishWordBounds(s3, s3.indexOf("ell"), s3.indexOf("ell") + 3);
    assert.equal(s3.slice(b4.start, b4.end), "hello");
    const b5 = snap.findEnglishWordBounds(s3, s3.indexOf("阅读"), s3.indexOf("阅读") + 2);
    assert.equal(s3.slice(b5.start, b5.end), "阅读");
    assert.equal(b5.changed, false);

    // Mixed Chinese + partial English expands only the English boundary
    const s4 = "在 Silicon Valley 读长文";
    const b6 = snap.findEnglishWordBounds(s4, s4.indexOf("在"), s4.indexOf("Sili") + 4);
    assert.equal(s4.slice(b6.start, b6.end), "在 Silicon");

    // Sentence boundaries ignore abbreviations and decimals
    const s5 = "Dr. Smith visited the U.S. with 3.14 kg of books. He wrote a long essay! Then he rested.";
    const sb1 = snap.findSentenceBounds(s5, s5.indexOf("visited"), s5.indexOf("visited") + 7);
    assert.equal(s5.slice(sb1.start, sb1.end), "Dr. Smith visited the U.S. with 3.14 kg of books.");
    const sb2 = snap.findSentenceBounds(s5, s5.indexOf("wrote"), s5.indexOf("wrote") + 5);
    assert.equal(s5.slice(sb2.start, sb2.end), "He wrote a long essay!");

    // Chinese sentence boundaries with closing quotation marks
    const s6 = "第一句在这里。第二句包含“引文！”第三句开始。";
    const sb3 = snap.findSentenceBounds(s6, s6.indexOf("包含"), s6.indexOf("包含") + 2);
    assert.equal(s6.slice(sb3.start, sb3.end), "第二句包含“引文！”");

    // DOM Range word snap, sentence expansion, and paragraph expansion across inline tags
    const dom = new JSDOM(`
      <div id="readerArticle">
        <p id="p1">First <em>Ameri</em>can sentence here. Second <strong>clear</strong> sentence.</p>
        <p id="p2">Another separate paragraph.</p>
      </div>
    `);
    try {
      const { document, window: win } = dom.window;
      const root = document.getElementById("readerArticle");
      const emText = root.querySelector("em").firstChild;
      const afterEmText = root.querySelector("em").nextSibling;
      const sel = win.getSelection();

      // Drag from "eri" inside <em> to "ca" outside <em> -> snaps to "American"
      const r = document.createRange();
      r.setStart(emText, 2);
      r.setEnd(afterEmText, 2);
      sel.removeAllRanges();
      sel.addRange(r);
      const snapped = snap.applyExpandedSelection(sel, root, "word");
      assert.ok(snapped);
      assert.equal(sel.toString(), "American");

      // Expand to enclosing sentence
      const sent = snap.applyExpandedSelection(sel, root, "sentence");
      assert.ok(sent);
      assert.equal(sel.toString(), "First American sentence here.");

      // Expand to enclosing paragraph (must not spill into p2)
      const para = snap.applyExpandedSelection(sel, root, "paragraph");
      assert.ok(para);
      assert.equal(sel.toString(), "First American sentence here. Second clear sentence.");

      // Collapsed caret does not snap on word mode
      const caret = document.createRange();
      caret.setStart(emText, 2);
      caret.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caret);
      assert.equal(snap.applyExpandedSelection(sel, root, "word"), null);
    } finally {
      dom.window.close();
    }
  });

  test("studio HTML and CSS preserve strict CSP, zero external URLs, silent review nav, and all entry points", async () => {
    const html = await fs.readFile(path.join(__dirname, "../src/renderer/index.html"), "utf8");
    const css = await fs.readFile(path.join(__dirname, "../src/renderer/reader-studio.css"), "utf8");

    assert.match(html, /script-src 'self'; style-src 'self'/);
    assert.doesNotMatch(html, /<style[\s>]/i);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
    assert.doesNotMatch(html, /\sstyle\s*=/i);
    assert.doesNotMatch(css, /https?:\/\//i);

    const requiredIds = [
      "listenButton",
      "quoteCardButton",
      "zenModeButton",
      "zenExitButton",
      "insightsButton",
      "insightsView",
      "insightsFootprintsSlot",
      "generateDnaCardButton",
      "quoteCardModal",
      "quoteCardCanvas",
      "voicePlayerBar",
      "quickTranslateCardButton",
      "readingBookmarkCard",
      "readingTimeRemaining"
    ];
    for (const id of requiredIds) {
      assert.equal(html.includes(`id="${id}"`), true, `missing expected id="${id}" in index.html`);
    }
    assert.equal(html.includes('id="insightsBadge"'), false, "review nav must stay silent without a reminder badge");
    assert.equal(html.includes('id="sidebarStreakPill"'), false, "sidebar must stay silent without a streak nudge pill");
    assert.equal(html.includes('data-quick-translate-action="expand-sentence"'), true, "missing expand-sentence button");
    assert.equal(html.includes('data-quick-translate-action="expand-paragraph"'), true, "missing expand-paragraph button");
    assert.equal(html.includes('class="skip-link"'), true, "missing skip link in index.html");
  });

  test("renderer stylesheets enforce visible focus, reduced motion, clickable status actions, and offline assets", async () => {
    const rendererDir = path.join(__dirname, "../src/renderer");
    const stylesCss = await fs.readFile(path.join(rendererDir, "styles.css"), "utf8");
    const refinedCss = await fs.readFile(path.join(rendererDir, "refined.css"), "utf8");
    const cssFiles = (await fs.readdir(rendererDir)).filter((name) => name.endsWith(".css"));

    for (const selector of [
      "a:focus-visible",
      "button:focus-visible",
      "input:focus-visible",
      "select:focus-visible",
      "textarea:focus-visible",
      "summary:focus-visible"
    ]) {
      assert.equal(stylesCss.includes(selector), true, `missing ${selector} in styles.css`);
    }
    assert.match(stylesCss, /prefers-reduced-motion:\s*reduce/);
    assert.match(refinedCss, /\.status\.visible\s*\{[^}]*pointer-events:\s*auto/);
    for (const file of cssFiles) {
      const content = await fs.readFile(path.join(rendererDir, file), "utf8");
      assert.doesNotMatch(content, /https?:\/\//i, `${file} must not reference external URLs`);
    }
  });
};
