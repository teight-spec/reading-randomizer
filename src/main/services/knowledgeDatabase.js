const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isResumePromptRange } = require("../../renderer/readingAnchor");
const { sanitizeArticleHtml } = require("./htmlSanitizer");
const { normalizeHttpUrl } = require("./inputValidation");

const DEFAULT_CATEGORIES = [
  { slug: "world-politics", name: "国际与政治" },
  { slug: "business-economy", name: "商业与经济" },
  { slug: "technology-ai", name: "科技与 AI" },
  { slug: "society-public", name: "社会与公共议题" },
  { slug: "culture-literature", name: "文化与文学" },
  { slug: "fashion-design", name: "时尚与设计" },
  { slug: "science-environment", name: "科学与环境" },
  { slug: "people-ideas", name: "人物与思想" }
];

const READ_THRESHOLDS = {
  activeMs: 180_000,
  scrollDepth: 0.9,
  bottomDwellMs: 5_000
};

const RECENT_READ_LIMIT = 50;
const QUEUE_COPY_MAX_BYTES = 2 * 1024 * 1024;
const QUEUE_STORAGE_MAX_BYTES = 32 * 1024 * 1024;
// Persisted archive snapshots are normalized on ingest. Never project their full bodies in a list.
const HAS_TEXT = "length(trim(a.content_text, char(9, 10, 13, 32))) > 0";
const HAS_HTML = "length(trim(a.content_html, char(9, 10, 13, 32))) > 0";
const SHELF_ARCHIVE_ID = `COALESCE(CASE WHEN ${HAS_TEXT} THEN a.id END,
  (SELECT p.id FROM articles p WHERE p.original_url IN (s.article_url, s.canonical_url)
     AND length(trim(p.content_text, char(9, 10, 13, 32))) > 0
     ORDER BY p.completed_at DESC, p.id DESC LIMIT 1))`;
function storedTextFlags(hasText, hasHtml) {
  return { snapshotSaved: Boolean(hasText && hasHtml), offlineReadable: Boolean(hasText), contentLabel: hasText ? null : "正文未保存" };
}

class KnowledgeDatabase {
  constructor(userDataPath, { DatabaseSyncImpl } = {}) {
    const DatabaseSync = DatabaseSyncImpl || require("node:sqlite").DatabaseSync;
    fs.mkdirSync(userDataPath, { recursive: true, mode: 0o700 });
    this.filePath = path.join(userDataPath, "reading-knowledge.db");
    this.db = new DatabaseSync(this.filePath, { timeout: 5000 });
    try {
      this.initialize();
      this.tightenPermissions();
    } catch (error) {
      try { this.db.close(); } catch { /* Preserve the original opening error. */ }
      this.db = null;
      throw error;
    }
  }

