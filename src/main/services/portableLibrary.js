const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { normalizeHttpUrl } = require("./inputValidation");

const FORMAT = "suiyue-offline-library";
const VERSION = 1;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const TOKEN_TTL = 5 * 60 * 1000;
const decoder = new TextDecoder("utf-8", { fatal: true });
const digest = (value) => createHash("sha256").update(value).digest("hex");

class BackupError extends Error {
  constructor(code) {
    super("Offline library backup " + code);
    this.code = code;
  }
}

function isIso(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function itemFrom(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > 600 || raw.title.includes("\0") ||
      typeof raw.text !== "string" || !raw.text.trim() || raw.text.includes("\0") || raw.text.length > MAX_BYTES ||
      typeof raw.sourceUrl !== "string" || raw.sourceUrl.length > 4096 || !isIso(raw.savedAt)) {
    throw new BackupError("invalid");
  }
  let sourceUrl;
  try {
    sourceUrl = raw.sourceUrl ? normalizeHttpUrl(raw.sourceUrl, { label: "Backup source" }) : "";
  } catch { throw new BackupError("invalid"); }
  if (sourceUrl !== raw.sourceUrl) throw new BackupError("invalid");
  let place = null;
  if (raw.place !== null) {
    if (!raw.place || !Number.isSafeInteger(raw.place.offset) ||
        raw.place.offset <= 0 || raw.place.offset >= raw.text.length || !isIso(raw.place.savedAt)) throw new BackupError("invalid");
    place = { offset: raw.place.offset, savedAt: raw.place.savedAt };
  }
  return { title: raw.title, text: raw.text, sourceUrl, savedAt: raw.savedAt, place };
}

function makeBackup(rows, { createdAt = new Date().toISOString(), omitted = 0 } = {}) {
  const entries = [];
  let serializedSize = 256;
  for (const row of rows) {
    if (entries.length === MAX_ENTRIES) throw new BackupError("too-large");
    let sourceUrl = "";
    try { if (row.sourceUrl) sourceUrl = normalizeHttpUrl(row.sourceUrl, { label: "Backup source" }); }
    catch { /* Preserve readable text even when a legacy attribution is unusable. */ }
    if (sourceUrl.length > 4096) sourceUrl = "";
    const revision = row.hash || digest(row.text);
    const place = row.revision === revision && Number.isSafeInteger(row.offset) &&
      row.offset > 0 && row.offset < row.text.length && isIso(row.placeSavedAt)
      ? { offset: row.offset, savedAt: row.placeSavedAt } : null;
    const entry = itemFrom({ title: row.title?.trim() ? row.title : "未命名文章", text: row.text, sourceUrl,
      savedAt: isIso(row.savedAt) ? row.savedAt : createdAt, place });
    serializedSize += 1 + Buffer.byteLength(JSON.stringify(entry));
    if (serializedSize > MAX_BYTES) throw new BackupError("too-large");
    entries.push(entry);
  }
  if (!entries.length) throw new BackupError("empty");
  const data = { format: FORMAT, version: VERSION, createdAt, entries };
  const bytes = Buffer.from(JSON.stringify({ ...data, checksum: digest(JSON.stringify(data)) }) + "\n");
  if (bytes.length > MAX_BYTES) throw new BackupError("too-large");
  return { bytes, count: entries.length, omitted };
}

function parseBackup(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw new BackupError("invalid");
  if (bytes.byteLength > MAX_BYTES) throw new BackupError("too-large");
  let raw;
  try { raw = JSON.parse(decoder.decode(bytes)); } catch { throw new BackupError("invalid"); }
  if (!raw || raw.format !== FORMAT) throw new BackupError("invalid");
  if (raw.version !== VERSION) throw new BackupError("version");
  if (!isIso(raw.createdAt) || !Array.isArray(raw.entries) || !raw.entries.length) throw new BackupError("invalid");
  if (raw.entries.length > MAX_ENTRIES) throw new BackupError("too-large");
  const data = { format: FORMAT, version: VERSION, createdAt: raw.createdAt, entries: raw.entries.map(itemFrom) };
  if (digest(JSON.stringify(data)) !== raw.checksum) throw new BackupError("checksum");
  return data;
}

async function writeNewBackup(file, bytes) {
  // Same-filesystem staging and no-clobber final link. Never chmod the chosen
  // folder or alter a previous backup. A partial write is invisible to the reader.
  const stage = await fs.mkdtemp(path.join(path.dirname(file), ".suiyue-backup-"));
  const temp = path.join(stage, "working-copy");
  try {
    const output = await fs.open(temp, "wx", 0o600);
    try { await output.writeFile(bytes); await output.sync(); }
    finally { await output.close(); }
    try { await fs.link(temp, file); }
    catch (error) {
      if (error.code === "EEXIST") throw new BackupError("exists");
      if (["ENOTSUP", "EOPNOTSUPP", "EXDEV"].includes(error.code)) throw new BackupError("folder");
      throw error;
    }
  } finally {
    await fs.rm(stage, { force: true, recursive: true }).catch(() => {});
  }
}

const bookName = (date) => `随阅正文备份-${date.toISOString().replace(/[:.]/g, "-")}.json`;

function createBackupController({ database, saveDialog, write = writeNewBackup, now = () => new Date() }) {
  let staged = null;
  let exportPending = false;
  function clear() {
    clearTimeout(staged?.timer);
    staged = null;
  }
  return {
    clear,
    async export(window) {
      if (exportPending) return { cancelled: true };
      exportPending = true;
      try {
        if (!database.countPortableArticles().ready) return { error: "empty" };
        const choice = await saveDialog(window, { title: "保存随阅正文备份", defaultPath: bookName(now()), buttonLabel: "保存备份",
          filters: [{ name: "随阅正文备份", extensions: ["json"] }] });
        if (choice.canceled || !choice.filePath) return { cancelled: true };
        const selection = database.countPortableArticles();
        const backup = makeBackup(database.iteratePortableArticles(), { createdAt: now().toISOString(), omitted: selection.omitted });
        await write(choice.filePath, backup.bytes);
        return { count: backup.count, omitted: backup.omitted, name: path.basename(choice.filePath) };
      } catch (error) {
        return { error: error instanceof BackupError ? error.code : "write" };
      } finally { exportPending = false; }
    },
    prepare(bytes) {
      clear();
      try {
        const backup = parseBackup(bytes);
        const summary = database.previewPortableArticles(backup.entries);
        const token = randomUUID();
        const timer = setTimeout(clear, TOKEN_TTL);
        timer.unref();
        staged = { entries: backup.entries, token, timer, expires: now().getTime() + TOKEN_TTL };
        return { token, createdAt: backup.createdAt, ...summary };
      } catch (error) {
        return { error: error instanceof BackupError ? error.code : "read" };
      }
    },
    apply(token) {
      if (!staged || token !== staged.token || staged.expires <= now().getTime()) return { error: "expired" };
      // The database recomputes duplicates in the same transaction that writes new items.
      const { entries } = staged;
      try {
        const result = database.restorePortableArticles(entries);
        clear();
        return result;
      } catch {
        return { error: "restore" };
      }
    }
  };
}

module.exports = { createBackupController, makeBackup, parseBackup, writeNewBackup, MAX_BYTES, MAX_ENTRIES };
