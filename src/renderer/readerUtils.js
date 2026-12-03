(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.ReaderUtils = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function escapeHtml(text = "") {
    return String(text)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function formatBytes(bytes = 0) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }
    return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
  }

  function compactTitle(title = "") {
    return String(title || "")
      .replace(/\s*\|\s*.*$/u, "")
      .replace(/\s*-\s*(Homepage|Home|Latest).*$/iu, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function hostFromUrl(url = "") {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  }

  function faviconLabel(text = "") {
    return (String(text).trim()[0] || "?").toUpperCase();
  }

  function normalizeComparableUrl(url = "") {
    try {
      const parsed = new URL(url);
      parsed.hash = "";
      return parsed.toString();
    } catch {
      return url;
    }
  }

  function estimateReadingMinutes(text) {
    const normalized = String(text || "").trim();
    if (!normalized) return 1;
    const cjkCharacters = (normalized.match(/[\u3400-\u9fff]/g) || []).length;
    const latinWords = normalized.replace(/[\u3400-\u9fff]/g, " ").split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(cjkCharacters / 420 + latinWords / 220));
  }

  function formatReadingDuration(milliseconds = 0) {
    const totalSeconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
    if (totalSeconds < 60) return `${totalSeconds} 秒`;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
  }

  function localizeReadingError(message, fallback = "暂时没有找到可阅读的文章，请添加来源或稍后重试。") {
    const normalized = String(message || "").toLowerCase();
    if (!normalized) return fallback;
    if (normalized.includes("no reading sources")) return "还没有阅读来源，请添加网站或导入书签。";
    if (normalized.includes("no valid article") || normalized.includes("no article")) {
      return "暂时没有找到适合阅读的文章，请稍后再试。";
    }
    if (normalized.includes("timeout")) return "文章加载超时，请稍后再试。";
    return fallback;
  }

  function formatInsightsWords(words = 0) {
    const n = Math.max(0, Math.round(Number(words) || 0));
    if (n >= 10_000) return `${(n / 10_000).toFixed(1)} 万字`;
    return `${n.toLocaleString("zh-CN")} 字`;
  }

  function formatRelativeRecallDate(value) {
    const ts = Date.parse(value || "");
    if (!Number.isFinite(ts)) return "";
    const days = Math.max(0, Math.floor((Date.now() - ts) / 86_400_000));
    if (days === 0) return "今天";
    if (days === 1) return "昨天";
    if (days < 30) return `${days} 天前`;
    return new Date(ts).toLocaleDateString("zh-CN");
  }

  return {
    clamp,
    compactTitle,
    escapeHtml,
    estimateReadingMinutes,
    faviconLabel,
    formatBytes,
    formatInsightsWords,
    formatReadingDuration,
    formatRelativeRecallDate,
    hostFromUrl,
    localizeReadingError,
    normalizeComparableUrl,
    sleep
  };
});
