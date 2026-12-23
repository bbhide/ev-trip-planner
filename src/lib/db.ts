import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DB_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "app.db");

// Reuse one connection across hot reloads in development.
const holder = globalThis as unknown as { __evDb?: Database.Database; __evSchema?: string };

/** Bump when the steps in db() change without the schema text changing. */
const SETUP_VERSION = 5;

const SCHEMA = `
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        phone TEXT
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS garage (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        vehicle_id TEXT NOT NULL,
        nickname TEXT,
        observed_range_km REAL,
        observed_speed_kmh REAL,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS prefs (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS trips (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        request_json TEXT NOT NULL,
        result_json TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        share_token TEXT,
        visibility TEXT NOT NULL DEFAULT 'private',
        hide_ends INTEGER NOT NULL DEFAULT 1,
        shared_at TEXT
      );
      CREATE TABLE IF NOT EXISTS trip_ratings (
        trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        stars INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (trip_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS trip_comments (
        id INTEGER PRIMARY KEY,
        trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        body TEXT NOT NULL,
        stop_label TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS trip_comments_trip ON trip_comments(trip_id);
      CREATE INDEX IF NOT EXISTS trip_comments_user ON trip_comments(user_id, created_at);
      CREATE TABLE IF NOT EXISTS saved_places (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        label TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        charger_kw REAL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS cache (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
`;

const SHARING_COLUMNS = [
  ["share_token", "TEXT"],
  ["visibility", "TEXT NOT NULL DEFAULT 'private'"],
  ["hide_ends", "INTEGER NOT NULL DEFAULT 1"],
  ["shared_at", "TEXT"],
];

export function db(): Database.Database {
  if (!holder.__evDb) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const conn = new Database(DB_PATH);
    conn.pragma("journal_mode = WAL");
    conn.pragma("foreign_keys = ON");
    holder.__evDb = conn;
  }
  // Set up the tables whenever the setup code differs from what this
  // process last ran, so changes made during development apply without a
  // restart.
  const setup = `${SETUP_VERSION}:${SCHEMA}`;
  if (holder.__evSchema !== setup) {
    const conn = holder.__evDb;
    conn.exec(SCHEMA);
    // An early build created "trips" without the stored result. That table
    // was never written to, so rebuild it in the current shape.
    const columns = conn.prepare("PRAGMA table_info(trips)").all() as { name: string }[];
    if (!columns.some((c) => c.name === "result_json")) {
      conn.exec("DROP TABLE trips");
      conn.exec(SCHEMA);
    }
    // Databases made before sharing existed have a "trips" table without
    // these columns, and CREATE TABLE IF NOT EXISTS leaves it as it is.
    const present = new Set((conn.prepare("PRAGMA table_info(trips)").all() as { name: string }[]).map((c) => c.name));
    for (const [name, type] of SHARING_COLUMNS) {
      if (!present.has(name)) conn.exec(`ALTER TABLE trips ADD COLUMN ${name} ${type}`);
    }
    // Likewise for places saved before they could have a charger.
    const placeColumns = conn.prepare("PRAGMA table_info(saved_places)").all() as { name: string }[];
    if (!placeColumns.some((c) => c.name === "charger_kw"))
      conn.exec("ALTER TABLE saved_places ADD COLUMN charger_kw REAL");
    // And for accounts made before sign-up asked for a phone number.
    const userColumns = conn.prepare("PRAGMA table_info(users)").all() as { name: string }[];
    if (!userColumns.some((c) => c.name === "phone")) conn.exec("ALTER TABLE users ADD COLUMN phone TEXT");
    // Not in SCHEMA because that runs before the column is sure to exist.
    conn.exec("CREATE UNIQUE INDEX IF NOT EXISTS trips_share_token ON trips(share_token)");
    holder.__evSchema = setup;
  }
  return holder.__evDb;
}

/** Returns a cached value, or computes and stores it for `ttlSeconds`. */
export async function cached<T>(key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
  const now = Math.floor(Date.now() / 1000);
  const row = db()
    .prepare("SELECT value FROM cache WHERE key = ? AND expires_at > ?")
    .get(key, now) as { value: string } | undefined;
  if (row) return JSON.parse(row.value) as T;
  const value = await compute();
  db()
    .prepare("INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES (?, ?, ?)")
    .run(key, JSON.stringify(value), now + ttlSeconds);
  return value;
}
