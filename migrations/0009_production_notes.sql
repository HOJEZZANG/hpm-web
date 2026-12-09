CREATE TABLE production_notes (
  target_key TEXT PRIMARY KEY NOT NULL,
  note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 3000),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_by_name TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
