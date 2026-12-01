const fs = require("node:fs/promises");
const path = require("node:path");
const { writeJsonAtomic } = require("./jsonFile");
const { createState } = require("./readingLoopState");

class ReadingLoopStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, "reading-loop.json");
    this.operationPromise = Promise.resolve();
  }

  async load() {
    await this.operationPromise.catch(() => {});
    return this.loadUnlocked();
  }

  async loadUnlocked() {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return this.recoverCorruptedState(new Error("reading-loop root must be an object"));
      }
      return { ...createState(), ...parsed };
    } catch (error) {
      if (error.code === "ENOENT") return createState();
      if (error instanceof SyntaxError) {
        return this.recoverCorruptedState(error);
      }
      throw error;
    }
  }

  async recoverCorruptedState(_error) {
    const backupPath = `${this.filePath}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    try {
      await fs.rename(this.filePath, backupPath);
    } catch {
      // Best-effort backup of corrupted loop state.
    }
    const fresh = createState();
    await this.save(fresh).catch(() => {});
    return fresh;
  }

  async save(state) {
    await writeJsonAtomic(this.filePath, state || createState());
    return state;
  }

  async mutate(mutator) {
    const operation = this.operationPromise.catch(() => {}).then(async () => {
      const current = await this.loadUnlocked();
      const result = await mutator(current);
      const next = result?.state || result || current;
      await this.save(next);
      return result && Object.prototype.hasOwnProperty.call(result, "state") ? result : { state: next };
    });
    this.operationPromise = operation.catch(() => {});
    return operation;
  }
}

module.exports = {
  ReadingLoopStore
};
