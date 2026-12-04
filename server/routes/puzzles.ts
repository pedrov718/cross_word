import crypto from "node:crypto";
import { Router } from "express";
import { getAuthenticatedOwner, requireOwner, type AuthedRequest } from "../auth.js";
import type { DbClient } from "../db.js";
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
    id: Number(row.id),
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

async function uniqueSlug(db: DbClient, desired: string): Promise<string> {
  const base = toSlug(desired);
  let candidate = base;
  let counter = 2;
  while (await db.get("SELECT 1 FROM puzzles WHERE slug = ?", [candidate])) {
    candidate = `${base}-${counter++}`;
  }
  return candidate;
}

export function createPuzzlesRouter(db: DbClient): Router {
  const router = Router();
  const guard = requireOwner(db);

  // Public list of listed shareable puzzles (unlisted link-only puzzles are omitted)
  router.get("/puzzles/public", async (_req, res) => {
    const rows = await db.all<Pick<PuzzleRow, "id" | "slug" | "title" | "rows_json" | "clues_json" | "created_at">>(
      "SELECT id, slug, title, rows_json, clues_json, created_at FROM puzzles WHERE is_public = 1 AND listed = 1 ORDER BY id ASC"
    );

    const puzzles = rows.map((row) => {
      const p: PuzzleData = {
        title: row.title,
        rows: JSON.parse(row.rows_json) as string[],
        clues: JSON.parse(row.clues_json) as PuzzleData["clues"],
        circles: [],
      };
      const compiled = compilePuzzle(p);
      return {
        slug: row.slug,
        title: row.title,
        size: compiled.size,
        clueCount: compiled.entries.length,
        createdAt: row.created_at,
      };
    });
    res.json({ puzzles });
  });

  // Public fetch of a puzzle for solving (or owner previewing a private puzzle)
  router.get("/puzzles/:slug", async (req, res) => {
    const slug = String(req.params.slug ?? "");
    const row = await db.get<PuzzleRow>(
      "SELECT id, slug, title, rows_json, clues_json, circles_json, is_public, listed, created_by, created_at, updated_at FROM puzzles WHERE slug = ?",
      [slug]
    );

    if (!row) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }

    if (!row.is_public) {
      const owner = await getAuthenticatedOwner(db, req);
      if (!owner) {
        res.status(404).json({ error: "Puzzle not found." });
        return;
      }
    }

    res.json({ puzzle: hydratePuzzle(row) });
  });

  // Owner: list all puzzles with feedback counts
  router.get("/owner/puzzles", guard, async (_req, res) => {
    const rows = await db.all<
      Pick<PuzzleRow, "id" | "slug" | "title" | "rows_json" | "clues_json" | "is_public" | "listed" | "created_at"> & {
        submission_count: number | string;
        comment_count: number | string;
      }
    >(`
      SELECT p.id, p.slug, p.title, p.rows_json, p.clues_json, p.is_public, p.listed, p.created_at,
        (SELECT COUNT(*) FROM submissions s WHERE s.puzzle_id = p.id) AS submission_count,
        (SELECT COUNT(*) FROM clue_comments cc JOIN submissions s2 ON s2.id = cc.submission_id WHERE s2.puzzle_id = p.id) AS comment_count
      FROM puzzles p
      ORDER BY p.id DESC
    `);

    const puzzles = rows.map((row) => {
      const p: PuzzleData = {
        title: row.title,
        rows: JSON.parse(row.rows_json) as string[],
        clues: JSON.parse(row.clues_json) as PuzzleData["clues"],
        circles: [],
      };
      const compiled = compilePuzzle(p);
      return {
        id: Number(row.id),
        slug: row.slug,
        title: row.title,
        size: compiled.size,
        clueCount: compiled.entries.length,
        isPublic: Boolean(row.is_public),
        listed: row.listed === undefined ? true : Boolean(row.listed),
        submissionCount: Number(row.submission_count),
        commentCount: Number(row.comment_count),
        createdAt: row.created_at,
      };
    });

    res.json({ puzzles });
  });

  // Owner: create/import a new shareable puzzle (or private draft)
  router.post("/owner/puzzles", guard, async (req: AuthedRequest, res) => {
    const isPublic = req.body?.isPublic === false ? 0 : 1;
    const validated = validatePuzzleData(req.body?.puzzle ?? req.body, { allowBlanks: isPublic === 0 });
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
    const slug = await uniqueSlug(db, desiredSlug);
    const listed = req.body?.listed === false ? 0 : 1;
    const now = new Date().toISOString();

    const created = await db.get<PuzzleRow>(
      `INSERT INTO puzzles (slug, title, rows_json, clues_json, circles_json, is_public, listed, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
      [
        slug,
        validated.puzzle.title,
        JSON.stringify(validated.puzzle.rows),
        JSON.stringify(validated.puzzle.clues),
        JSON.stringify(validated.puzzle.circles),
        isPublic,
        listed,
        req.owner?.email ?? null,
        now,
        now,
      ]
    );

    if (!created) {
      res.status(500).json({ error: "Failed to create puzzle." });
      return;
    }
    res.status(201).json({ puzzle: hydratePuzzle(created) });
  });

  // Owner: update puzzle content, visibility, listed state, or title
  router.patch("/owner/puzzles/:slug", guard, async (req, res) => {
    const slug = String(req.params.slug ?? "");
    const existing = await db.get<PuzzleRow>("SELECT * FROM puzzles WHERE slug = ?", [slug]);
    if (!existing) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }

    const nextPublic =
      typeof req.body?.isPublic === "boolean" ? (req.body.isPublic ? 1 : 0) : existing.is_public;
    const nextListed =
      typeof req.body?.listed === "boolean" ? (req.body.listed ? 1 : 0) : existing.listed;

    let nextTitle =
      typeof req.body?.title === "string" && req.body.title.trim() ? req.body.title.trim() : existing.title;
    let nextRowsJson = existing.rows_json;
    let nextCluesJson = existing.clues_json;
    let nextCirclesJson = existing.circles_json;

    if (req.body?.puzzle) {
      const validated = validatePuzzleData(req.body.puzzle, { allowBlanks: nextPublic === 0 });
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      nextTitle = validated.puzzle.title;
      nextRowsJson = JSON.stringify(validated.puzzle.rows);
      nextCluesJson = JSON.stringify(validated.puzzle.clues);
      nextCirclesJson = JSON.stringify(validated.puzzle.circles);
    } else if (nextPublic === 1) {
      // Publishing an existing draft: ensure it has no remaining blank cells
      const existingRows = JSON.parse(existing.rows_json) as string[];
      if (existingRows.some((r) => r.includes("."))) {
        res.status(400).json({
          error: "Every white square must be filled with a letter A-Z before publishing this draft.",
        });
        return;
      }
    }

    const now = new Date().toISOString();

    await db.run(
      "UPDATE puzzles SET title = ?, rows_json = ?, clues_json = ?, circles_json = ?, is_public = ?, listed = ?, updated_at = ? WHERE id = ?",
      [nextTitle, nextRowsJson, nextCluesJson, nextCirclesJson, nextPublic, nextListed, now, existing.id]
    );

    const updated = await db.get<PuzzleRow>("SELECT * FROM puzzles WHERE id = ?", [existing.id]);
    res.json({ puzzle: updated ? hydratePuzzle(updated) : null });
  });

  // Owner: rotate a puzzle's slug to a new unguessable link (revoking old link)
  router.post("/owner/puzzles/:slug/rotate-link", guard, async (req, res) => {
    const slug = String(req.params.slug ?? "");
    if (slug === "default") {
      res.status(400).json({
        error: "The default puzzle slug cannot be rotated; duplicate or import a puzzle for an unguessable link.",
      });
      return;
    }
    const existing = await db.get<PuzzleRow>("SELECT * FROM puzzles WHERE slug = ?", [slug]);
    if (!existing) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }
    const newSlug = await uniqueSlug(db, generateShareSlug(existing.title));
    const now = new Date().toISOString();
    await db.run("UPDATE puzzles SET slug = ?, listed = 0, updated_at = ? WHERE id = ?", [
      newSlug,
      now,
      existing.id,
    ]);
    const updated = await db.get<PuzzleRow>("SELECT * FROM puzzles WHERE id = ?", [existing.id]);
    res.json({ puzzle: updated ? hydratePuzzle(updated) : null });
  });

  // Owner: delete a puzzle (if not the only puzzle)
  router.delete("/owner/puzzles/:slug", guard, async (req, res) => {
    const slug = String(req.params.slug ?? "");
    const count = await db.get<{ cnt: number | string }>("SELECT COUNT(*) AS cnt FROM puzzles");
    if (Number(count?.cnt ?? 0) <= 1) {
      res.status(400).json({ error: "Cannot delete the last remaining puzzle." });
      return;
    }
    const existing = await db.get<{ id: number }>("SELECT id FROM puzzles WHERE slug = ?", [slug]);
    if (!existing) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }
    await db.run("DELETE FROM puzzles WHERE id = ?", [existing.id]);
    res.json({ ok: true });
  });

  return router;
}
