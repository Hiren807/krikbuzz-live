import pg from "pg";

// The only database method the app needs. Real Postgres and the embedded one both fit it.
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export async function connect(url?: string): Promise<Db> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    // Without a listener, a dropped idle connection would crash the process.
    pool.on("error", (err) => console.error("Idle database connection lost:", err.message));
    return pool;
  }
  if (process.env.NODE_ENV === "production") throw new Error("DATABASE_URL is required in production");
  const { PGlite } = await import("@electric-sql/pglite");
  return new PGlite("./.data") as unknown as Db;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'live'
  )`,
  // Day 1 had this column. The balls themselves say which loop we are in, so it is not needed.
  `ALTER TABLE matches DROP COLUMN IF EXISTS loop`,
  // (match_id, seq) as the key means one match can never have two balls with the same seq.
  `CREATE TABLE IF NOT EXISTS balls (
    match_id TEXT NOT NULL REFERENCES matches(id),
    seq INTEGER NOT NULL,
    loop INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over INTEGER NOT NULL,
    ball INTEGER NOT NULL,
    batter TEXT NOT NULL,
    bowler TEXT NOT NULL,
    runs_bat INTEGER NOT NULL DEFAULT 0,
    extras INTEGER NOT NULL DEFAULT 0,
    extra_type TEXT CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
    wicket BOOLEAN NOT NULL DEFAULT false,
    commentary TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, seq)
  )`,
  `ALTER TABLE balls ADD COLUMN IF NOT EXISTS by_ai BOOLEAN NOT NULL DEFAULT false`,
  // AI lines written ahead of time: one per ball of each of the demo's matches.
  `CREATE TABLE IF NOT EXISTS commentary (
    script INTEGER NOT NULL,
    position INTEGER NOT NULL,
    line TEXT NOT NULL,
    PRIMARY KEY (script, position)
  )`,
  // The key enforces "one prediction per fan per over", even if two requests race.
  `CREATE TABLE IF NOT EXISTS predictions (
    match_id TEXT NOT NULL REFERENCES matches(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    loop INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over INTEGER NOT NULL,
    bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    points INTEGER,
    PRIMARY KEY (match_id, user_id, loop, innings, over)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id SERIAL PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  // A bot message keeps the id of the fan it replies to.
  `ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS bot BOOLEAN NOT NULL DEFAULT false`,
  `INSERT INTO matches (id, team_a, team_b) VALUES ('demo', 'Mumbai Mavericks', 'Delhi Dynamos')
   ON CONFLICT (id) DO NOTHING`,
];

export async function migrate(db: Db): Promise<void> {
  for (const statement of SCHEMA) await db.query(statement);
}
