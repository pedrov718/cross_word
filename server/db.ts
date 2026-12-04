import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import pg from "pg";
import { config } from "./config.js";
import { DEFAULT_PUZZLE } from "../shared/defaultPuzzle.js";

const { Pool } = pg;

export interface DbClient {
  readonly dialect: "postgres" | "sqlite";
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Converts SQLite `?` placeholders (outside single-quoted strings) into `$1, $2, ...` for PostgreSQL. */
export function toPgSql(sql: string): string {
  let out = "";
  let idx = 0;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === "?" && !inSingleQuote) {
      out += `$${++idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

class SqliteDbClient implements DbClient {
  readonly dialect = "sqlite" as const;
  private db: DatabaseSync;
  private txChain: Promise<void> = Promise.resolve();

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA foreign_keys = ON;");
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
  }

  async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as SQLInputValue[])) as unknown as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.db.prepare(sql).get(...(params as SQLInputValue[])) as unknown as T | undefined;
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const res = this.db.prepare(sql).run(...(params as SQLInputValue[]));
    return { changes: Number(res.changes ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const runTx = async (): Promise<T> => {
      this.db.exec("BEGIN");
      try {
        const result = await fn(this);
        this.db.exec("COMMIT");
        return result;
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    };

    const next = this.txChain.then(runTx, runTx);
    this.txChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class PgQueryClient implements DbClient {
  readonly dialect = "postgres" as const;
  constructor(
    private executor: pg.Pool | pg.PoolClient,
    private poolToClose?: pg.Pool
  ) {}

  async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.executor.query(toPgSql(sql), params);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const res = await this.executor.query(toPgSql(sql), params);
    return (res.rows[0] as T | undefined) ?? undefined;
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const res = await this.executor.query(toPgSql(sql), params);
    return { changes: res.rowCount ?? 0 };
  }

  async exec(sql: string): Promise<void> {
    await this.executor.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    if (!(this.executor instanceof Pool)) {
      return fn(this);
    }
    const client = await this.executor.connect();
    const txDb = new PgQueryClient(client);
    try {
      await client.query("BEGIN");
      const result = await fn(txDb);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.poolToClose) {
      await this.poolToClose.end();
    }
  }
}

function isPostgresTarget(target: string): boolean {
  return target.startsWith("postgres://") || target.startsWith("postgresql://");
}

function needsPgSsl(connectionString: string): boolean {
  if (connectionString.includes("sslmode=disable")) return false;
  if (connectionString.includes("localhost") || connectionString.includes("127.0.0.1")) return false;
  return true;
}

export async function createDatabase(target?: string): Promise<DbClient> {
  const resolved = target ?? config.databaseUrl ?? config.dbPath;
  const migrationTarget =
    target === undefined && config.databaseUrlUnpooled ? config.databaseUrlUnpooled : resolved;
  let db: DbClient;

  if (isPostgresTarget(resolved)) {
    // Run schema DDL over the direct (unpooled) connection per Neon best practices
    const ddlPool = new Pool({
      connectionString: migrationTarget,
      ssl: needsPgSsl(migrationTarget) ? { rejectUnauthorized: false } : undefined,
      max: 2,
      connectionTimeoutMillis: 15_000,
    });
    const ddlDb = new PgQueryClient(ddlPool, ddlPool);
    try {
      await ddlDb.exec(`
        CREATE TABLE IF NOT EXISTS owners (
          email TEXT PRIMARY KEY,
          name TEXT,
          role TEXT NOT NULL DEFAULT 'owner',
          added_by TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS puzzles (
          id SERIAL PRIMARY KEY,
          slug TEXT UNIQUE NOT NULL,
          title TEXT NOT NULL,
          rows_json TEXT NOT NULL,
          clues_json TEXT NOT NULL,
          circles_json TEXT NOT NULL,
          is_public INTEGER NOT NULL DEFAULT 1,
          listed INTEGER NOT NULL DEFAULT 1,
          created_by TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS submissions (
          id SERIAL PRIMARY KEY,
          puzzle_id INTEGER NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
          tester_name TEXT NOT NULL,
          overall_notes TEXT NOT NULL DEFAULT '',
          completed INTEGER NOT NULL DEFAULT 0,
          elapsed_seconds INTEGER NOT NULL DEFAULT 0,
          checks_used INTEGER NOT NULL DEFAULT 0,
          reveals_used INTEGER NOT NULL DEFAULT 0,
          grid_letters TEXT NOT NULL DEFAULT '',
          reviewed INTEGER NOT NULL DEFAULT 0,
          owner_notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS clue_comments (
          id SERIAL PRIMARY KEY,
          submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
          clue_key TEXT NOT NULL,
          dir TEXT NOT NULL,
          num INTEGER NOT NULL,
          answer TEXT NOT NULL,
          clue_text TEXT NOT NULL,
          comment TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS login_codes (
          email TEXT PRIMARY KEY,
          code_hash TEXT NOT NULL,
          expires_at BIGINT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0
        );
      `);
    } finally {
      await ddlDb.close();
    }

    // Serve ongoing app queries through the pooled (-pooler) connection
    const pool = new Pool({
      connectionString: resolved,
      ssl: needsPgSsl(resolved) ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    });
    pool.on("error", (err) => {
      console.error("Unexpected PostgreSQL pool client error:", err.message);
    });
    db = new PgQueryClient(pool, pool);
  } else {
    db = new SqliteDbClient(resolved);
    await db.exec(`
      CREATE TABLE IF NOT EXISTS owners (
        email TEXT PRIMARY KEY,
        name TEXT,
        role TEXT NOT NULL DEFAULT 'owner',
        added_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS puzzles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        rows_json TEXT NOT NULL,
        clues_json TEXT NOT NULL,
        circles_json TEXT NOT NULL,
        is_public INTEGER NOT NULL DEFAULT 1,
        listed INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        puzzle_id INTEGER NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
        tester_name TEXT NOT NULL,
        overall_notes TEXT NOT NULL DEFAULT '',
        completed INTEGER NOT NULL DEFAULT 0,
        elapsed_seconds INTEGER NOT NULL DEFAULT 0,
        checks_used INTEGER NOT NULL DEFAULT 0,
        reveals_used INTEGER NOT NULL DEFAULT 0,
        grid_letters TEXT NOT NULL DEFAULT '',
        reviewed INTEGER NOT NULL DEFAULT 0,
        owner_notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS clue_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
        clue_key TEXT NOT NULL,
        dir TEXT NOT NULL,
        num INTEGER NOT NULL,
        answer TEXT NOT NULL,
        clue_text TEXT NOT NULL,
        comment TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS login_codes (
        email TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL,
        expires_at BIGINT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0
      );
    `);

    try {
      await db.exec("ALTER TABLE puzzles ADD COLUMN listed INTEGER NOT NULL DEFAULT 1;");
    } catch {
      // Column already exists
    }
    try {
      await db.exec("ALTER TABLE login_codes ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;");
    } catch {
      // Column already exists
    }
  }

  const now = new Date().toISOString();

  for (let idx = 0; idx < config.ownerEmails.length; idx++) {
    const email = config.ownerEmails[idx];
    await db.run(
      `INSERT INTO owners (email, name, role, added_by, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (email) DO NOTHING`,
      [email, null, idx === 0 ? "primary" : "owner", "system", now]
    );
  }

  const puzzleCount = await db.get<{ cnt: number | string }>("SELECT COUNT(*) AS cnt FROM puzzles");
  if (Number(puzzleCount?.cnt ?? 0) === 0) {
    await db.run(
      `INSERT INTO puzzles (slug, title, rows_json, clues_json, circles_json, is_public, listed, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
      [
        "default",
        DEFAULT_PUZZLE.title,
        JSON.stringify(DEFAULT_PUZZLE.rows),
        JSON.stringify(DEFAULT_PUZZLE.clues),
        JSON.stringify(DEFAULT_PUZZLE.circles),
        config.ownerEmails[0] ?? "system",
        now,
        now,
      ]
    );
  }

  return db;
}
