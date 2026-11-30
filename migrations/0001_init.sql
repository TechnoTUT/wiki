CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL DEFAULT '',        -- MediaWiki format ":pbkdf2:sha512:30000:64:salt:hash"
  email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE user_groups (
  user_id INTEGER NOT NULL REFERENCES users(id),
  grp TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY (user_id, grp)
);
CREATE TABLE blocks (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  by_name TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT                            -- NULL = infinite
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX attempts_key ON attempts(key, at);
CREATE TABLE pages (
  id INTEGER PRIMARY KEY,
  ns INTEGER NOT NULL,
  title TEXT NOT NULL,                       -- underscores, without namespace prefix
  latest INTEGER NOT NULL DEFAULT 0,
  len INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL DEFAULT '',             -- current text, for search
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  UNIQUE (ns, title)
);
CREATE TABLE revisions (
  id INTEGER PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES pages(id),
  parent_id INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER,
  user_name TEXT NOT NULL,
  ts TEXT NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  minor INTEGER NOT NULL DEFAULT 0,
  len INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX revisions_page ON revisions(page_id, id);
CREATE INDEX revisions_user ON revisions(user_name, id);
CREATE TABLE links (
  page_id INTEGER NOT NULL REFERENCES pages(id),
  ns INTEGER NOT NULL,                       -- 6 = file use, 14 = category membership
  title TEXT NOT NULL,
  PRIMARY KEY (page_id, ns, title)
) WITHOUT ROWID;
CREATE INDEX links_target ON links(ns, title);
CREATE TABLE images (
  name TEXT PRIMARY KEY,
  path TEXT NOT NULL,                        -- R2 key, same as the old URL path ("images/a/ab/Name.png")
  size INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  mime TEXT NOT NULL,
  user_name TEXT NOT NULL,
  ts TEXT NOT NULL
);
CREATE TABLE logs (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  comment TEXT NOT NULL DEFAULT ''
);
