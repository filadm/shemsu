CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, event));
CREATE VIEW IF NOT EXISTS totals AS SELECT event, SUM(n) AS all_time, SUM(CASE WHEN day >= date('now', '-7 days') THEN n ELSE 0 END) AS last_7_days, SUM(CASE WHEN day = date('now') THEN n ELSE 0 END) AS today FROM daily GROUP BY event ORDER BY event;
