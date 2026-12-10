(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.QuoteCardStudio = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const CARD_THEMES = {
    paper: {
      id: "paper",
      name: "宣纸典藏",
      tagline: "温润宣纸 · 朱砂印章",
      bg: "#f5efe4",
      bgSecondary: "#ede4d3",
      cardBg: "#faf6ee",
      text: "#241d17",
      quoteColor: "#1a1410",
      muted: "#7c7064",
      accent: "#8f2022",
      rule: "#d7cbb9",
      sealBg: "#8f2022",
      sealInk: "#faf6ee"
    },
    midnight: {
      id: "midnight",
      name: "深夜黑胶",
      tagline: "黑曜暗调 · 香槟金线",
      bg: "#121115",
      bgSecondary: "#1c1a22",
      cardBg: "#18161d",
      text: "#ebe4d6",
      quoteColor: "#f7f2e8",
      muted: "#9a9080",
      accent: "#d4b483",
      rule: "#342f2a",
      sealBg: "#d4b483",
      sealInk: "#16141a"
    },
    swiss: {
      id: "swiss",
      name: "瑞士杂志",
      tagline: "极简网格 · 刊号排版",
      bg: "#f9f8f4",
      bgSecondary: "#f0eee8",
      cardBg: "#ffffff",
      text: "#141414",
      quoteColor: "#0e0e0e",
      muted: "#65635d",
      accent: "#c42b23",
      rule: "#dedbd2",
      sealBg: "#141414",
      sealInk: "#ffffff"
    },
    aurora: {
      id: "aurora",
      name: "晨雾渐变",
      tagline: "大气柔雾 · 磨砂浮卡",
      bg: "#e6eef6",
      bgSecondary: "#f3e6df",
      cardBg: "rgba(255, 253, 250, 0.84)",
      text: "#252932",
      quoteColor: "#171a22",
      muted: "#646d7a",
      accent: "#4d6b8a",
      rule: "rgba(110, 128, 152, 0.26)",
      sealBg: "#4d6b8a",
      sealInk: "#ffffff"
    }
  };

  const CJK_NO_LINE_START = new Set([
    "，", "。", "！", "？", "；", "：", "、", "》", "」", "』", "”", "’", "）", "】", "…", "—",
    ",", ".", "!", "?", ";", ":", ")", "]", "}"
  ]);

  const CJK_CHAR_RE = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

  function tokenizeEditorialSegment(segment) {
    const tokens = [];
    let buffer = "";
    for (let i = 0; i < segment.length; i += 1) {
      const ch = segment[i];
      if (ch === " " || ch === "\t") {
        if (buffer) {
          tokens.push({ text: buffer, isSpace: false, isCjk: false });
          buffer = "";
        }
        tokens.push({ text: " ", isSpace: true, isCjk: false });
      } else if (CJK_CHAR_RE.test(ch)) {
        if (buffer) {
          tokens.push({ text: buffer, isSpace: false, isCjk: false });
          buffer = "";
        }
        tokens.push({ text: ch, isSpace: false, isCjk: true });
      } else {
        buffer += ch;
      }
    }
    if (buffer) tokens.push({ text: buffer, isSpace: false, isCjk: false });
    return tokens;
  }

  function wrapEditorialText(text, maxWidth, measureFn) {
    const measure = typeof measureFn === "function" ? measureFn : (str) => str.length * 10;
    const widthLimit = Math.max(20, Number(maxWidth) || 360);
    const normalized = String(text || "").replace(/\r\n?/g, "\n");
    if (!normalized.trim()) return [];

    const paragraphs = normalized.split("\n");
    const lines = [];

    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) {
        if (lines.length && lines[lines.length - 1] !== "") lines.push("");
        continue;
      }
      const tokens = tokenizeEditorialSegment(trimmed);
      let current = "";

      for (const token of tokens) {
        if (token.isSpace) {
          if (!current) continue;
          const candidate = `${current} `;
          if (measure(candidate) <= widthLimit) {
            current = candidate;
          } else {
            lines.push(current.trimEnd());
            current = "";
          }
          continue;
        }

        const candidate = current + token.text;
        if (measure(candidate) <= widthLimit) {
          current = candidate;
          continue;
        }

        if (!current) {
          // Single token wider than maxWidth (e.g., long URL/word) -> break by character cleanly.
          let chunk = "";
          for (const ch of token.text) {
            if (chunk && measure(chunk + ch) > widthLimit) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
          continue;
        }

        // Avoid starting a new line with closing punctuation when possible.
        if (token.text.length === 1 && CJK_NO_LINE_START.has(token.text) && measure(current + token.text) <= widthLimit * 1.08) {
          lines.push((current + token.text).trimEnd());
          current = "";
          continue;
        }

        lines.push(current.trimEnd());
        current = token.text;
      }

      if (current.trim()) lines.push(current.trimEnd());
    }

    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    return lines;
  }

  function formatCardDate(value) {
    const date = value ? new Date(value) : new Date();
    const safe = Number.isNaN(date.getTime()) ? new Date() : date;
    const y = safe.getFullYear();
    const m = String(safe.getMonth() + 1).padStart(2, "0");
    const d = String(safe.getDate()).padStart(2, "0");
    return `${y}.${m}.${d}`;
  }

  function buildExportFilename(prefix = "suiyue-quote", now = Date.now()) {
    const date = new Date(now);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${prefix}-${y}${m}${d}.png`;
  }

  function buildQuoteCardModel(input = {}) {
    const themeId = CARD_THEMES[input.theme] ? input.theme : "paper";
    const quote = String(input.quote || "").trim().slice(0, 800);
    const note = String(input.note || "").trim().slice(0, 240);
    const title = String(input.title || "").trim().slice(0, 160);
    const site = String(input.site || "").trim().slice(0, 100);
    const url = String(input.url || "").trim();
    const date = input.date ? formatCardDate(input.date) : formatCardDate(Date.now());
    return {
      mode: "quote",
      theme: themeId,
      quote,
      note,
      title,
      site,
      url,
      date,
      showMeta: input.showMeta !== false
    };
  }

  function buildDnaCardModel(insights = {}, { theme = "paper" } = {}) {
    const themeId = CARD_THEMES[theme] ? theme : "paper";
    const persona = insights.persona || {
      title: "新芽探索者",
      badge: "成长",
      description: "每一次慢下来的阅读，都在为思维种下新的根系。",
      traits: ["慢读养成", "本地沉淀"]
    };
    const streak = insights.streak || { currentStreak: 0, longestStreak: 0, readToday: false };
    const milestones = insights.milestones || {
      totalFinished: 0,
      totalMarks: 0,
      totalWords: 0,
      bookEquivalent: { label: "开启你的阅读度量" }
    };
    const periodAll = insights.periods?.all || insights.periods?.["30d"] || null;
    const rhythm = insights.rhythm || { summary: "慢慢读，记录会安静地留在这里" };
    return {
      mode: "dna",
      theme: themeId,
      date: formatCardDate(insights.generatedAt || Date.now()),
      persona,
      streak,
      milestones,
      rhythm,
      periodAll,
      topSites: Array.isArray(insights.topSites) ? insights.topSites.slice(0, 4) : [],
      heatmap30d: Array.isArray(insights.heatmap30d) ? insights.heatmap30d.slice(-30) : []
    };
  }

  function formatMarkdownCitation(input = {}) {
    const quote = String(input.quote || "").trim();
    if (!quote) return "";
    const quotedLines = quote
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    const parts = [quotedLines];
    const note = String(input.note || "").trim();
    if (note) {
      parts.push(`\n**批注**：${note}`);
    }
    const meta = [];
    if (input.title) meta.push(`《${String(input.title).trim()}》`);
    if (input.site) meta.push(String(input.site).trim());
    if (input.date) meta.push(formatCardDate(input.date));
    if (meta.length) {
      const attribution = input.url
        ? `— ${meta.join(" · ")} ([原文](${input.url}))`
        : `— ${meta.join(" · ")}`;
      parts.push(`\n${attribution}`);
    }
    return parts.join("\n");
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function drawRicePaperTexture(ctx, width, height) {
    ctx.save();
    let seed = 1337;
    const nextRand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    ctx.fillStyle = "rgba(122, 98, 72, 0.035)";
    for (let i = 0; i < 620; i += 1) {
      const x = nextRand() * width;
      const y = nextRand() * height;
      const w = 1 + nextRand() * 2.5;
      const h = 0.8 + nextRand() * 1.4;
      ctx.fillRect(x, y, w, h);
    }
    ctx.strokeStyle = "rgba(145, 118, 88, 0.045)";
    ctx.lineWidth = 0.6;
    for (let i = 0; i < 42; i += 1) {
      const x = nextRand() * width;
      const y = nextRand() * height;
      const len = 10 + nextRand() * 26;
      const angle = nextRand() * Math.PI;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSuiyueSeal(ctx, x, y, size, theme) {
    ctx.save();
    drawRoundedRect(ctx, x, y, size, size, 3);
    ctx.fillStyle = theme.sealBg;
    ctx.fill();
    ctx.strokeStyle = theme.sealInk;
    ctx.lineWidth = 1.2;
    drawRoundedRect(ctx, x + 2.5, y + 2.5, size - 5, size - 5, 2);
    ctx.stroke();

    ctx.fillStyle = theme.sealInk;
    ctx.font = `700 ${Math.round(size * 0.42)}px "Songti SC", "STSong", Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("随", x + size / 2, y + size * 0.34);
    ctx.fillText("阅", x + size / 2, y + size * 0.7);
    ctx.restore();
  }

  function paintThemeBackground(ctx, width, height, theme) {
    if (theme.id === "paper") {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, "#f7f2e8");
      grad.addColorStop(1, "#ede3d1");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      drawRicePaperTexture(ctx, width, height);

      // Subtle inner frame
      ctx.strokeStyle = "rgba(143, 32, 34, 0.16)";
      ctx.lineWidth = 1;
      ctx.strokeRect(22, 22, width - 44, height - 44);
      ctx.strokeStyle = "rgba(143, 32, 34, 0.08)";
      ctx.strokeRect(28, 28, width - 56, height - 56);
    } else if (theme.id === "midnight") {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, "#100f14");
      grad.addColorStop(0.55, "#191720");
      grad.addColorStop(1, "#121016");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Subtle vinyl radial sheen
      const glow = ctx.createRadialGradient(width * 0.78, height * 0.18, 12, width * 0.78, height * 0.18, width * 0.72);
      glow.addColorStop(0, "rgba(212, 180, 131, 0.13)");
      glow.addColorStop(1, "rgba(212, 180, 131, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      // Subtle vinyl rings in top-right corner
      ctx.save();
      ctx.strokeStyle = "rgba(212, 180, 131, 0.08)";
      ctx.lineWidth = 1;
      for (let r = 64; r <= 180; r += 24) {
        ctx.beginPath();
        ctx.arc(width - 42, 42, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = "rgba(212, 180, 131, 0.28)";
      ctx.lineWidth = 1;
      ctx.strokeRect(24, 24, width - 48, height - 48);
    } else if (theme.id === "swiss") {
      ctx.fillStyle = theme.bg;
      ctx.fillRect(0, 0, width, height);

      // Swiss editorial hairline column grid
      ctx.save();
      ctx.strokeStyle = "rgba(20, 20, 20, 0.05)";
      ctx.lineWidth = 1;
      const cols = 6;
      const step = (width - 72) / cols;
      for (let i = 0; i <= cols; i += 1) {
        const x = 36 + i * step;
        ctx.beginPath();
        ctx.moveTo(x, 28);
        ctx.lineTo(x, height - 28);
        ctx.stroke();
      }
      ctx.restore();

      // Bold Swiss vermilion top bar
      ctx.fillStyle = theme.accent;
      ctx.fillRect(36, 32, 48, 5);
    } else {
      // Aurora atmospheric gradient + frosted surface card
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, "#dbe8f4");
      grad.addColorStop(0.45, "#f1e6df");
      grad.addColorStop(1, "#dfece6");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      const orb1 = ctx.createRadialGradient(width * 0.2, height * 0.22, 10, width * 0.2, height * 0.22, width * 0.55);
      orb1.addColorStop(0, "rgba(255, 255, 255, 0.55)");
      orb1.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = orb1;
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      drawRoundedRect(ctx, 26, 26, width - 52, height - 52, 18);
      ctx.fillStyle = theme.cardBg;
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  function renderQuoteCardToCanvas(canvas, rawModel) {
    if (!canvas) return null;
    const model = rawModel?.mode === "dna" ? rawModel : buildQuoteCardModel(rawModel);
    if (model.mode === "dna") {
      return renderDnaCardToCanvas(canvas, model);
    }

    const theme = CARD_THEMES[model.theme] || CARD_THEMES.paper;
    const dpr = 2;
    const width = 540;
    const padX = 56;
    const innerWidth = width - padX * 2;
    const ctx = canvas.getContext("2d");

    // Measure quote & note first to compute dynamic editorial height cleanly without clipping.
    const quoteText = model.quote || "慢下来，读一篇值得记住的好文章。";
    const quoteFontSize = quoteText.length > 180 ? 20 : quoteText.length > 90 ? 23 : 27;
    const quoteLineHeight = Math.round(quoteFontSize * 1.62);
    const quoteFont = `500 ${quoteFontSize}px "Songti SC", "STSong", Georgia, "Times New Roman", serif`;

    ctx.font = quoteFont;
    const quoteLines = wrapEditorialText(quoteText, innerWidth, (str) => ctx.measureText(str).width).slice(0, 14);

    const noteFont = '400 14px "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.font = noteFont;
    const noteLines = model.note
      ? wrapEditorialText(model.note, innerWidth - 28, (str) => ctx.measureText(str).width).slice(0, 5)
      : [];

    const titleFont = '600 14px "Songti SC", "STSong", Georgia, serif';
    ctx.font = titleFont;
    const titleLines = model.showMeta && model.title
      ? wrapEditorialText(model.title, innerWidth - 64, (str) => ctx.measureText(str).width).slice(0, 2)
      : [];

    const topArea = 136;
    const quoteHeight = Math.max(quoteLineHeight * 2, quoteLines.length * quoteLineHeight);
    const noteHeight = noteLines.length ? 34 + noteLines.length * 23 + 22 : 0;
    const metaHeight = model.showMeta ? 78 + (titleLines.length > 1 ? 20 : 0) : 44;
    const footerHeight = 74;
    const height = Math.max(660, Math.min(960, topArea + quoteHeight + noteHeight + metaHeight + footerHeight));

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    paintThemeBackground(ctx, width, height, theme);

    // Header brand stamp
    ctx.fillStyle = theme.muted;
    ctx.font = '600 11px "PingFang SC", -apple-system, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const headerLabel = theme.id === "swiss"
      ? `SUIYUE ARCHIVE · ${model.date}`
      : `随阅摘录 · ${model.date}`;
    ctx.fillText(headerLabel, padX, theme.id === "swiss" ? 64 : 68);

    // Editorial opening quote mark
    ctx.fillStyle = theme.accent;
    ctx.font = '700 54px Georgia, "Times New Roman", serif';
    ctx.fillText("“", padX - 4, 128);

    // Quote body
    ctx.fillStyle = theme.quoteColor;
    ctx.font = quoteFont;
    let cursorY = 148;
    for (const line of quoteLines) {
      if (line) ctx.fillText(line, padX, cursorY);
      cursorY += quoteLineHeight;
    }

    // Personal reflection note
    if (noteLines.length) {
      cursorY += 14;
      const boxHeight = noteLines.length * 23 + 28;
      ctx.save();
      drawRoundedRect(ctx, padX, cursorY, innerWidth, boxHeight, 8);
      ctx.fillStyle = theme.id === "midnight" ? "rgba(212, 180, 131, 0.08)" : "rgba(143, 32, 34, 0.055)";
      ctx.fill();
      ctx.fillStyle = theme.accent;
      ctx.fillRect(padX, cursorY + 8, 3, boxHeight - 16);
      ctx.restore();

      ctx.fillStyle = theme.muted;
      ctx.font = noteFont;
      let noteY = cursorY + 23;
      for (const line of noteLines) {
        ctx.fillText(line, padX + 16, noteY);
        noteY += 23;
      }
      cursorY += boxHeight + 12;
    }

    // Divider before attribution / footer
    const footerRuleY = height - 118;
    ctx.strokeStyle = theme.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, footerRuleY);
    ctx.lineTo(width - padX, footerRuleY);
    ctx.stroke();

    // Source attribution
    if (model.showMeta && (titleLines.length || model.site)) {
      ctx.fillStyle = theme.text;
      ctx.font = titleFont;
      let metaY = footerRuleY + 28;
      for (const line of titleLines) {
        ctx.fillText(line, padX, metaY);
        metaY += 20;
      }
      if (model.site) {
        ctx.fillStyle = theme.muted;
        ctx.font = '400 12px "PingFang SC", -apple-system, sans-serif';
        ctx.fillText(model.site, padX, metaY + 2);
      }
    } else {
      ctx.fillStyle = theme.muted;
      ctx.font = '500 12px "Songti SC", "STSong", Georgia, serif';
      ctx.fillText("慢下来，读一篇", padX, footerRuleY + 34);
    }

    // Seal / Brand mark bottom right
    drawSuiyueSeal(ctx, width - padX - 38, footerRuleY + 18, 38, theme);

    // Micro caption
    ctx.fillStyle = theme.muted;
    ctx.font = '400 10px "PingFang SC", -apple-system, sans-serif';
    ctx.fillText("随阅 · Suiyue", padX, height - 34);

    return { width: width * dpr, height: height * dpr };
  }

  function renderDnaCardToCanvas(canvas, model) {
    const theme = CARD_THEMES[model.theme] || CARD_THEMES.paper;
    const dpr = 2;
    const width = 540;
    const height = 740;
    const padX = 52;
    const innerWidth = width - padX * 2;
    const ctx = canvas.getContext("2d");

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    paintThemeBackground(ctx, width, height, theme);

    // Top eyebrow
    ctx.fillStyle = theme.accent;
    ctx.font = '600 11px "PingFang SC", -apple-system, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(`SUIYUE READING LOG · ${model.date}`, padX, 66);

    // Editorial heading
    ctx.fillStyle = theme.quoteColor;
    ctx.font = '700 32px "Songti SC", "STSong", Georgia, serif';
    ctx.fillText("阅读回顾", padX, 118);

    // Calm rhythm summary
    ctx.fillStyle = theme.muted;
    ctx.font = '400 14px "PingFang SC", -apple-system, sans-serif';
    const summaryCopy = model.rhythm?.summary || model.persona?.description || "慢下来，读一篇。";
    const descLines = wrapEditorialText(summaryCopy, innerWidth, (s) => ctx.measureText(s).width).slice(0, 3);
    let y = 148;
    for (const line of descLines) {
      ctx.fillText(line, padX, y);
      y += 22;
    }

    // Highlight callout bar (top folders or book equivalent)
    const eqY = 212;
    ctx.save();
    drawRoundedRect(ctx, padX, eqY, innerWidth, 44, 8);
    ctx.fillStyle = theme.id === "midnight" ? "rgba(212, 180, 131, 0.12)" : "rgba(143, 32, 34, 0.08)";
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = theme.accent;
    ctx.font = '600 14px "Songti SC", "STSong", Georgia, serif';
    const topFolders = model.periodAll?.folderDistribution?.slice(0, 3) || [];
    const calloutText = topFolders.length
      ? `常读主题：${topFolders.map((f) => `${f.name} ${f.share}%`).join("  ·  ")}`
      : (model.milestones?.bookEquivalent?.label || "静默本地阅读记录");
    ctx.fillText(calloutText, padX + 16, eqY + 27);

    // 4-stat grid grounded in real reading data
    const totalArticles = Number(model.milestones?.totalEngagedArticles ?? model.milestones?.totalFinished ?? 0);
    const totalMins = Number(model.milestones?.totalReadingMinutes || 0);
    const durationLabel = totalMins >= 60 ? `${(totalMins / 60).toFixed(1).replace(/\.0$/, "")} 小时` : `${totalMins} 分钟`;
    const activeDays = Number(model.streak?.activeDaysTotal || model.periodAll?.activeDays || 0);
    const uniqueSources = Number(model.milestones?.uniqueSourcesCount || model.topSites?.length || 0);
    const stats = [
      { label: "读过文章", value: `${totalArticles} 篇`, sub: `知识库归档 ${model.milestones?.totalArchived ?? model.milestones?.totalFinished ?? 0} 篇` },
      { label: "停留时长", value: durationLabel, sub: `横跨 ${activeDays} 个阅读日` },
      { label: "读过来源", value: `${uniqueSources} 个`, sub: "跨媒体独立漫游" },
      { label: "留下摘录", value: `${model.milestones?.totalMarks || 0} 条`, sub: "划线与批注沉淀" }
    ];
    const cardW = (innerWidth - 14) / 2;
    const cardH = 82;
    stats.forEach((item, index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const sx = padX + col * (cardW + 14);
      const sy = 276 + row * (cardH + 12);
      ctx.save();
      drawRoundedRect(ctx, sx, sy, cardW, cardH, 8);
      ctx.fillStyle = theme.id === "midnight" ? "rgba(255, 255, 255, 0.04)" : "rgba(255, 255, 255, 0.52)";
      ctx.fill();
      ctx.strokeStyle = theme.rule;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = theme.muted;
      ctx.font = '500 11px "PingFang SC", -apple-system, sans-serif';
      ctx.fillText(item.label, sx + 14, sy + 24);
      ctx.fillStyle = theme.quoteColor;
      ctx.font = '700 22px "Songti SC", "STSong", Georgia, serif';
      ctx.fillText(item.value, sx + 14, sy + 52);
      ctx.fillStyle = theme.muted;
      ctx.font = '400 10px "PingFang SC", -apple-system, sans-serif';
      ctx.fillText(item.sub, sx + 14, sy + 70);
    });

    // 30-day activity heatmap strip
    const heatY = 478;
    ctx.fillStyle = theme.muted;
    ctx.font = '600 11px "PingFang SC", -apple-system, sans-serif';
    ctx.fillText("近 30 天阅读节律", padX, heatY);

    const cells = model.heatmap30d.length ? model.heatmap30d : Array.from({ length: 30 }, () => ({ level: 0 }));
    const cols = 15;
    const gap = 5;
    const cellSize = Math.floor((innerWidth - gap * (cols - 1)) / cols);
    const levelFills = theme.id === "midnight"
      ? ["rgba(255,255,255,0.06)", "rgba(212,180,131,0.28)", "rgba(212,180,131,0.52)", "rgba(212,180,131,0.78)", "#d4b483"]
      : ["rgba(120,105,90,0.11)", "rgba(143,32,34,0.25)", "rgba(143,32,34,0.48)", "rgba(143,32,34,0.72)", "#8f2022"];

    cells.forEach((cell, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = padX + col * (cellSize + gap);
      const cy = heatY + 14 + row * (cellSize + gap);
      drawRoundedRect(ctx, cx, cy, cellSize, cellSize, 4);
      ctx.fillStyle = levelFills[Math.max(0, Math.min(4, Number(cell.level || 0)))];
      ctx.fill();
    });

    // Top sources line
    const srcY = 582;
    if (model.topSites.length) {
      ctx.fillStyle = theme.muted;
      ctx.font = '600 11px "PingFang SC", -apple-system, sans-serif';
      ctx.fillText("常读来源", padX, srcY);
      ctx.fillStyle = theme.text;
      ctx.font = '500 13px "Songti SC", "STSong", Georgia, serif';
      const siteSummary = model.topSites.map((s) => `${s.name} (${s.count})`).join("  ·  ");
      const siteLines = wrapEditorialText(siteSummary, innerWidth, (s) => ctx.measureText(s).width).slice(0, 2);
      siteLines.forEach((line, idx) => {
        ctx.fillText(line, padX, srcY + 22 + idx * 20);
      });
    }

    // Footer divider & seal
    const footerRuleY = height - 92;
    ctx.strokeStyle = theme.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, footerRuleY);
    ctx.lineTo(width - padX, footerRuleY);
    ctx.stroke();

    ctx.fillStyle = theme.text;
    ctx.font = '600 14px "Songti SC", "STSong", Georgia, serif';
    ctx.fillText("随阅 · 慢下来，读一篇", padX, footerRuleY + 34);
    ctx.fillStyle = theme.muted;
    ctx.font = '400 11px "PingFang SC", -apple-system, sans-serif';
    ctx.fillText("本地隐私优先 · 个人阅读年轮", padX, footerRuleY + 54);

    drawSuiyueSeal(ctx, width - padX - 38, footerRuleY + 20, 38, theme);
    return { width: width * dpr, height: height * dpr };
  }

  function formatCompactWords(words) {
    const n = Math.max(0, Math.round(Number(words) || 0));
    if (n >= 10_000) return `${(n / 10_000).toFixed(1)} 万`;
    return n.toLocaleString("zh-CN");
  }

  // Interactive Modal Controller (browser environment only)
  const studioState = {
    configured: false,
    options: {},
    model: null,
    elements: {},
    opener: null,
    previewRaf: 0
  };

  function focusableInside(root) {
    if (!root) return [];
    return [...root.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    )].filter((el) => !el.closest(".hidden") && el.offsetParent !== null);
  }

  function schedulePreview() {
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      renderPreview();
      return;
    }
    if (studioState.previewRaf) return;
    studioState.previewRaf = window.requestAnimationFrame(() => {
      studioState.previewRaf = 0;
      renderPreview();
    });
  }

  function configure(options = {}) {
    studioState.options = options;
    if (studioState.configured || typeof document === "undefined") return;
    studioState.configured = true;
    const $ = (id) => document.getElementById(id);
    const e = {
      modal: $("quoteCardModal"),
      backdrop: $("quoteCardBackdrop"),
      close: $("closeQuoteCardModal"),
      canvas: $("quoteCardCanvas"),
      title: $("quoteCardModalTitle"),
      quoteFields: $("quoteCardEditFields"),
      quoteInput: $("quoteCardQuoteInput"),
      noteInput: $("quoteCardNoteInput"),
      clipNotice: $("quoteCardClipNotice"),
      metaToggle: $("quoteCardMetaToggle"),
      themes: $("quoteCardThemes"),
      downloadBtn: $("quoteCardDownloadButton"),
      copyImgBtn: $("quoteCardCopyImageButton"),
      copyMdBtn: $("quoteCardCopyMarkdownButton")
    };
    studioState.elements = e;
    if (!e.modal) return;

    e.close?.addEventListener("click", () => close());
    e.backdrop?.addEventListener("click", () => close());
    e.themes?.addEventListener("click", (event) => {
      const btn = event.target.closest?.("[data-card-theme]");
      if (!btn || !studioState.model) return;
      studioState.model.theme = btn.dataset.cardTheme;
      try {
        window.localStorage?.setItem("suiyue.quoteCardTheme", studioState.model.theme);
      } catch {
        // Ignore storage errors.
      }
      syncThemeButtons();
      renderPreview();
    });
    e.quoteInput?.addEventListener("input", () => {
      if (!studioState.model || studioState.model.mode !== "quote") return;
      studioState.model.quote = e.quoteInput.value;
      schedulePreview();
    });
    e.noteInput?.addEventListener("input", () => {
      if (!studioState.model || studioState.model.mode !== "quote") return;
      studioState.model.note = e.noteInput.value;
      schedulePreview();
    });
    e.metaToggle?.addEventListener("change", () => {
      if (!studioState.model || studioState.model.mode !== "quote") return;
      studioState.model.showMeta = Boolean(e.metaToggle.checked);
      renderPreview();
    });
    e.downloadBtn?.addEventListener("click", () => downloadPng());
    e.copyImgBtn?.addEventListener("click", () => copyImage());
    e.copyMdBtn?.addEventListener("click", () => copyMarkdown());
    document.addEventListener("keydown", (event) => {
      if (!isOpen()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === "Tab") {
        const items = focusableInside(e.modal);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || !e.modal.contains(document.activeElement))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    });
  }

  function savedTheme() {
    try {
      const stored = window.localStorage?.getItem("suiyue.quoteCardTheme");
      if (stored && CARD_THEMES[stored]) return stored;
    } catch {
      // Ignore storage errors.
    }
    return "paper";
  }

  function openQuoteCard(input = {}) {
    configure(studioState.options);
    const e = studioState.elements;
    if (!e.modal) return;
    studioState.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    studioState.model = buildQuoteCardModel({
      ...input,
      theme: input.theme || savedTheme()
    });
    if (e.title) e.title.textContent = "摘录卡片";
    e.quoteFields?.classList.remove("hidden");
    e.copyMdBtn?.classList.remove("hidden");
    if (e.quoteInput) e.quoteInput.value = studioState.model.quote;
    if (e.noteInput) e.noteInput.value = studioState.model.note;
    if (e.metaToggle) e.metaToggle.checked = studioState.model.showMeta;
    syncThemeButtons();
    e.modal.classList.remove("hidden");
    renderPreview();
    (e.quoteInput || e.close)?.focus({ preventScroll: true });
  }

  function openDnaCard(insights = {}) {
    configure(studioState.options);
    const e = studioState.elements;
    if (!e.modal) return;
    studioState.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    studioState.model = buildDnaCardModel(insights, { theme: savedTheme() });
    if (e.title) e.title.textContent = "阅读回顾卡片";
    e.quoteFields?.classList.add("hidden");
    e.copyMdBtn?.classList.add("hidden");
    e.clipNotice?.classList.add("hidden");
    syncThemeButtons();
    e.modal.classList.remove("hidden");
    renderPreview();
    (e.downloadBtn || e.close)?.focus({ preventScroll: true });
  }

  function close() {
    if (studioState.previewRaf && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(studioState.previewRaf);
      studioState.previewRaf = 0;
    }
    studioState.elements.modal?.classList.add("hidden");
    const opener = studioState.opener;
    studioState.opener = null;
    if (opener?.isConnected && opener.getClientRects?.().length) {
      opener.focus({ preventScroll: true });
    }
  }

  function isOpen() {
    return Boolean(studioState.elements.modal && !studioState.elements.modal.classList.contains("hidden"));
  }

  function syncThemeButtons() {
    const current = studioState.model?.theme || "paper";
    studioState.elements.themes?.querySelectorAll("[data-card-theme]").forEach((btn) => {
      const active = btn.dataset.cardTheme === current;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function updateClipNotice() {
    const notice = studioState.elements.clipNotice;
    if (!notice) return;
    if (!studioState.model || studioState.model.mode !== "quote") {
      notice.classList.add("hidden");
      notice.textContent = "";
      return;
    }
    const canvas = studioState.elements.canvas;
    const ctx = canvas?.getContext?.("2d");
    if (!ctx) return;
    ctx.font = '400 24px Georgia, "Songti SC", "STSong", serif';
    const quoteLines = wrapEditorialText(studioState.model.quote || "", 428, (t) => ctx.measureText(t).width);
    ctx.font = '400 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const noteLines = studioState.model.note
      ? wrapEditorialText(studioState.model.note, 400, (t) => ctx.measureText(t).width)
      : [];
    const clipped = [];
    if (quoteLines.length > 14) clipped.push("正文超出 14 行");
    if (noteLines.length > 5) clipped.push("批注超出 5 行");
    if (clipped.length) {
      notice.textContent = `内容较长（${clipped.join("、")}），超出部分不会出现在导出图片中。`;
      notice.classList.remove("hidden");
    } else {
      notice.textContent = "";
      notice.classList.add("hidden");
    }
  }

  function renderPreview() {
    if (!studioState.elements.canvas || !studioState.model) return;
    renderQuoteCardToCanvas(studioState.elements.canvas, studioState.model);
    updateClipNotice();
  }

  function notify(message) {
    studioState.options?.onStatus?.(message);
  }

  function downloadPng() {
    const canvas = studioState.elements.canvas;
    if (!canvas) return;
    const prefix = studioState.model?.mode === "dna" ? "suiyue-dna" : "suiyue-quote";
    const filename = buildExportFilename(prefix);
    const link = document.createElement("a");
    link.download = filename;
    link.href = canvas.toDataURL("image/png");
    link.click();
    notify(`已保存高清海报 ${filename}`);
  }

  async function copyImage() {
    const canvas = studioState.elements.canvas;
    if (!canvas) return;
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("无法生成图片");
      if (navigator.clipboard?.write && typeof window.ClipboardItem === "function") {
        await navigator.clipboard.write([new window.ClipboardItem({ "image/png": blob })]);
        notify("高清海报已复制到剪贴板，可直接粘贴分享。");
        return;
      }
      downloadPng();
      notify("当前环境不支持图片剪贴板，已为你保存 PNG 文件。");
    } catch {
      downloadPng();
      notify("剪贴板复制受限，已自动为你保存高清 PNG。");
    }
  }

  async function copyMarkdown() {
    if (!studioState.model || studioState.model.mode !== "quote") return;
    const md = formatMarkdownCitation(studioState.model);
    if (!md) {
      notify("请先输入要引用的金句文本。");
      return;
    }
    try {
      await navigator.clipboard.writeText(md);
      notify("已复制 Markdown 引文。");
    } catch {
      notify("无法写入剪贴板，请手动复制文本。");
    }
  }

  return {
    CARD_THEMES,
    buildDnaCardModel,
    buildExportFilename,
    buildQuoteCardModel,
    close,
    configure,
    copyImage,
    copyMarkdown,
    downloadPng,
    formatCardDate,
    formatMarkdownCitation,
    isOpen,
    openDnaCard,
    openQuoteCard,
    renderDnaCardToCanvas,
    renderQuoteCardToCanvas,
    wrapEditorialText
  };
});
