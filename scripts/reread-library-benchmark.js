const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const clock = require("node:perf_hooks").performance;
const { KnowledgeDatabase } = require("../src/main/services/knowledgeDatabase");
const { seed, timestamp, term } = require("../tests/fixtures/rereading");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "suiyue-library-bench-"));
const db = new KnowledgeDatabase(temp);
try {
  seed(db);
  const body = "一次沿海地形考察的记录。 ".repeat(120) + "结尾";
  const stmt = db.db.prepare(`INSERT INTO articles (canonical_url,original_url,title,completed_at,created_at,
    updated_at,content_text,content_html) VALUES (?,?,?,?,?,?,?,?)`);
  db.transaction(() => {
    for (let id = 138; id <= 2500; id++) {
      const url = "https://sample.invalid/scale/" + id;
      stmt.run(url,url,"海岸 " + id,timestamp,timestamp,timestamp,body,"<p>" + body + "</p>");
    }
  });
  function medianTime(fn) {
    fn(); // Warm the database; deliberately not a cold-start benchmark.
    const times=[];
    for (let i=0; i<10; i++) {
      const start=clock.now(); fn(); times.push(clock.now()-start);
    }
    times.sort((a,b)=>a-b);
    return Number(((times[4]+times[5])/2).toFixed(2));
  }
  const bytes = data => Buffer.byteLength(JSON.stringify(data));
  const report = {
    rows:db.getStats().total,
    fullDetailBytes:bytes(db.getArticle(1)),
    overviewBytes:bytes(db.getArticle(1,{includeBody:false})),
    medianPageMs:medianTime(()=>db.listLibraryPage({limit:40})),
    medianRareSearchMs:medianTime(()=>assert.equal(db.listLibraryPage({limit:40,query:term}).articles.length,1)),
    medianAbsentSearchMs:medianTime(()=>assert.equal(db.listLibraryPage({limit:40,query:"完全不存在"}).articles.length,0)),
    description:"2,500 deterministic synthetic articles; ten warm reads; no writes during measurements."
  };
  console.log(JSON.stringify(report,null,2));
} finally {
  db.close();
  fs.rmSync(temp,{recursive:true,force:true});
}
