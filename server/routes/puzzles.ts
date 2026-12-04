import crypto from "node:crypto";
import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { getAuthenticatedOwner, requireOwner, type AuthedRequest } from "../auth.js";
import { compilePuzzle, validatePuzzleData } from "../../shared/crossword.js";
import type { PuzzleData, PuzzleRecord } from "../../shared/types.js";

interface PuzzleRow {
  id: number;
  slug: string;
  title: string;
  rows_json: string;
  clues_json: string;
  circles_json: string;
  is_public: number;
  listed: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function hydratePuzzle(row: PuzzleRow): PuzzleRecord {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    rows: JSON.parse(row.rows_json) as string[],
    clues: JSON.parse(row.clues_json) as PuzzleData["clues"],
    circles: JSON.parse(row.circles_json) as [number, number][],
    isPublic: Boolean(row.is_public),
    listed: row.listed === undefined ? true : Boolean(row.listed),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSlug(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return base || "puzzle";
}

function generateShareSlug(prefix = "p"): string {
  return `${toSlug(prefix)}-${crypto.randomBytes(5).toString("hex")}`;
}

function uniqueSlug(db: DatabaseSync, desired: string): string {
  const base = toSlug(desired);
  let candidate = base;
  let counter = 2;
  while (db.prepare("SELECT 1 FROM puzzles WHERE slug = ?").get(candidate)) {
    candidate = `${base}-${counter++}`;
  }
  return candidate;
}

export function createPuzzlesRouter(db: DatabaseSync): Router {
  const router = Router();
  const guard = requireOwner(db);

  // Public list of listed shareable puzzles (unlisted link-only puzzles are omitted)
  router.get("/puzzles/public", (_req, res) => {
    const rows = db
      .prepare(
        "SELECT id, slug, title, rows_json, clues_json, circles_json, is_public, listed, created_by, created_at, updated_at FROM puzzles WHERE is_public = 1 AND listed = 1 ORDER BY id ASC"
      )
      .all() as unknown as PuzzleRow[];

    const puzzles = rows.map((row) => {
      const p = hydratePuzzle(row);
      const compiled = compilePuzzle(p);
      return {
        slug: p.slug,
        title: p.title,
        size: compiled.size,
        clueCount: compiled.entries.length,
        createdAt: p.createdAt,
      };
    });
    res.json({ puzzles });
  });

  // Public fetch of a puzzle for solving (or owner previewing a private puzzle)
  router.get("/puzzles/:slug", (req, res) => {
    const slug = String(req.params.slug ?? "");
    const row = db
      .prepare(
        "SELECT id, slug, title, rows_json, clues_json, circles_json, is_public, listed, created_by, created_at, updated_at FROM puzzles WHERE slug = ?"
      )
      .get(slug) as PuzzleRow | undefined;

    if (!row) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }

    if (!row.is_public) {
      const owner = getAuthenticatedOwner(db, req);
      if (!owner) {
        res.status(404).json({ error: "Puzzle not found." });
        return;
      }
    }

    res.json({ puzzle: hydratePuzzle(row) });
  });

  // Owner: list all puzzles with feedback counts
  router.get("/owner/puzzles", guard, (_req, res) => {
    const rows = db
      .prepare(`
        SELECT p.*,
          (SELECT COUNT(*) FROM submissions s WHERE s.puzzle_id = p.id) AS submission_count,
          (SELECT COUNT(*) FROM clue_comments cc JOIN submissions s2 ON s2.id = cc.submission_id WHERE s2.puzzle_id = p.id) AS comment_count
        FROM puzzles p
        ORDER BY p.id DESC
      `)
      .all() as unknown as (PuzzleRow & { submission_count: number; comment_count: number })[];

    const puzzles = rows.map((row) => {
      const p = hydratePuzzle(row);
      const compiled = compilePuzzle(p);
      return {
        id: p.id,
        slug: p.slug,
        title: p.title,
        size: compiled.size,
        clueCount: compiled.entries.length,
        isPublic: p.isPublic,
        listed: p.listed,
        submissionCount: row.submission_count,
        commentCount: row.comment_count,
        createdAt: p.createdAt,
      };
    });

    res.json({ puzzles });
  });

  // Owner: create/import a new shareable puzzle
  router.post("/owner/puzzles", guard, (req: AuthedRequest, res) => {
    const validated = validatePuzzleData(req.body?.puzzle ?? req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const useRandomSlug = Boolean(req.body?.unguessableLink);
    const desiredSlug =
      typeof req.body?.slug === "string" && req.body.slug.trim()
        ? req.body.slug
        : useRandomSlug
        ? generateShareSlug(validated.puzzle.title)
        : validated.puzzle.title;
    const slug = uniqueSlug(db, desiredSlug);
    const isPublic = req.body?.isPublic === false ? 0 : 1;
    const listed = req.body?.listed === false ? 0 : 1;
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO puzzles (slug, title, rows_json, clues_json, circles_json, is_public, listed, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        slug,
        validated.puzzle.title,
        JSON.stringify(validated.puzzle.rows),
        JSON.stringify(validated.puzzle.clues),
        JSON.stringify(validated.puzzle.circles),
        isPublic,
        listed,
        req.owner?.email ?? null,
        now,
        now
      );

    const created = db.prepare("SELECT * FROM puzzles WHERE id = ?").get(result.lastInsertRowid) as unknown as PuzzleRow;
    res.status(201).json({ puzzle: hydratePuzzle(created) });
  });

  // Owner: update puzzle visibility, listed state, or title
  router.patch("/owner/puzzles/:slug", guard, (req, res) => {
    const slug = String(req.params.slug ?? "");
    const existing = db.prepare("SELECT * FROM puzzles WHERE slug = ?").get(slug) as unknown as PuzzleRow | undefined;
    if (!existing) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }

    const nextTitle =
      typeof req.body?.title === "string" && req.body.title.trim() ? req.body.title.trim() : existing.title;
    const nextPublic =
      typeof req.body?.isPublic === "boolean" ? (req.body.isPublic ? 1 : 0) : existing.is_public;
    const nextListed =
      typeof req.body?.listed === "boolean" ? (req.body.listed ? 1 : 0) : existing.listed;
    const now = new Date().toISOString();

    db.prepare("UPDATE puzzles SET title = ?, is_public = ?, listed = ?, updated_at = ? WHERE id = ?").run(
      nextTitle,
      nextPublic,
      nextListed,
      now,
      existing.id
    );

    const updated = db.prepare("SELECT * FROM puzzles WHERE id = ?").get(existing.id) as unknown as PuzzleRow;
    res.json({ puzzle: hydratePuzzle(updated) });
  });

  // Owner: rotate a puzzle's slug to a new unguessable link (revoking old link)
  router.post("/owner/puzzles/:slug/rotate-link", guard, (req, res) => {
    const slug = String(req.params.slug ?? "");
    if (slug === "default") {
      res.status(400).json({ error: "The default puzzle slug cannot be rotated; duplicate or import a puzzle for an unguessable link." });
      return;
    }
    const existing = db.prepare("SELECT * FROM puzzles WHERE slug = ?").get(slug) as unknown as PuzzleRow | undefined;
    if (!existing) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }
    const newSlug = uniqueSlug(db, generateShareSlug(existing.title));
    const now = new Date().toISOString();
    db.prepare("UPDATE puzzles SET slug = ?, listed = 0, updated_at = ? WHERE id = ?").run(
      newSlug,
      now,
      existing.id
    );
    const updated = db.prepare("SELECT * FROM puzzles WHERE id = ?").get(existing.id) as unknown as PuzzleRow;
    res.json({ puzzle: hydratePuzzle(updated) });
  });

  // Owner: delete a puzzle (if not the only puzzle)
  router.delete("/owner/puzzles/:slug", guard, (req, res) => {
    const slug = String(req.params.slug ?? "");
    const count = db.prepare("SELECT COUNT(*) AS cnt FROM puzzles").get() as { cnt: number };
    if (count.cnt <= 1) {
      res.status(400).json({ error: "Cannot delete the last remaining puzzle." });
      return;
    }
    const existing = db.prepare("SELECT id FROM puzzles WHERE slug = ?").get(slug) as { id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }
    db.prepare("DELETE FROM puzzles WHERE id = ?").run(existing.id);
    res.json({ ok: true });
  });

  return router;
}