  initialize() {
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec("PRAGMA secure_delete = ON");
    this.db.exec("PRAGMA wal_autocheckpoint = 500");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS queued_reading_copies (
        canonical_url TEXT PRIMARY KEY,
        reader_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reading_sessions (
        session_id TEXT PRIMARY KEY,
        article_url TEXT NOT NULL,
        article_title TEXT,
        started_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        active_ms INTEGER NOT NULL DEFAULT 0,
        max_scroll_depth REAL NOT NULL DEFAULT 0,
        bottom_dwell_ms INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS reading_sessions_url_idx
        ON reading_sessions(article_url);

      CREATE TABLE IF NOT EXISTS articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_url TEXT NOT NULL UNIQUE,
        original_url TEXT NOT NULL,
        site_id TEXT,
        site_title TEXT,
        site_domain TEXT,
        title TEXT NOT NULL,
        author TEXT,
        published_at TEXT,
        language TEXT,
        excerpt TEXT,
        content_html TEXT,
        content_text TEXT,
        content_hash TEXT,
        active_reading_ms INTEGER NOT NULL DEFAULT 0,
        max_scroll_depth REAL NOT NULL DEFAULT 0,
        knowledge_status TEXT NOT NULL DEFAULT 'pending_analysis',
        completed_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS articles_completed_idx
        ON articles(completed_at DESC);
      CREATE INDEX IF NOT EXISTS articles_library_page_idx
        ON articles(completed_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS articles_status_idx
        ON articles(knowledge_status);
      CREATE INDEX IF NOT EXISTS articles_portable_identity_idx
        ON articles(original_url, content_hash);

      CREATE TABLE IF NOT EXISTS reread_places (
        article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
        revision TEXT NOT NULL,
        text_offset INTEGER NOT NULL CHECK (text_offset >= 0),
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS reread_places_latest_idx ON reread_places(updated_at DESC, article_id DESC);

      CREATE TABLE IF NOT EXISTS summaries (
        article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
        thesis TEXT NOT NULL,
        key_points_json TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        why_it_matters TEXT NOT NULL,
        entities_json TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt_version TEXT NOT NULL,
        source_hash TEXT,
        generated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL UNIQUE,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS article_categories (
        article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        is_primary INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT 'ai',
        confidence REAL,
        PRIMARY KEY(article_id, category_id)
      );

      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE
      );

      CREATE TABLE IF NOT EXISTS article_tags (
        article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
        tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        source TEXT NOT NULL DEFAULT 'ai',
        confidence REAL,
        PRIMARY KEY(article_id, tag_id)
      );

      CREATE TABLE IF NOT EXISTS analysis_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        article_id INTEGER NOT NULL UNIQUE REFERENCES articles(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS analysis_jobs_status_idx
        ON analysis_jobs(status, next_attempt_at);
    `);

    const insertCategory = this.db.prepare(`
      INSERT OR IGNORE INTO categories(slug, name, sort_order)
      VALUES (?, ?, ?)
    `);
    DEFAULT_CATEGORIES.forEach((category, index) => {
      insertCategory.run(category.slug, category.name, index);
    });
    this.db.prepare(`
      INSERT OR IGNORE INTO schema_migrations(version, applied_at)
      VALUES (1, ?)
    `).run(nowIso());
    this.db.prepare(`
      UPDATE analysis_jobs
      SET status = 'pending', updated_at = ?
      WHERE status = 'running'
    `).run(nowIso());
    this.applyMigrations();
  }

  applyMigrations() {
    const migrations = [
      {
        version: 2,
        up: () => this.db.exec(`
          CREATE INDEX IF NOT EXISTS articles_site_idx
            ON articles(site_domain, completed_at DESC);
          CREATE INDEX IF NOT EXISTS reading_sessions_completed_idx
            ON reading_sessions(completed_at, last_seen_at DESC);
        `)
      },
      {
        version: 3,
        up: () => this.db.exec(`
          ALTER TABLE reading_sessions ADD COLUMN site_id TEXT;
          ALTER TABLE reading_sessions ADD COLUMN site_title TEXT;
          ALTER TABLE reading_sessions ADD COLUMN site_domain TEXT;
          ALTER TABLE reading_sessions ADD COLUMN progress_percent REAL NOT NULL DEFAULT 0;
          ALTER TABLE reading_sessions ADD COLUMN anchor_json TEXT;
          CREATE TABLE IF NOT EXISTS reading_shelf (
            kind TEXT NOT NULL,
            canonical_url TEXT NOT NULL,
            article_url TEXT NOT NULL,
            article_title TEXT NOT NULL,
            site_id TEXT,
            site_title TEXT,
            site_domain TEXT,
            progress_percent REAL NOT NULL DEFAULT 0,
            anchor_json TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (kind, canonical_url)
          );
          CREATE INDEX IF NOT EXISTS reading_shelf_recent_idx
            ON reading_shelf(kind, updated_at DESC);
        `)
      }
    ];
    const row = this.db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations").get();
    const currentVersion = Number(row?.version || 0);
    const pending = migrations.filter((migration) => migration.version > currentVersion);
    if (!pending.length) return;
    this.backupBeforeMigration(currentVersion);
    for (const migration of pending) {
      this.transaction(() => {
        migration.up();
        this.db.prepare(`
          INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)
        `).run(migration.version, nowIso());
      });
    }
  }

  backupBeforeMigration(currentVersion) {
    const articleCount = Number(this.db.prepare("SELECT COUNT(*) AS total FROM articles").get()?.total || 0);
    if (!articleCount || !fs.existsSync(this.filePath)) return null;
    const backupPath = `${this.filePath}.backup-v${currentVersion}`;
    if (fs.existsSync(backupPath)) return backupPath;
    this.db.exec("PRAGMA wal_checkpoint(FULL)");
    fs.copyFileSync(this.filePath, backupPath, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(backupPath, 0o600);
    return backupPath;
  }

  tightenPermissions() {
    for (const filePath of [this.filePath, `${this.filePath}-wal`, `${this.filePath}-shm`]) {
      try {
        if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o600);
      } catch {
        // The database remains usable if the platform refuses a permission change.
      }
    }
  }

  recordProgress(payload = {}, cachedItem = null) {
    if (!this.isOpen()) {
      return {
        ignored: true,
        reason: "closed",
        articleId: null,
        completed: false,
        newlyCompleted: false,
        analysisQueued: false
      };
    }
    const progress = normalizeProgress(payload);
    const canonicalUrl = normalizeUrl(cachedItem?.article?.url || progress.articleUrl);
    if (!canonicalUrl) throw new Error("A valid article URL is required");

    return this.transaction(() => {
      this.db.prepare(`
        INSERT INTO reading_sessions(
          session_id, article_url, article_title, started_at, last_seen_at,
          active_ms, max_scroll_depth, bottom_dwell_ms,
          site_id, site_title, site_domain, progress_percent, anchor_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          article_url = excluded.article_url,
          article_title = excluded.article_title,
          last_seen_at = excluded.last_seen_at,
          active_ms = MAX(reading_sessions.active_ms, excluded.active_ms),
          max_scroll_depth = MAX(reading_sessions.max_scroll_depth, excluded.max_scroll_depth),
          bottom_dwell_ms = MAX(reading_sessions.bottom_dwell_ms, excluded.bottom_dwell_ms),
          site_id = COALESCE(excluded.site_id, reading_sessions.site_id),
          site_title = COALESCE(excluded.site_title, reading_sessions.site_title),
          site_domain = COALESCE(excluded.site_domain, reading_sessions.site_domain),
          progress_percent = excluded.progress_percent,
          anchor_json = COALESCE(excluded.anchor_json, reading_sessions.anchor_json)
      `).run(
        progress.sessionId,
        canonicalUrl,
        progress.articleTitle,
        progress.startedAt,
        nowIso(),
        progress.activeMs,
        progress.maxScrollDepth,
        progress.bottomDwellMs,
        progress.siteId || null,
        progress.siteTitle || null,
        progress.siteDomain || null,
        progress.progressPercent,
        progress.anchorJson
      );

      const totals = this.db.prepare(`
        SELECT
          COALESCE(SUM(active_ms), 0) AS active_ms,
          COALESCE(MAX(max_scroll_depth), 0) AS max_scroll_depth,
          COALESCE(SUM(bottom_dwell_ms), 0) AS bottom_dwell_ms,
          MAX(completed_at) AS completed_at
        FROM reading_sessions
        WHERE article_url = ?
      `).get(canonicalUrl);
      const existing = this.db.prepare("SELECT id, knowledge_status FROM articles WHERE canonical_url = ?").get(canonicalUrl);

      let articleId = existing?.id || null;
      if (existing) {
        this.db.prepare(`
          UPDATE articles
          SET active_reading_ms = MAX(active_reading_ms, ?),
              max_scroll_depth = MAX(max_scroll_depth, ?),
              updated_at = ?
          WHERE id = ?
        `).run(Number(totals.active_ms), Number(totals.max_scroll_depth), nowIso(), existing.id);
      }

      const article = articleId
        ? this.db.prepare("SELECT knowledge_status FROM articles WHERE id = ?").get(articleId)
        : null;
      this.db.prepare(`
        UPDATE reading_shelf
        SET progress_percent = ?,
            anchor_json = COALESCE(?, anchor_json),
            updated_at = CASE WHEN kind = 'recent' THEN ? ELSE updated_at END
        WHERE canonical_url = ?
      `).run(progress.progressPercent, progress.anchorJson, nowIso(), canonicalUrl);
      return {
        articleId,
        completed: false,
        newlyCompleted: false,
        analysisQueued: false,
        activeMs: Number(totals.active_ms),
        maxScrollDepth: Number(totals.max_scroll_depth),
        bottomDwellMs: Number(totals.bottom_dwell_ms),
        knowledgeStatus: article?.knowledge_status || null,
        thresholds: READ_THRESHOLDS,
        removedFromLater: null
      };
    });
  }

  archiveCrossedReading({ cachedItem = null, progress = {}, crossedAt = Date.now() } = {}) {
    const articleUrl = cachedItem?.article?.url || progress.articleUrl;
    const canonicalUrl = normalizeUrl(articleUrl);
    if (!canonicalUrl) throw new Error("A valid article URL is required");
    const payload = {
      articleUrl: canonicalUrl,
      articleTitle: truncate(cleanText(progress.articleTitle || cachedItem?.readerArticle?.title || cachedItem?.article?.title || articleUrl), 500),
      siteId: truncate(cleanText(progress.siteId || cachedItem?.site?.id || ""), 200),
      siteTitle: truncate(cleanText(progress.siteTitle || cachedItem?.site?.title || ""), 300),
      siteDomain: truncate(cleanText(progress.siteDomain || cachedItem?.site?.domain || ""), 200),
      activeMs: clampInteger(progress.activeMs, 0, 24 * 60 * 60 * 1000, 0),
      maxScrollDepth: clampNumber(progress.maxScrollDepth, 0, 1, 0),
      progressPercent: clampNumber(progress.progressPercent, 0, 100, 0)
    };

    return this.transaction(() => {
      const readerArticle = cachedItem?.readerArticle || {};
      const rawHtml = String(readerArticle.content || "");
      const sanitizedHtml = rawHtml ? sanitizeArticleHtml(rawHtml, canonicalUrl) : "";
      let contentHtml = String(sanitizedHtml || "").trim();
      const htmlText = textFromHtml(contentHtml);
      const rawText = cleanArticleText(readerArticle.textContent || "");
      let contentText = (rawText && (rawText.includes("\n") || !htmlText.includes("\n") || rawText.length > htmlText.length * 1.5))
        ? rawText
        : (htmlText || rawText);
      if (!contentHtml && contentText) {
        contentHtml = `<p>${escapeHtml(contentText)}</p>`;
      }
      const snapshotSaved = Boolean(contentHtml && contentText);
      const totalsRow = this.db.prepare(`
        SELECT
          COALESCE(SUM(active_ms), 0) AS active_ms,
          COALESCE(MAX(max_scroll_depth), 0) AS max_scroll_depth
        FROM reading_sessions
        WHERE article_url = ?
      `).get(canonicalUrl);
      const totals = {
        active_ms: Math.max(Number(totalsRow?.active_ms) || 0, payload.activeMs || 0),
        max_scroll_depth: Math.max(Number(totalsRow?.max_scroll_depth) || 0, payload.maxScrollDepth || 0)
      };
      const snapshotItem = {
        site: cachedItem?.site || {},
        article: cachedItem?.article || { url: payload.articleUrl, title: payload.articleTitle },
        readerArticle: {
          ...readerArticle,
          content: contentHtml,
          textContent: contentText
        }
      };
      const existing = this.db.prepare(`
        SELECT id, knowledge_status, content_html, content_text
        FROM articles WHERE canonical_url = ?
      `).get(canonicalUrl);

      let articleId;
      let newlyCompleted = false;
      let analysisQueued = false;
      if (!existing) {
        articleId = this.captureArticle({
          canonicalUrl,
          cachedItem: snapshotItem,
          progress: payload,
          totals
        });
        newlyCompleted = true;
        analysisQueued = snapshotSaved;
      } else {
        articleId = existing.id;
        this.db.prepare(`
          UPDATE articles
          SET active_reading_ms = MAX(active_reading_ms, ?),
              max_scroll_depth = MAX(max_scroll_depth, ?),
              updated_at = ?
          WHERE id = ?
        `).run(totals.active_ms, totals.max_scroll_depth, nowIso(), existing.id);
        const missingSnapshot = !existing.content_html || !existing.content_text
          || existing.knowledge_status === "content_missing";
        if (snapshotSaved && missingSnapshot) {
          analysisQueued = this.restoreMissingContent(existing.id, snapshotItem);
        }
      }

      const completedAt = new Date(crossedAt).toISOString();
      this.db.prepare(`
        UPDATE reading_sessions
        SET completed_at = COALESCE(completed_at, ?)
        WHERE article_url = ?
      `).run(completedAt, canonicalUrl);

      let removedFromLater = null;
      if (newlyCompleted) {
        const saved = this.db.prepare(`
          SELECT * FROM reading_shelf WHERE kind = 'later' AND canonical_url = ?
        `).get(canonicalUrl);
        if (saved) {
          this.db.prepare("DELETE FROM reading_shelf WHERE kind = 'later' AND canonical_url = ?").run(canonicalUrl);
          removedFromLater = mapShelfRow(saved, true);
        }
      }

      const article = this.db.prepare(`
        SELECT knowledge_status, content_html, content_text, original_url,
               active_reading_ms, max_scroll_depth
        FROM articles WHERE id = ?
      `).get(articleId);
      const flags = describeSnapshot(article?.content_html, article?.content_text);
      return {
        articleId,
        newlyCompleted,
        analysisQueued,
        snapshotSaved: flags.snapshotSaved,
        offlineReadable: flags.offlineReadable,
        knowledgeStatus: article?.knowledge_status || (flags.snapshotSaved ? "pending_analysis" : "content_missing"),
        contentLabel: flags.contentLabel,
        originalUrl: article?.original_url || payload.articleUrl,
        activeMs: Number(article?.active_reading_ms) || totals.active_ms,
        maxScrollDepth: Number(article?.max_scroll_depth) || totals.max_scroll_depth,
        removedFromLater
      };
    });
  }

  captureArticle({ canonicalUrl, cachedItem, progress, totals }) {
    const site = cachedItem?.site || {};
    const article = cachedItem?.article || {};
    const readerArticle = cachedItem?.readerArticle || {};
    const contentHtml = String(readerArticle.content || "");
    const contentText = cleanArticleText(readerArticle.textContent || "") || textFromHtml(contentHtml);
    const completedAt = nowIso();
    const hasContent = Boolean(contentText && contentHtml);
    const result = this.db.prepare(`
      INSERT INTO articles(
        canonical_url, original_url, site_id, site_title, site_domain, title,
        author, published_at, language, excerpt, content_html, content_text,
        content_hash, active_reading_ms, max_scroll_depth, knowledge_status,
        completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      canonicalUrl,
      article.url || progress.articleUrl,
      site.id || progress.siteId || null,
      site.title || progress.siteTitle || null,
      site.domain || progress.siteDomain || safeHost(canonicalUrl),
      readerArticle.title || article.title || progress.articleTitle || canonicalUrl,
      readerArticle.byline || null,
      readerArticle.publishedAt || article.publishedAt || null,
      detectLanguage(contentText),
      readerArticle.excerpt || null,
      contentHtml || null,
      contentText || null,
      contentText ? hashText(contentText) : null,
      Number(totals.active_ms),
      Number(totals.max_scroll_depth),
      hasContent ? "pending_analysis" : "content_missing",
      completedAt,
      completedAt,
      completedAt
    );
    const articleId = Number(result.lastInsertRowid);
    if (hasContent) this.enqueueAnalysis(articleId);
    return articleId;
  }

  restoreMissingContent(articleId, cachedItem) {
    const readerArticle = cachedItem?.readerArticle || {};
    const contentHtml = String(readerArticle.content || "");
    const contentText = cleanArticleText(readerArticle.textContent || "") || textFromHtml(contentHtml);
    if (!contentText || !contentHtml) return false;
    const article = cachedItem?.article || {};
    const timestamp = nowIso();
    this.db.prepare(`
      UPDATE articles
      SET title = COALESCE(NULLIF(?, ''), title),
          author = COALESCE(NULLIF(?, ''), author),
          published_at = COALESCE(NULLIF(?, ''), published_at),
          language = ?, excerpt = ?, content_html = ?, content_text = ?,
          content_hash = ?, updated_at = ?
      WHERE id = ?
    `).run(
      readerArticle.title || article.title || "",
      readerArticle.byline || "",
      readerArticle.publishedAt || article.publishedAt || "",
      detectLanguage(contentText),
      readerArticle.excerpt || null,
      contentHtml,
      contentText,
      hashText(contentText),
      timestamp,
      articleId
    );
    this.enqueueAnalysis(articleId);
    return true;
  }

  enqueueAnalysis(articleId) {
    const row = this.db.prepare("SELECT knowledge_status FROM articles WHERE id = ?").get(articleId);
    if (!row || row.knowledge_status === "local_only") return false;
    const timestamp = nowIso();
    this.db.prepare(`
      INSERT INTO analysis_jobs(article_id, status, attempts, created_at, updated_at)
      VALUES (?, 'pending', 0, ?, ?)
      ON CONFLICT(article_id) DO UPDATE SET
        status = 'pending', attempts = 0, next_attempt_at = NULL,
        last_error = NULL, updated_at = excluded.updated_at
    `).run(articleId, timestamp, timestamp);
    this.db.prepare(`
      UPDATE articles SET knowledge_status = 'pending_analysis', updated_at = ? WHERE id = ?
    `).run(timestamp, articleId);
  }

  claimNextJob() {
    return this.transaction(() => {
      const job = this.db.prepare(`
        SELECT j.*, a.title, a.content_text, a.content_hash, a.original_url,
               a.site_title, a.published_at
        FROM analysis_jobs j
        JOIN articles a ON a.id = j.article_id
        WHERE j.status IN ('pending', 'failed') AND a.knowledge_status <> 'local_only'
          AND j.attempts < 3
          AND (j.next_attempt_at IS NULL OR j.next_attempt_at <= ?)
        ORDER BY j.created_at ASC
        LIMIT 1
      `).get(nowIso());
      if (!job) return null;
      this.db.prepare(`
        UPDATE analysis_jobs SET status = 'running', updated_at = ? WHERE id = ?
      `).run(nowIso(), job.id);
      return { ...job, status: "running" };
    });
  }

  completeAnalysis(jobId, analysis, metadata = {}) {
    return this.transaction(() => {
      const job = this.db.prepare("SELECT article_id FROM analysis_jobs WHERE id = ?").get(jobId);
      if (!job) throw new Error("Analysis job not found");
      const articleId = Number(job.article_id);
      const generatedAt = nowIso();
      this.db.prepare(`
        INSERT INTO summaries(
          article_id, thesis, key_points_json, evidence_json, why_it_matters,
          entities_json, model, prompt_version, source_hash, generated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(article_id) DO UPDATE SET
          thesis = excluded.thesis,
          key_points_json = excluded.key_points_json,
          evidence_json = excluded.evidence_json,
          why_it_matters = excluded.why_it_matters,
          entities_json = excluded.entities_json,
          model = excluded.model,
          prompt_version = excluded.prompt_version,
          source_hash = excluded.source_hash,
          generated_at = excluded.generated_at
      `).run(
        articleId,
        analysis.thesis,
        JSON.stringify(analysis.keyPoints),
        JSON.stringify(analysis.evidence),
        analysis.whyItMatters,
        JSON.stringify(analysis.entities),
        metadata.model || "unknown",
        metadata.promptVersion || "v1",
        metadata.sourceHash || null,
        generatedAt
      );

      const manualPrimary = this.db.prepare(`
        SELECT 1 FROM article_categories
        WHERE article_id = ? AND is_primary = 1 AND source = 'manual'
      `).get(articleId);
      if (!manualPrimary && analysis.categorySlug) {
        const category = this.db.prepare("SELECT id FROM categories WHERE slug = ?").get(analysis.categorySlug);
        if (category) {
          this.db.prepare("DELETE FROM article_categories WHERE article_id = ? AND is_primary = 1 AND source = 'ai'").run(articleId);
          this.db.prepare(`
            INSERT OR REPLACE INTO article_categories(article_id, category_id, is_primary, source, confidence)
            VALUES (?, ?, 1, 'ai', ?)
          `).run(articleId, category.id, analysis.categoryConfidence);
        }
      }

      this.db.prepare("DELETE FROM article_tags WHERE article_id = ? AND source = 'ai'").run(articleId);
      for (const tagName of analysis.tags) {
        const tagId = this.ensureTag(tagName);
        if (!tagId) continue;
        this.db.prepare(`
          INSERT OR IGNORE INTO article_tags(article_id, tag_id, source, confidence)
          VALUES (?, ?, 'ai', ?)
        `).run(articleId, tagId, analysis.tagConfidence);
      }

      this.db.prepare(`
        UPDATE articles SET knowledge_status = 'analyzed', updated_at = ? WHERE id = ?
      `).run(generatedAt, articleId);
      this.db.prepare(`
        UPDATE analysis_jobs
        SET status = 'succeeded', last_error = NULL, updated_at = ?
        WHERE id = ?
      `).run(generatedAt, jobId);
      return articleId;
    });
  }

  failJob(jobId, error, retryAfterMs = 30_000) {
    const job = this.db.prepare("SELECT attempts, article_id FROM analysis_jobs WHERE id = ?").get(jobId);
    if (!job) return;
    const attempts = Number(job.attempts) + 1;
    const terminal = attempts >= 3;
    const timestamp = nowIso();
    this.db.prepare(`
      UPDATE analysis_jobs
      SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = ?
      WHERE id = ?
    `).run(
      terminal ? "failed" : "pending",
      attempts,
      terminal ? null : new Date(Date.now() + retryAfterMs).toISOString(),
      truncate(String(error?.message || error || "analysis failed"), 1000),
      timestamp,
      jobId
    );
    this.db.prepare(`
      UPDATE articles SET knowledge_status = ?, updated_at = ? WHERE id = ?
    `).run(terminal ? "analysis_failed" : "pending_analysis", timestamp, job.article_id);
  }

  retryArticle(articleId) {
    const article = this.db.prepare("SELECT id, content_text, knowledge_status FROM articles WHERE id = ?").get(articleId);
    if (!article) throw new Error("Knowledge article not found");
    if (article.knowledge_status === "local_only") throw new Error("This import is local only");
    if (!article.content_text) throw new Error("Article content is unavailable");
    this.enqueueAnalysis(Number(article.id));
    return true;
  }

  saveLocalArticle({ title, text, sourceUrl = "" }) {
    const hash = hashText(text);
    // Source links are attribution, not identity or a retrieval job. The same
    // private text is idempotent and never replaces another library item.
    const id = `urn:suiyue:local:${hash}`;
    const addedAt = nowIso();
    return this.transaction(() => {
      const insert = this.db.prepare(`
        INSERT INTO articles (canonical_url, original_url, title, site_title, site_domain,
                              content_text, content_hash, completed_at, created_at, updated_at, knowledge_status)
        VALUES (?, ?, ?, '本地导入', ?, ?, ?, ?, ?, ?, 'local_only')
        ON CONFLICT(canonical_url) DO NOTHING
      `).run(id, sourceUrl, title, sourceUrl ? new URL(sourceUrl).hostname : "", text, hash, addedAt, addedAt, addedAt);
      const article = this.db.prepare("SELECT id, title FROM articles WHERE canonical_url = ?").get(id);
      return { id: article.id, title: article.title, created: insert.changes > 0 };
    });
  }

  removeLocalArticle(id) {
    const result = this.db.prepare("DELETE FROM articles WHERE id = ? AND knowledge_status = 'local_only'").run(id);
    return result.changes > 0;
  }

  countPortableArticles() {
    const { ready, total } = this.db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN ${HAS_TEXT} THEN 1 ELSE 0 END), 0) AS ready, COUNT(*) AS total
      FROM articles a
    `).get();
    return { ready, omitted: total - ready };
  }

  iteratePortableArticles() {
    return this.db.prepare(`
      SELECT a.title, a.original_url AS sourceUrl, a.content_text AS text, a.content_hash AS hash,
             a.completed_at AS savedAt, p.revision, p.text_offset AS offset, p.updated_at AS placeSavedAt
      FROM articles a LEFT JOIN reread_places p ON p.article_id = a.id
      WHERE ${HAS_TEXT} ORDER BY a.completed_at, a.id
    `).iterate();
  }

  portabilityMatchQuery() {
    const exact = this.db.prepare(`SELECT id FROM articles WHERE original_url = ?
      AND (content_hash = ? OR content_hash IS NULL) AND content_text = ? LIMIT 1`);
    const nonUnix = this.db.prepare(`SELECT id, content_text AS text FROM articles
      WHERE original_url = ? AND instr(content_text, char(13)) > 0 ORDER BY id`);
    const byId = this.db.prepare("SELECT content_text AS text FROM articles WHERE id = ?");
    // Build this small fallback index only for origins which miss an exact
    // match; don't rescan whole libraries (or all editions per incoming row).
    const legacyByOrigin = new Map();
    return { get(origin, rawHash, text) {
      let hit = exact.get(origin, rawHash, text);
      if (hit) return hit;
      const normalized = logicalBody(text);
      const hash = normalized === text ? rawHash : hashText(normalized);
      if (normalized !== text && (hit = exact.get(origin, hash, normalized))) return hit;
      if (!legacyByOrigin.has(origin)) {
        const candidates = new Map();
        for (const row of nonUnix.iterate(origin)) {
          const key = hashText(logicalBody(row.text));
          if (!candidates.has(key)) candidates.set(key, []);
          candidates.get(key).push(row.id);
        }
        legacyByOrigin.set(origin, candidates);
      }
      for (const id of legacyByOrigin.get(origin).get(hash) || []) {
        if (logicalBody(byId.get(id).text) === normalized) return { id };
      }
      return null;
    } };
  }

  previewPortableArticles(entries) {
    const exists = this.portabilityMatchQuery();
    const seen = new Set();
    const titles = [];
    let added = 0;
    for (const entry of entries) {
      const hash = hashText(entry.text);
      const identity = portableIdentity(entry.sourceUrl, entry.text, hash);
      if (seen.has(identity) || exists.get(entry.sourceUrl, hash, entry.text)) continue;
      seen.add(identity);
      added++;
      if (titles.length < 3) titles.push(entry.title);
    }
    return { added, skipped: entries.length - added, titles };
  }

  restorePortableArticles(entries) {
    return this.transaction(() => {
      const exists = this.portabilityMatchQuery();
      const insert = this.db.prepare(`
        INSERT INTO articles (canonical_url, original_url, title, site_title, site_domain,
                              content_text, content_hash, completed_at, created_at, updated_at, knowledge_status)
        VALUES (?, ?, ?, '本地恢复', ?, ?, ?, ?, ?, ?, 'local_only')
        ON CONFLICT(canonical_url) DO NOTHING
      `);
      const savePlace = this.db.prepare(`
        INSERT INTO reread_places (article_id, revision, text_offset, updated_at) VALUES (?, ?, ?, ?)
      `);
      let added = 0;
      const restoredAt = nowIso();
      const seen = new Set();
      for (const entry of entries) {
        const contentHash = hashText(entry.text);
        const logical = portableIdentity(entry.sourceUrl, entry.text, contentHash);
        if (seen.has(logical) || exists.get(entry.sourceUrl, contentHash, entry.text)) continue;
        seen.add(logical);
        const identity = hashText(JSON.stringify([entry.sourceUrl, contentHash]));
        const result = insert.run(`urn:suiyue:portable:${identity}`, entry.sourceUrl, entry.title, safeHost(entry.sourceUrl),
          entry.text, contentHash, entry.savedAt, restoredAt, restoredAt);
        if (!result.changes) continue;
        if (entry.place) savePlace.run(result.lastInsertRowid, contentHash, entry.place.offset, entry.place.savedAt);
        added++;
      }
      return { added, skipped: entries.length - added };
    });
  }

  // Legacy callers (diagnostics, exports) may still request offset pages.
  listArticles(filters = {}) {
    const limit = clampInteger(filters.limit, 1, 100, 50);
    return this.selectLibraryRows(filters, limit, clampInteger(filters.offset, 0, 100_000, 0));
  }

  listLibraryPage(filters = {}) {
    const limit = clampInteger(filters.limit, 1, 100, 50);
    const rows = this.selectLibraryRows(filters, limit + 1, 0);
    const articles = rows.slice(0, limit);
    const last = articles.at(-1);
    return {
      articles,
      before: rows.length > limit ? { completedAt: last.completedAt, id: last.id } : null
    };
  }

  selectLibraryRows(filters, limit, offset) {
    const query = String(filters.query || "").trim();
    const params = { limit, offset };
    const conditions = [];
    const hit = "instr(lower(a.content_text), lower(:query))";
    if (query) {
      params.query = query;
      const searchable = ["a.title", "a.author", "a.site_title", "a.site_domain", "s.thesis",
        "s.key_points_json", "s.evidence_json", "s.why_it_matters", "s.entities_json"];
      conditions.push(`(${searchable.map((field) => `instr(lower(${field}), lower(:query)) > 0`).join(" OR ")}
        OR ${hit} > 0 OR EXISTS (SELECT 1 FROM article_tags at JOIN tags t ON t.id = at.tag_id
          WHERE at.article_id = a.id AND instr(lower(t.name), lower(:query)) > 0))`);
    }
    if (filters.category) { params.category = filters.category; conditions.push("c.slug = :category"); }
    if (filters.status) { params.status = filters.status; conditions.push("a.knowledge_status = :status"); }
    if (filters.before) {
      params.date = filters.before.completedAt; params.id = filters.before.id;
      conditions.push("(a.completed_at, a.id) < (:date, :id)");
    }
    const rows = this.db.prepare(`
      SELECT a.id, a.title, a.original_url AS originalUrl, a.site_title AS siteTitle,
             a.site_domain AS siteDomain, a.completed_at AS completedAt,
             a.active_reading_ms AS activeReadingMs, a.max_scroll_depth AS maxScrollDepth,
             a.knowledge_status AS knowledgeStatus, s.thesis, c.slug AS categorySlug, c.name AS categoryName,
             ${HAS_TEXT} AS hasText, ${HAS_HTML} AS hasHtml,
             (SELECT GROUP_CONCAT(t.name) FROM article_tags at JOIN tags t ON t.id = at.tag_id
               WHERE at.article_id = a.id) AS tagNames,
             ${query ? `CASE WHEN ${hit} > 0 THEN substr(a.content_text, max(${hit} - 30, 1), 126) END` : "NULL"} AS bodyExcerpt
      FROM articles a LEFT JOIN summaries s ON s.article_id = a.id
      LEFT JOIN article_categories ac ON ac.article_id = a.id AND ac.is_primary = 1
      LEFT JOIN categories c ON c.id = ac.category_id
      ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""}
      ORDER BY a.completed_at DESC, a.id DESC LIMIT :limit OFFSET :offset
    `).all(params);
    return rows.map(({hasText, hasHtml, tagNames, ...row}) => ({
      ...row, tags: splitTags(tagNames), ...storedTextFlags(hasText, hasHtml)
    }));
  }

  getLibraryText(articleId) {
    const row = this.db.prepare("SELECT content_text AS text FROM articles WHERE id = ?").get(articleId);
    return row?.text?.trim() ? row.text : null;
  }

  // Reading position is separate from the daily loop and never affects the issue counter.
  openSavedReread(articleId) {
    const row = this.db.prepare(`
      SELECT a.content_hash AS hash, a.content_text AS text, p.revision, p.text_offset AS offset
      FROM articles a LEFT JOIN reread_places p ON p.article_id = a.id WHERE a.id = ?
    `).get(articleId);
    if (!row?.text?.trim()) return null;
    const revision = row.hash || hashText(row.text);
    const savedOffset = row.revision === revision && Number.isSafeInteger(row.offset) &&
      row.offset > 0 && row.offset < row.text.length ? row.offset : null;
    return { text: row.text, revision, savedOffset };
  }

  saveRereadPlace(articleId, { revision, offset }) {
    if (!/^[0-9a-f]{64}$/.test(revision) || !Number.isSafeInteger(offset) || offset < 0) {
      return { saved: false, reason: "invalid" };
    }
    return this.transaction(() => {
      // Legacy rows may lack a stored digest. Normal saves don't serialize the body.
      const row = this.db.prepare(`
        SELECT content_hash AS hash, length(content_text) AS characters,
               CASE WHEN COALESCE(content_hash, '') = '' THEN content_text END AS legacy
        FROM articles WHERE id = ?
      `).get(articleId);
      if (!row?.characters || revision !== (row.hash || hashText(row.legacy))) {
        return { saved: false, reason: "stale" };
      }
      // SQLite counts Unicode scalars rather than UTF-16 units. Only check a
      // full string in the uncommon tail where a surrogate pair could differ.
      if (offset >= row.characters && offset >= (row.legacy || this.getLibraryText(articleId) || "").length)
        return { saved: false, reason: "invalid" };
      if (offset === 0) {
        this.db.prepare("DELETE FROM reread_places WHERE article_id = ?").run(articleId);
      } else {
        this.db.prepare(`
          INSERT INTO reread_places (article_id, revision, text_offset, updated_at)
          VALUES (?, ?, ?, ?) ON CONFLICT(article_id) DO UPDATE SET
            revision = excluded.revision, text_offset = excluded.text_offset, updated_at = excluded.updated_at
        `).run(articleId, revision, offset, nowIso());
      }
      return { saved: true };
    });
  }

  getLatestReread() {
    // A missing legacy hash is possible. Verify those before offering a shortcut.
    const rows = this.db.prepare(`
      SELECT a.id, a.title, a.site_title AS site, p.updated_at AS updatedAt, p.revision,
             CASE WHEN COALESCE(a.content_hash, '') = '' THEN a.content_text END AS legacy
      FROM reread_places p JOIN articles a ON p.article_id = a.id
      WHERE p.text_offset > 0 AND a.content_text IS NOT NULL
        AND (a.content_hash = p.revision OR COALESCE(a.content_hash, '') = '')
      ORDER BY p.updated_at DESC, p.article_id DESC LIMIT 8
    `).all();
    for (const { legacy, revision, ...article } of rows) {
      if (legacy === null || hashText(legacy) === revision) return article;
    }
    return null;
  }

  getArticle(articleId, { includeBody = true } = {}) {
    const row = this.db.prepare(`
      SELECT
        a.id, a.title, a.original_url, a.site_title, a.site_domain, a.author, a.published_at, a.excerpt,
        a.active_reading_ms, a.max_scroll_depth, a.knowledge_status, a.completed_at,
        ${HAS_TEXT} AS hasText, ${HAS_HTML} AS hasHtml, ${includeBody ? "a.content_html, a.content_text," : ""}
        EXISTS (SELECT 1 FROM reread_places p WHERE p.article_id = a.id AND p.text_offset > 0
                AND (p.revision = a.content_hash OR COALESCE(a.content_hash, '') = '')) AS hasRereadPlace,
        s.thesis, s.key_points_json, s.evidence_json, s.why_it_matters,
        s.entities_json, s.model, s.generated_at,
        c.slug AS category_slug, c.name AS category_name,
        GROUP_CONCAT(DISTINCT t.name) AS tag_names
      FROM articles a
      LEFT JOIN summaries s ON s.article_id = a.id
      LEFT JOIN article_categories ac ON ac.article_id = a.id AND ac.is_primary = 1
      LEFT JOIN categories c ON c.id = ac.category_id
      LEFT JOIN article_tags at ON at.article_id = a.id
      LEFT JOIN tags t ON t.id = at.tag_id
      WHERE a.id = ?
      GROUP BY a.id
    `).get(articleId);
    if (!row) return null;
    const flags = storedTextFlags(row.hasText, row.hasHtml);
    return {
      id: row.id,
      title: row.title,
      originalUrl: row.original_url,
      siteTitle: row.site_title,
      siteDomain: row.site_domain,
      author: row.author,
      publishedAt: row.published_at,
      excerpt: row.excerpt,
      ...(includeBody ? { contentText: row.content_text, contentHtml: row.content_html } : {}),
      activeReadingMs: row.active_reading_ms,
      maxScrollDepth: row.max_scroll_depth,
      knowledgeStatus: row.knowledge_status,
      completedAt: row.completed_at,
      snapshotSaved: flags.snapshotSaved,
      offlineReadable: flags.offlineReadable,
      hasRereadPlace: flags.offlineReadable && Boolean(row.hasRereadPlace),
      contentLabel: flags.contentLabel,
      thesis: row.thesis,
      keyPoints: parseJsonArray(row.key_points_json),
      evidence: parseJsonArray(row.evidence_json),
      whyItMatters: row.why_it_matters,
      entities: parseJsonArray(row.entities_json),
      model: row.model,
      generatedAt: row.generated_at,
      categorySlug: row.category_slug,
      categoryName: row.category_name,
      tags: splitTags(row.tag_names)
    };
  }

  updateMetadata(articleId, patch = {}, { includeBody = true } = {}) {
    return this.transaction(() => {
      const article = this.db.prepare("SELECT id FROM articles WHERE id = ?").get(articleId);
      if (!article) throw new Error("Knowledge article not found");
      if (patch.categorySlug !== undefined) {
        this.db.prepare("DELETE FROM article_categories WHERE article_id = ? AND is_primary = 1").run(articleId);
        const slug = cleanText(patch.categorySlug);
        if (slug) {
          const category = this.db.prepare("SELECT id FROM categories WHERE slug = ?").get(slug);
          if (!category) throw new Error("Unknown knowledge category");
          this.db.prepare(`
            INSERT INTO article_categories(article_id, category_id, is_primary, source, confidence)
            VALUES (?, ?, 1, 'manual', 1)
          `).run(articleId, category.id);
        }
      }
      if (patch.tags !== undefined) {
        this.db.prepare("DELETE FROM article_tags WHERE article_id = ?").run(articleId);
        for (const tagName of normalizeTagList(patch.tags)) {
          const tagId = this.ensureTag(tagName);
          if (tagId) {
            this.db.prepare(`
              INSERT OR IGNORE INTO article_tags(article_id, tag_id, source, confidence)
              VALUES (?, ?, 'manual', 1)
            `).run(articleId, tagId);
          }
        }
      }
      this.db.prepare("UPDATE articles SET updated_at = ? WHERE id = ?").run(nowIso(), articleId);
      return this.getArticle(articleId, { includeBody });
    });
  }

  listCategories() {
    return this.db.prepare("SELECT slug, name FROM categories ORDER BY sort_order, name").all();
  }

  getStats() {
    const totals = this.db.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN knowledge_status = 'analyzed' THEN 1 ELSE 0 END) AS analyzed,
             SUM(CASE WHEN knowledge_status = 'local_only' THEN 1 ELSE 0 END) AS localImports,
             SUM(CASE WHEN knowledge_status IN ('pending_analysis', 'analysis_failed') THEN 1 ELSE 0 END) AS pending
      FROM articles
    `).get();
    return {
      total: Number(totals.total || 0),
      analyzed: Number(totals.analyzed || 0),
      pending: Number(totals.pending || 0),
      localImports: Number(totals.localImports || 0)
    };
  }

  getInsightsDataset() {
    if (!this.isOpen()) {
      return { articles: [], sessions: [] };
    }
    const articles = this.db.prepare(`
      SELECT
        a.id,
        a.canonical_url AS canonicalUrl,
        a.original_url AS originalUrl,
        a.site_id AS siteId,
        a.site_title AS siteTitle,
        a.site_domain AS siteDomain,
        a.title,
        a.excerpt,
        substr(COALESCE(a.content_text, ''), 1, 480) AS contentSnippet,
        length(COALESCE(a.content_text, '')) AS contentLength,
        a.language,
        a.active_reading_ms AS activeReadingMs,
        a.completed_at AS completedAt,
        a.knowledge_status AS knowledgeStatus,
        ${HAS_TEXT} AS hasText,
        s.thesis,
        s.key_points_json AS keyPointsJson,
        s.why_it_matters AS whyItMatters,
        c.slug AS categorySlug,
        c.name AS categoryName
      FROM articles a
      LEFT JOIN summaries s ON s.article_id = a.id
      LEFT JOIN article_categories ac ON ac.article_id = a.id AND ac.is_primary = 1
      LEFT JOIN categories c ON c.id = ac.category_id
      WHERE a.knowledge_status <> 'local_only'
      ORDER BY a.completed_at DESC, a.id DESC
    `).all().map((row) => ({
      id: Number(row.id),
      canonicalUrl: row.canonicalUrl,
      originalUrl: row.originalUrl,
      siteId: row.siteId || "",
      siteTitle: row.siteTitle || "",
      siteDomain: row.siteDomain || "",
      title: row.title || "",
      excerpt: row.excerpt || "",
      contentSnippet: row.contentSnippet || "",
      contentLength: Number(row.contentLength || 0),
      language: row.language || null,
      activeReadingMs: Number(row.activeReadingMs || 0),
      completedAt: row.completedAt || null,
      knowledgeStatus: row.knowledgeStatus || "pending_analysis",
      offlineReadable: Boolean(row.hasText),
      thesis: row.thesis || null,
      keyPoints: parseJsonArray(row.keyPointsJson),
      whyItMatters: row.whyItMatters || null,
      categorySlug: row.categorySlug || null,
      categoryName: row.categoryName || null
    }));

    const sessions = this.db.prepare(`
      SELECT
        article_url AS articleUrl,
        article_title AS articleTitle,
        site_id AS siteId,
        site_title AS siteTitle,
        site_domain AS siteDomain,
        started_at AS startedAt,
        last_seen_at AS lastSeenAt,
        active_ms AS activeMs,
        progress_percent AS progressPercent,
        completed_at AS completedAt
      FROM reading_sessions
      ORDER BY last_seen_at DESC
      LIMIT 2000
    `).all().map((row) => ({
      articleUrl: row.articleUrl || "",
      articleTitle: row.articleTitle || "",
      siteId: row.siteId || "",
      siteTitle: row.siteTitle || "",
      siteDomain: row.siteDomain || "",
      startedAt: row.startedAt || null,
      lastSeenAt: row.lastSeenAt || null,
      activeMs: Number(row.activeMs || 0),
      progressPercent: Number(row.progressPercent || 0),
      completedAt: row.completedAt || null
    }));

    const shelf = this.db.prepare(`
      SELECT
        kind,
        canonical_url AS canonicalUrl,
        article_url AS articleUrl,
        article_title AS articleTitle,
        site_id AS siteId,
        site_title AS siteTitle,
        site_domain AS siteDomain,
        progress_percent AS progressPercent,
        updated_at AS updatedAt
      FROM reading_shelf
      ORDER BY updated_at DESC
      LIMIT 200
    `).all().map((row) => ({
      kind: row.kind || "recent",
      canonicalUrl: row.canonicalUrl || "",
      articleUrl: row.articleUrl || "",
      articleTitle: row.articleTitle || "",
      siteId: row.siteId || "",
      siteTitle: row.siteTitle || "",
      siteDomain: row.siteDomain || "",
      progressPercent: Number(row.progressPercent || 0),
      updatedAt: row.updatedAt || null
    }));

    return { articles, sessions, shelf };
  }

  ensureTag(name) {
    const normalized = truncate(cleanText(name), 80);
    if (!normalized) return null;
    this.db.prepare("INSERT OR IGNORE INTO tags(name) VALUES (?)").run(normalized);
    return this.db.prepare("SELECT id FROM tags WHERE name = ?").get(normalized)?.id || null;
  }

  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  saveForLater(payload) {
    return this.transaction(() => {
      const row = this.upsertShelfRow("later", payload);
      return mapShelfRow(row, Boolean(row?.collected));
    });
  }

  captureShelfLink({ articleUrl, articleTitle }) {
    const canonical = normalizeUrl(articleUrl);
    if (!canonical) throw new Error("A valid article URL is required");
    const domain = safeHost(canonical);
    return this.transaction(() => {
      // A repeated paste is not an edit to the existing title, date or seat.
      if (this.db.prepare("SELECT 1 FROM reading_shelf WHERE kind = 'later' AND canonical_url = ?").get(canonical)) {
        return { created: false, articleUrl: canonical };
      }
      if (this.db.prepare("SELECT COUNT(*) AS n FROM reading_shelf WHERE kind = 'later'").get().n >= 200) {
        return { error: "queue-full" };
      }
      const position = this.getReadingPosition(canonical);
      this.upsertShelfRow("later", { articleUrl: canonical,
        articleTitle: articleTitle || position?.articleTitle || queueLinkTitle(canonical), siteDomain: domain,
        progressPercent: position?.progressPercent ?? 0, anchor: position?.anchor ?? null });
      return { created: true, articleUrl: canonical };
    });
  }

  getQueuedCopy(articleUrl) {
    const canonical = normalizeUrl(articleUrl);
    const row = canonical && this.db.prepare("SELECT reader_json FROM queued_reading_copies WHERE canonical_url = ?").get(canonical);
    try {
      const data = JSON.parse(row?.reader_json || "null");
      return typeof data?.readerArticle?.content === "string" && typeof data.readerArticle.textContent === "string" ? data : null;
    } catch { return null; }
  }

  // Keep what was opened, never the URL's newest library entry. The renderer
  // supplies only a revision and a small locator; the body is read locally.
  keepQueuedCopy(articleUrl, expectedRevision, locator = null) {
    const canonical = normalizeUrl(articleUrl);
    return this.transaction(() => {
      const stored = canonical && this.getQueuedCopy(canonical);
      const article = stored?.readerArticle, text = article?.textContent;
      if (!text?.trim() || text.includes("\0") || normalizeUrl(stored.article?.url) !== canonical) return { reason: "unavailable" };
      const revision = hashText(text);
      if (revision !== expectedRevision) return { reason: "changed" };
      let source;
      try { source = normalizeHttpUrl(stored.article.url); } catch { return { reason: "unavailable" }; }
      if (Buffer.byteLength(text) > QUEUE_COPY_MAX_BYTES) return { reason: "unavailable" };
      // Ignore transport line endings only, not punctuation, whitespace in
      // prose, case or title. Keep original code units for export and offsets.
      const existing = this.portabilityMatchQuery().get(source, revision, text);
      if (existing) return { id: existing.id, created: false };
      const id = "urn:suiyue:portable:" + hashText(JSON.stringify([source, revision]));
      const saved = nowIso(), title = portableQueueTitle(article.title, stored.article.title, safeHost(source));
      const insert = this.db.prepare(`INSERT INTO articles
        (canonical_url, original_url, title, site_title, site_domain, author, published_at,
         content_text, content_hash, completed_at, created_at, updated_at, knowledge_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local_only')`).run(
        id, source, title, stored.site?.title || safeHost(source), safeHost(source),
        article.byline || null, validDate(article.publishedAt), text, revision, saved, saved, saved);
      const offset = confirmedQueueOffset(text, locator);
      if (offset !== null) this.db.prepare(`INSERT INTO reread_places
        (article_id, revision, text_offset, updated_at) VALUES (?, ?, ?, ?)`)
        .run(insert.lastInsertRowid, revision, offset, saved);
      return { id: Number(insert.lastInsertRowid), created: true, placeKept: offset !== null };
    });
  }

  saveQueuedCopy(articleUrl, data) {
    const canonical = normalizeUrl(articleUrl);
    if (!canonical || !data?.readerArticle?.content || !data.readerArticle.textContent) return { saved: false };
    const json = JSON.stringify(data);
    const bytes = Buffer.byteLength(json);
    if (bytes > QUEUE_COPY_MAX_BYTES) return { saved: false, reason: "size" };
    return this.transaction(() => {
      const ref = this.db.prepare("SELECT 1 FROM reading_shelf WHERE canonical_url = ? LIMIT 1").get(canonical);
      if (!ref) return { saved: false, reason: "removed" };
      if (this.getQueuedCopy(canonical)) return { saved: true };
      const { used } = this.db.prepare("SELECT COALESCE(SUM(length(CAST(reader_json AS BLOB))),0) AS used FROM queued_reading_copies").get();
      if (used + bytes > QUEUE_STORAGE_MAX_BYTES) return { saved: false, reason: "quota" };
      this.db.prepare("INSERT OR REPLACE INTO queued_reading_copies (canonical_url, reader_json) VALUES (?, ?)").run(canonical, json);
      return { saved: true };
    });
  }

  pruneUnlistedQueueCopies() {
    this.db.exec(`DELETE FROM queued_reading_copies AS copy
      WHERE NOT EXISTS (SELECT 1 FROM reading_shelf s WHERE s.canonical_url = copy.canonical_url)`);
  }

  restoreReadLater(payload) {
    return this.saveForLater(payload);
  }

  removeFromShelf(kind, articleUrl) {
    const safeKind = normalizeShelfKind(kind);
    const canonical = normalizeUrl(articleUrl);
    return this.transaction(() => {
      const existing = this.db.prepare(`
        SELECT * FROM reading_shelf WHERE kind = ? AND canonical_url = ?
      `).get(safeKind, canonical);
      if (!existing) return null;
      this.db.prepare("DELETE FROM reading_shelf WHERE kind = ? AND canonical_url = ?").run(safeKind, canonical);
      this.pruneUnlistedQueueCopies();
      return mapShelfRow(existing, false);
    });
  }

  touchRecent(payload) {
    return this.transaction(() => {
      this.upsertShelfRow("recent", payload);
      this.db.prepare(`
        DELETE FROM reading_shelf
        WHERE kind = 'recent' AND rowid NOT IN (
          SELECT rowid FROM reading_shelf
          WHERE kind = 'recent'
          ORDER BY updated_at DESC, rowid DESC
          LIMIT ?
        )
      `).run(RECENT_READ_LIMIT);
      this.pruneUnlistedQueueCopies();
      return this.listShelfRows("recent", RECENT_READ_LIMIT);
    });
  }

  listShelf(kind, limit = RECENT_READ_LIMIT) {
    const safeKind = normalizeShelfKind(kind);
    const safeLimit = safeKind === "recent"
      ? Math.min(Math.max(Number(limit) || RECENT_READ_LIMIT, 1), RECENT_READ_LIMIT)
      : Math.min(Math.max(Number(limit) || 100, 1), 200);
    return this.listShelfRows(safeKind, safeLimit);
  }

  findShelfArticle(articleUrl) {
    const canonical = normalizeUrl(articleUrl);
    if (!canonical) return null;
    const row = this.db.prepare(`
      SELECT s.*, CASE WHEN a.id IS NULL THEN 0 ELSE 1 END AS collected,
             ${SHELF_ARCHIVE_ID} AS archived_id,
             EXISTS (SELECT 1 FROM queued_reading_copies copy WHERE copy.canonical_url = s.canonical_url) AS offline_copy
      FROM reading_shelf s
      LEFT JOIN articles a ON a.canonical_url = s.canonical_url
      WHERE s.canonical_url = ?
      ORDER BY CASE s.kind WHEN 'later' THEN 0 ELSE 1 END, s.updated_at DESC
      LIMIT 1
    `).get(canonical);
    return row ? mapShelfRow(row, Boolean(row.collected)) : null;
  }

  isOpen() {
    return Boolean(this.db) && this.db.isOpen !== false;
  }

  getReadingPosition(articleUrl) {
    const canonical = normalizeUrl(articleUrl);
    if (!canonical || !this.isOpen()) return null;
    const row = this.db.prepare(`
      SELECT article_title, progress_percent, anchor_json, last_seen_at,
             site_id, site_title, site_domain
      FROM reading_sessions
      WHERE article_url = ?
      ORDER BY last_seen_at DESC
      LIMIT 1
    `).get(canonical);
    if (!row) return null;
    const totals = this.db.prepare(`
      SELECT
        COALESCE(SUM(active_ms), 0) AS active_ms,
        COALESCE(MAX(max_scroll_depth), 0) AS max_scroll_depth
      FROM reading_sessions
      WHERE article_url = ?
    `).get(canonical);
    return {
      articleTitle: row.article_title,
      siteId: row.site_id || "",
      siteTitle: row.site_title || "",
      siteDomain: row.site_domain || "",
      progressPercent: Math.round(Number(row.progress_percent) || 0),
      maxScrollDepth: Number(totals?.max_scroll_depth) || 0,
      activeMs: Number(totals?.active_ms) || 0,
      anchor: parseAnchor(row.anchor_json),
      lastSeenAt: row.last_seen_at
    };
  }

  getResumeOffer() {
    const row = this.db.prepare(`
      SELECT article_url, article_title, site_id, site_title, site_domain,
             progress_percent, anchor_json, last_seen_at
      FROM reading_sessions
      WHERE session_id NOT LIKE 'shelf:%'
      ORDER BY last_seen_at DESC, rowid DESC
      LIMIT 1
    `).get();
    if (!row || !isResumePromptRange(row.progress_percent)) return null;
    return {
      articleUrl: row.article_url,
      articleTitle: row.article_title || row.article_url,
      siteId: row.site_id || "",
      siteTitle: row.site_title || "",
      siteDomain: row.site_domain || "",
      progressPercent: Math.round(Number(row.progress_percent) || 0),
      anchor: parseAnchor(row.anchor_json),
      lastSeenAt: row.last_seen_at
    };
  }

  getLatestReadingSeat() {
    const row = this.db.prepare(`
      SELECT article_url, article_title, site_id, site_title, site_domain,
             progress_percent, anchor_json, last_seen_at, completed_at
      FROM reading_sessions
      WHERE session_id NOT LIKE 'shelf:%'
      ORDER BY last_seen_at DESC, rowid DESC
      LIMIT 1
    `).get();
    if (!row) return null;
    return {
      articleUrl: row.article_url,
      articleTitle: row.article_title || row.article_url,
      siteId: row.site_id || "",
      siteTitle: row.site_title || "",
      siteDomain: row.site_domain || "",
      progressPercent: Math.round(Number(row.progress_percent) || 0),
      anchor: parseAnchor(row.anchor_json),
      lastSeenAt: row.last_seen_at,
      completedAt: row.completed_at || null
    };
  }

  upsertShelfRow(kind, payload, timestamp = nowIso()) {
    const item = normalizeShelfPayload(payload);
    const canonical = normalizeUrl(item.articleUrl);
    if (!canonical) throw new Error("A valid article URL is required");
    this.db.prepare(`
      INSERT INTO reading_shelf(
        kind, canonical_url, article_url, article_title, site_id, site_title, site_domain,
        progress_percent, anchor_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(kind, canonical_url) DO UPDATE SET
        article_url = excluded.article_url,
        article_title = excluded.article_title,
        site_id = excluded.site_id,
        site_title = excluded.site_title,
        site_domain = excluded.site_domain,
        progress_percent = excluded.progress_percent,
        anchor_json = COALESCE(excluded.anchor_json, reading_shelf.anchor_json),
        updated_at = excluded.updated_at
    `).run(
      kind,
      canonical,
      item.articleUrl,
      item.articleTitle || canonical,
      item.siteId || null,
      item.siteTitle || null,
      item.siteDomain || null,
      item.progressPercent,
      serializeAnchor(item.anchor),
      timestamp
    );
    return this.db.prepare(`
      SELECT s.*, CASE WHEN a.id IS NULL THEN 0 ELSE 1 END AS collected
      FROM reading_shelf s
      LEFT JOIN articles a ON a.canonical_url = s.canonical_url
      WHERE s.kind = ? AND s.canonical_url = ?
    `).get(kind, canonical);
  }

  listShelfRows(kind, limit) {
    return this.db.prepare(`
      SELECT s.*, CASE WHEN a.id IS NULL THEN 0 ELSE 1 END AS collected,
             ${SHELF_ARCHIVE_ID} AS archived_id,
             EXISTS (SELECT 1 FROM queued_reading_copies copy WHERE copy.canonical_url = s.canonical_url) AS offline_copy
      FROM reading_shelf s
      LEFT JOIN articles a ON a.canonical_url = s.canonical_url
      WHERE s.kind = ?
      ORDER BY s.updated_at DESC, s.rowid DESC
      LIMIT ?
    `).all(kind, limit).map((row) => mapShelfRow(row, Boolean(row.collected)));
  }

  close() {
    if (!this.isOpen()) return;
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // Shutdown should proceed even when checkpointing is unavailable.
    }
    try {
      this.db.close();
    } catch {
      // A second close during quit should not block shutdown.
    }
    this.db = null;
  }
}

