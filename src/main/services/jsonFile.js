const fs = require("node:fs/promises");
const path = require("node:path");

async function writeJsonAtomic(filePath, data) {
  const startedAt = Date.now();
  const dir = path.dirname(filePath);
  const tempPath = path.join(
    dir,
    `${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  );
  const text = JSON.stringify(data, null, 2);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await fs.chmod(dir, 0o700);
  } catch {
    // The app can still continue when an existing parent directory is not chmod-able.
  }
  try {
    await fs.writeFile(tempPath, text, { encoding: "utf8", mode: 0o600 });
    await fs.chmod(tempPath, 0o600);
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
  return {
    path: filePath,
    tempPath,
    bytes: Buffer.byteLength(text, "utf8"),
    durationMs: Date.now() - startedAt,
    writtenAt: new Date().toISOString()
  };
}

async function backupCorruptedFile(filePath, { onError } = {}) {
  const backupPath = `${filePath}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.rename(filePath, backupPath);
    return backupPath;
  } catch (error) {
    if (typeof onError === "function") {
      onError(error, backupPath);
    }
    return null;
  }
}

function createSerialQueue() {
  let tail = Promise.resolve();
  return function enqueue(task) {
    const operation = tail.catch(() => {}).then(task);
    tail = operation.catch(() => {});
    return operation;
  };
}

module.exports = {
  backupCorruptedFile,
  createSerialQueue,
  writeJsonAtomic
};
