const fs = require("node:fs/promises");
const path = require("node:path");
const { backupCorruptedFile, createSerialQueue, writeJsonAtomic } = require("./jsonFile");
const { createState } = require("./readingLoopState");

class ReadingLoopStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, "reading-loop.json");
    this.enqueue = createSerialQueue();
  }

  load() {
    // Parsing an invalid document can write a fresh state. Serialize the read
    // too so that recovery never overwrites a concurrent bookmark write.
    return this.enqueue(() => this.loadUnlocked());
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
    await backupCorruptedFile(this.filePath);
    const fresh = createState();
    await this.saveUnlocked(fresh).catch(() => {});
    return fresh;
  }

  save(state) {
    return this.enqueue(() => this.saveUnlocked(state));
  }

  async saveUnlocked(state) {
    await writeJsonAtomic(this.filePath, state || createState());
    return state;
  }

  async mutate(mutator) {
    return this.enqueue(async () => {
      const current = await this.loadUnlocked();
      const result = await mutator(current);
      const next = result?.state || result || current;
      await this.saveUnlocked(next);
      return result && Object.prototype.hasOwnProperty.call(result, "state") ? result : { state: next };
    });
  }
}

module.exports = {
  ReadingLoopStore
};