function normalizeProgress(payload) {
  const articleUrl = normalizeUrl(payload.articleUrl);
  const sessionId = String(payload.sessionId || "").trim();
  if (!sessionId || sessionId.length > 128) throw new Error("A valid reading session ID is required");
  return {
    sessionId,
    articleUrl,
    articleTitle: truncate(cleanText(payload.articleTitle || articleUrl), 500),
    siteId: truncate(cleanText(payload.siteId || ""), 200),
    siteTitle: truncate(cleanText(payload.siteTitle || ""), 300),
    siteDomain: truncate(cleanText(payload.siteDomain || ""), 200),
    startedAt: validDate(payload.startedAt) || nowIso(),
    activeMs: clampInteger(payload.activeMs, 0, 24 * 60 * 60 * 1000, 0),
    maxScrollDepth: clampNumber(payload.maxScrollDepth, 0, 1, 0),
    bottomDwellMs: clampInteger(payload.bottomDwellMs, 0, 60 * 60 * 1000, 0),
    progressPercent: clampNumber(payload.progressPercent, 0, 100, 0),
    anchorJson: serializeAnchor(payload.anchor)
  };
}

function normalizeShelfPayload(payload = {}) {
  return {
    articleUrl: String(payload.articleUrl || "").trim(),
    articleTitle: truncate(cleanText(payload.articleTitle || ""), 500),
    siteId: truncate(cleanText(payload.siteId || ""), 200),
    siteTitle: truncate(cleanText(payload.siteTitle || ""), 300),
    siteDomain: truncate(cleanText(payload.siteDomain || ""), 200),
    progressPercent: clampNumber(payload.progressPercent, 0, 100, 0),
    anchor: payload.anchor && typeof payload.anchor === "object" ? payload.anchor : null
  };
}

