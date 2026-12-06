const fs = require("node:fs/promises");
const path = require("node:path");
const { writeJsonAtomic } = require("./jsonFile");

const DEFAULT_MODEL = "qwen/qwen3.6-27b";
const READER_THEMES = new Set(["paper", "sepia", "dusk", "ink"]);
const isReaderTheme = (value) => READER_THEMES.has(value);

class SecureSettingsStore {
  constructor(userDataPath, { safeStorage, writeJson } = {}) {
    this.filePath = path.join(userDataPath, "secure-settings.json");
    this.safeStorage = safeStorage || null;
    this.writeJson = writeJson || writeJsonAtomic;
    this.queue = Promise.resolve();
  }

  enqueue(work) {
    const run = this.queue.then(work, work);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  flush() { return this.queue; }

  async load() {
    return this.enqueue(() => this.loadUnlocked());
  }

  async loadUnlocked() {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        groqEncryptedKey: typeof parsed.groqEncryptedKey === "string" ? parsed.groqEncryptedKey : "",
        groqModel: typeof parsed.groqModel === "string" && parsed.groqModel ? parsed.groqModel : DEFAULT_MODEL,
        translationConsent: parsed.translationConsent === true,
        readerFontSize: clampNumber(parsed.readerFontSize, 16, 28, 20),
        readerWidth: clampNumber(parsed.readerWidth, 560, 1040, 720),
        readerTheme: isReaderTheme(parsed.readerTheme) ? parsed.readerTheme : null
      };
    } catch (error) {
      if (error.code === "ENOENT") {
        return {
          version: 1,
          groqEncryptedKey: "",
          groqModel: DEFAULT_MODEL,
          translationConsent: false,
          readerFontSize: 20,
          readerWidth: 720,
          readerTheme: null
        };
      }
      throw error;
    }
  }

  async persist(settings) {
    await this.writeJson(this.filePath, settings);
    await fs.chmod(this.filePath, 0o600);
  }

  async getGroqApiKey() {
    return this.enqueue(async () => {
      const environmentKey = String(process.env.GROQ_API_KEY || "").trim();
      if (environmentKey) return environmentKey;
      const settings = await this.loadUnlocked();
      if (!settings.groqEncryptedKey || !this.canEncrypt()) return "";
      try {
        return this.safeStorage.decryptString(Buffer.from(settings.groqEncryptedKey, "base64"));
      } catch {
        return "";
      }
    });
  }

  async saveGroqApiKey(apiKey) {
    const normalized = String(apiKey || "").trim();
    if (normalized && (normalized.length < 20 || /\s/.test(normalized))) {
      throw new Error("Groq API key format is invalid");
    }
    if (normalized && !this.canEncrypt()) {
      throw new Error("Secure credential storage is unavailable; use GROQ_API_KEY instead");
    }
    return this.enqueue(async () => {
      const settings = await this.loadUnlocked();
      settings.groqEncryptedKey = normalized
        ? this.safeStorage.encryptString(normalized).toString("base64")
        : "";
      await this.persist(settings);
      return this.publicSettingsFrom(settings);
    });
  }

  async getModel() {
    return this.enqueue(async () => {
      return String(process.env.GROQ_MODEL || "").trim() || (await this.loadUnlocked()).groqModel || DEFAULT_MODEL;
    });
  }

  async saveGroqModel(model) {
    const normalized = String(model || "").trim();
    if (normalized && (normalized.length > 120 || /\s/.test(normalized))) {
      throw new Error("Groq model name is invalid");
    }
    return this.enqueue(async () => {
      const settings = await this.loadUnlocked();
      settings.groqModel = normalized || DEFAULT_MODEL;
      await this.persist(settings);
      return this.publicSettingsFrom(settings);
    });
  }

  async saveTranslationConsent(enabled) {
    if (typeof enabled !== "boolean") throw new Error("Translation consent must be a boolean");
    return this.enqueue(async () => {
      const settings = await this.loadUnlocked();
      settings.translationConsent = enabled;
      await this.persist(settings);
      return this.publicSettingsFrom(settings);
    });
  }

  async saveReaderPreferences(patch = {}) {
    return this.enqueue(async () => {
      const settings = await this.loadUnlocked();
      if (patch.fontSize !== undefined) {
        settings.readerFontSize = clampNumber(patch.fontSize, 16, 28, settings.readerFontSize);
      }
      if (patch.width !== undefined) {
        settings.readerWidth = clampNumber(patch.width, 560, 1040, settings.readerWidth);
      }
      if (isReaderTheme(patch.theme)) settings.readerTheme = patch.theme;
      await this.persist(settings);
      return readerSettingsFrom(settings);
    });
  }

  async getReaderSettings() {
    return this.enqueue(async () => readerSettingsFrom(await this.loadUnlocked()));
  }

  async getPublicSettings() {
    return this.enqueue(async () => this.publicSettingsFrom(await this.loadUnlocked()));
  }

  publicSettingsFrom(settings) {
    const environmentConfigured = Boolean(String(process.env.GROQ_API_KEY || "").trim());
    const secureStorageAvailable = this.canEncrypt();
    return {
      configured: environmentConfigured || Boolean(settings.groqEncryptedKey && secureStorageAvailable),
      source: environmentConfigured ? "environment" : settings.groqEncryptedKey ? "secure-storage" : "none",
      model: String(process.env.GROQ_MODEL || "").trim() || settings.groqModel || DEFAULT_MODEL,
      secureStorageAvailable,
      ...readerSettingsFrom(settings)
    };
  }

  canEncrypt() {
    const hasCryptoMethods = Boolean(
      this.safeStorage?.encryptString &&
      this.safeStorage?.decryptString
    );
    if (!hasCryptoMethods) return false;
    if (typeof this.safeStorage.isEncryptionAvailable === "function") {
      try {
        return Boolean(this.safeStorage.isEncryptionAvailable());
      } catch {
        return false;
      }
    }
    return ["darwin", "win32"].includes(process.platform);
  }
}

function readerSettingsFrom(settings) {
  return {
    translationConsent: settings.translationConsent === true,
    readerPreferences: {
      fontSize: clampNumber(settings.readerFontSize, 16, 28, 20),
      width: clampNumber(settings.readerWidth, 560, 1040, 720),
      theme: isReaderTheme(settings.readerTheme) ? settings.readerTheme : null
    }
  };
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

module.exports = {
  SecureSettingsStore,
  DEFAULT_MODEL,
  isReaderTheme
};
