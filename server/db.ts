import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";
import { DEFAULT_PUZZLE } from "../shared/defaultPuzzle.js";

export function createDatabase(dbPath: string = config.dbPath): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }

  db.exec(`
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
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0
    );
  `);

  // Safe migrations for existing databases
  try {
    db.exec("ALTER TABLE puzzles ADD COLUMN listed INTEGER NOT NULL DEFAULT 1;");
  } catch {
    // Column already exists
  }
  try {
    db.exec("ALTER TABLE login_codes ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;");
  } catch {
    // Column already exists
  }

  const now = new Date().toISOString();

  // Seed initial owner Gmail accounts from config
  const insertOwner = db.prepare(`
    INSERT OR IGNORE INTO owners (email, name, role, added_by, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  config.ownerEmails.forEach((email, idx) => {
    insertOwner.run(email, null, idx === 0 ? "primary" : "owner", "system", now);
  });

  // Seed default puzzle from crossword.html if none exist yet
  const puzzleCount = db.prepare("SELECT COUNT(*) AS cnt FROM puzzles").get() as { cnt: number };
  if (puzzleCount.cnt === 0) {
    db.prepare(`
      INSERT INTO puzzles (slug, title, rows_json, clues_json, circles_json, is_public, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      "default",
      DEFAULT_PUZZLE.title,
      JSON.stringify(DEFAULT_PUZZLE.rows),
      JSON.stringify(DEFAULT_PUZZLE.clues),
      JSON.stringify(DEFAULT_PUZZLE.circles),
      config.ownerEmails[0] ?? "system",
      now,
      now
    );
  }

  return db;
}