function normalizeShelfKind(kind) {
  return kind === "recent" ? "recent" : "later";
}

function serializeAnchor(anchor) {
  if (!anchor || typeof anchor !== "object") return null;
  const kind = anchor.kind === "paragraph" || anchor.kind === "percentage" ? anchor.kind : "";
  if (!kind) return null;
  const stored = {
    kind,
    progressPercent: clampNumber(anchor.progressPercent, 0, 100, 0)
  };
  if (kind === "paragraph") {
    stored.paragraphIndex = clampInteger(anchor.paragraphIndex, 0, 100_000, 0);
    stored.charOffset = clampInteger(anchor.charOffset, 0, 200_000, 0);
    stored.paragraphCount = clampInteger(anchor.paragraphCount, 0, 100_000, 0);
  }
  return JSON.stringify(stored);
}

function parseAnchor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function mapShelfRow(row, collected = false) {
  if (!row) return null;
  return {
    kind: row.kind,
    articleUrl: row.article_url,
    canonicalUrl: row.canonical_url,
    articleTitle: row.article_title,
    siteId: row.site_id || "",
    siteTitle: row.site_title || "",
    siteDomain: row.site_domain || "",
    progressPercent: Math.round(Number(row.progress_percent) || 0),
    anchor: parseAnchor(row.anchor_json),
    collected: Boolean(collected || row.collected),
    archivedId: row.archived_id ?? null,
    offlineCopy: Boolean(row.offline_copy),
    updatedAt: row.updated_at
  };
}

