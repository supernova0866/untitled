const TABLES = [
  `CREATE TABLE IF NOT EXISTS files (
    file TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL DEFAULT '',
    top  INTEGER NOT NULL DEFAULT 0,
    code TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS stats (
    day    TEXT NOT NULL,
    file   TEXT NOT NULL,
    clicks INTEGER NOT NULL DEFAULT 0,
    opens  INTEGER NOT NULL DEFAULT 0,
    fails  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, file)
  )`,
  `CREATE TABLE IF NOT EXISTS attempts (
    k TEXT PRIMARY KEY,
    n INTEGER NOT NULL,
    t INTEGER NOT NULL
  )`
];

export const ensureSchema = db => db.batch(TABLES.map(sql => db.prepare(sql)));
