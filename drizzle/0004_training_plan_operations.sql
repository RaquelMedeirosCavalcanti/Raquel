CREATE TABLE IF NOT EXISTS training_plan_operations (
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL,
 operation TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 data TEXT NOT NULL,
 created_at TEXT NOT NULL
);