function queueLinkTitle(url) {
  const parsed = new URL(url);
  let segment = parsed.pathname.split("/").filter(Boolean).at(-1) || "";
  try { segment = decodeURIComponent(segment); } catch {}
  const label = segment.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\.(?:html?|php)$/i, "").replace(/[-_]+/g, " ").trim();
  return truncate(label || safeHost(url) || url, 160);
}

function normalizeUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return "";
  }
}

function normalizeTagList(tags) {
  const values = Array.isArray(tags) ? tags : String(tags || "").split(/[,，]/);
  return [...new Set(values.map((value) => truncate(cleanText(value), 80)).filter(Boolean))].slice(0, 12);
}

function describeSnapshot(contentHtml, contentText) {
  const snapshotSaved = Boolean(String(contentHtml || "").trim() && cleanText(contentText || ""));
  return {
    snapshotSaved,
    offlineReadable: snapshotSaved,
    contentLabel: snapshotSaved ? null : "正文未保存"
  };
}

function cleanArticleText(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/[ \t\f\v]+/g, " ").replace(/\n+/g, "\n").trim())
    .filter(Boolean)
    .join("\n\n");
}

function textFromHtml(html) {
  const withBreaks = String(html || "")
    .replace(/<\/(p|div|h[1-6]|blockquote|li|pre|section|article)>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return cleanArticleText(withBreaks);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function splitTags(value) {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function detectLanguage(text) {
  if (!text) return null;
  const chinese = (text.match(/[\u3400-\u9fff]/g) || []).length;
  return chinese / Math.max(text.length, 1) > 0.15 ? "zh" : "en";
}

// Old queue records predate the current picker validation; a single malformed
// headline must never make an otherwise sound library unexportable.
function portableQueueTitle(...choices) {
  for (const raw of choices) {
    if (typeof raw !== "string") continue;
    const title = raw.replace(/\0/g, " ").trim().slice(0, 600).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
    if (title) return title;
  }
  return "未命名文章";
}

// A percentage, repeated text or a changed paragraph does not establish a
// character position in the full offline text. No guess in those cases.
function confirmedQueueOffset(text, locator) {
  if (typeof locator?.passage !== "string" || !locator.passage.trim() ||
      locator.passage.length > 8192 || !Number.isSafeInteger(locator.within) ||
      locator.within < 0 || locator.within >= locator.passage.length) return null;
  const first = text.indexOf(locator.passage);
  if (first < 0 || text.indexOf(locator.passage, first + 1) !== -1) return null;
  const offset = first + locator.within;
  if (!offset || offset >= text.length ||
      (/[\uD800-\uDBFF]/.test(text[offset - 1]) && /[\uDC00-\uDFFF]/.test(text[offset]))) return null;
  return offset;
}

function logicalBody(text) { return text.replace(/\r\n?/g, "\n"); }
function portableIdentity(origin, text, rawHash) {
  const normalized = logicalBody(text);
  return JSON.stringify([origin, normalized === text ? rawHash : hashText(normalized)]);
}

function hashText(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function validDate(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function safeHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function clampInteger(value, min, max, fallback) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function truncate(value, maxLength) {
  return String(value || "").slice(0, maxLength);
}

function nowIso() {
  return new Date().toISOString();
}

module.exports = {
  KnowledgeDatabase,
  DEFAULT_CATEGORIES,
  READ_THRESHOLDS,
  RECENT_READ_LIMIT,
  normalizeUrl,
  normalizeProgress,
  describeSnapshot
};
