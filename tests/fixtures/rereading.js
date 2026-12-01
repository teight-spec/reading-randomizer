// Synthetic, deterministic. Never call this on an existing profile.
const timestamp = "2026-11-02T12:00:00.000Z";
const term = "青岬 17%_";
const ending = "两小时后，灯塔旁的雾散了。";
const notes = [
  "到海岸时潮水刚刚退去。被海草牵住的小贝壳还湿着，每走几步，就能看见石缝里安静的水。",
  "雾先落在远处的沙洲上，岸边反倒能看得很清。我们暂停了计时，等一艘小船沿着航标慢慢通过。",
  "管理员翻开前一日的记录，让我们注意礁石上的一条浅色细线。长年观察海岸的人不只看水，也看它退去后留下的东西。",
  "午后的海风绕过灯塔，草坡上有一小片地方始终平静。我们把两处观察写在同一页，以免事后将它们混在一起。"
];
const logbook = Array.from({length:90}, (_, i) => notes[i % notes.length]).join("\n\n");
const archiveBody = [logbook, term + " 是航海图上的观测编号。", "潮水刚过岸标时，我们在青岬 17%_ 重新读了一次数。", "The literal label is <样本> & terrain.", ending].join("\n\n");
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
