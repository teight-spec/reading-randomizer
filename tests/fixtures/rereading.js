// Synthetic, deterministic. Never call this on an existing profile.
const timestamp = "2026-11-02T12:00:00.000Z";
const term = "青岬 17%_";
const ending = "两小时后，灯塔旁的雾散了。";
const archiveBody = ["秋潮观察手记。".repeat(550), term + " 是观察点 A。", "点位二：青岬 17%_。", "The literal label is <样本> & terrain.", ending].join("\n\n");
function seed(database) {
  if (database.getStats().total !== 0) throw new Error("Fixture requires an empty temporary archive");
  const stmt = database.db.prepare(`INSERT INTO articles
    (canonical_url, original_url, title, author, site_title, content_text, content_html,
     completed_at, created_at, updated_at, knowledge_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insert = (i, when = timestamp) => {
    const text = i === 1 ? archiveBody : i === 2 ? null : "季刊的观测记录 " + i;
    const url = "https://sample.invalid/notes/" + i;
    stmt.run(url, url, i === 1 ? "追着潮汐的灯塔" : "采样笔记 " + i,
      "Writer " + i, "潮汐季刊", text, text ? "<p>静态图文</p>" : null, when, when, when, text ? "pending_analysis" : "content_missing");
  };
  database.transaction(() => { for (let i = 1; i <= 137; i++) insert(i); });
  return insert;
}
module.exports = { seed, timestamp, term, ending, archiveBody };
