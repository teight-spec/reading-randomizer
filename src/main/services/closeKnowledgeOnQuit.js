async function closeKnowledgeOnQuit({ flush, close, timeoutMs = 2000 } = {}) {
  const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : 2000;
  let flushed = false;
  let flushError = null;
  let timer = null;
  try {
    await Promise.race([
      Promise.resolve().then(async () => {
        if (typeof flush === "function") await flush();
        flushed = true;
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("progress-flush-timeout")), limit);
      })
    ]);
  } catch (error) {
    flushError = error;
  } finally {
    clearTimeout(timer);
  }
  if (typeof close === "function") await Promise.resolve().then(() => close());
  return { flushed, flushError };
}

module.exports = { closeKnowledgeOnQuit };
