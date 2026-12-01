CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  content_md TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Engineering',
  tags_json TEXT NOT NULL DEFAULT '[]',
  accent TEXT NOT NULL DEFAULT 'cyan',
  featured INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at TEXT NOT NULL,
  read_time TEXT NOT NULL DEFAULT '5 min',
  resonances INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_posts_status_pub
  ON posts (status, published_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_posts_category
  ON posts (category);
