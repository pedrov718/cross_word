import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { getAuthenticatedOwner, requireOwner } from "../auth.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { compilePuzzle, getClueText, getEntryAnswer } from "../../shared/crossword.js";
import type { ClueCommentRecord, FeedbackSubmissionRecord, PuzzleData } from "../../shared/types.js";

interface PuzzleDbRow {
  id: number;
  slug: string;
  title: string;
  rows_json: string;
  clues_json: string;
  circles_json: string;
  is_public: number;
}

interface SubmissionDbRow {
  id: number;
  puzzle_id: number;
  puzzle_slug: string;
  puzzle_title: string;
  tester_name: string;
  overall_notes: string;
  completed: number;
  elapsed_seconds: number;
  checks_used: number;
  reveals_used: number;
  reviewed: number;
  owner_notes: string;
  created_at: string;
}

export function createFeedbackRouter(db: DatabaseSync): Router {
  const router = Router();
  const guard = requireOwner(db);
  const feedbackLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: "Too many feedback submissions from this IP. Please try again shortly.",
  });

  // Public: submit playtest feedback for a puzzle
  router.post("/puzzles/:slug/feedback", feedbackLimiter, (req, res) => {
    const slug = String(req.params.slug ?? "");
    const puzzleRow = db
      .prepare("SELECT id, slug, title, rows_json, clues_json, circles_json, is_public FROM puzzles WHERE slug = ?")
      .get(slug) as PuzzleDbRow | undefined;

    if (!puzzleRow) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }
    if (!puzzleRow.is_public && !getAuthenticatedOwner(db, req)) {
      res.status(404).json({ error: "Puzzle not found." });
      return;
    }

    const testerName =
      typeof req.body?.testerName === "string" && req.body.testerName.trim()
        ? req.body.testerName.trim().slice(0, 80)
        : "Anonymous tester";
    const overallNotes =
      typeof req.body?.overallNotes === "string" ? req.body.overallNotes.trim().slice(0, 4000) : "";
    const completed = Boolean(req.body?.completed) ? 1 : 0;
    const elapsedSeconds = Math.max(0, Math.min(86400, Number(req.body?.elapsedSeconds) || 0));
    const checksUsed = Math.max(0, Math.min(9999, Number(req.body?.checksUsed) || 0));
    const revealsUsed = Math.max(0, Math.min(9999, Number(req.body?.revealsUsed) || 0));
    const gridLetters = typeof req.body?.gridLetters === "string" ? req.body.gridLetters.slice(0, 1000) : "";
    const commentsObj =
      req.body?.comments && typeof req.body.comments === "object"
        ? (req.body.comments as Record<string, unknown>)
        : {};

    const puzzle: PuzzleData = {
      title: puzzleRow.title,
      rows: JSON.parse(puzzleRow.rows_json) as string[],
      clues: JSON.parse(puzzleRow.clues_json) as PuzzleData["clues"],
      circles: JSON.parse(puzzleRow.circles_json) as [number, number][],
    };
    const compiled = compilePuzzle(puzzle);

    const commentRows: Array<{
      clueKey: string;
      dir: "A" | "D";
      num: number;
      answer: string;
      clueText: string;
      comment: string;
    }> = [];

    for (const idx of compiled.order) {
      const entry = compiled.entries[idx];
      const key = `${entry.num}${entry.dir}`;
      const rawComment = commentsObj[key];
      if (typeof rawComment !== "string") continue;
      const trimmed = rawComment.trim();
      if (!trimmed) continue;
      commentRows.push({
        clueKey: key,
        dir: entry.dir,
        num: entry.num,
        answer: getEntryAnswer(puzzle, entry),
        clueText: getClueText(puzzle, entry.dir, entry.num),
        comment: trimmed.slice(0, 2000),
      });
    }

    if (commentRows.length === 0 && !overallNotes && !completed) {
      res.status(400).json({ error: "Add at least one clue comment, overall note, or complete the puzzle before submitting." });
      return;
    }

    const now = new Date().toISOString();
    let submissionId = 0;

    db.exec("BEGIN");
    try {
      const subRes = db
        .prepare(
          `INSERT INTO submissions (puzzle_id, tester_name, overall_notes, completed, elapsed_seconds, checks_used, reveals_used, grid_letters, reviewed, owner_notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?)`
        )
        .run(
          puzzleRow.id,
          testerName,
          overallNotes,
          completed,
          elapsedSeconds,
          checksUsed,
          revealsUsed,
          gridLetters,
          now
        );
      submissionId = Number(subRes.lastInsertRowid);

      const insertComment = db.prepare(
        `INSERT INTO clue_comments (submission_id, clue_key, dir, num, answer, clue_text, comment)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const c of commentRows) {
        insertComment.run(submissionId, c.clueKey, c.dir, c.num, c.answer, c.clueText, c.comment);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    res.status(201).json({
      ok: true,
      submissionId,
      commentCount: commentRows.length,
      createdAt: now,
    });
  });

  // Owner: list all feedback submissions with comments
  router.get("/owner/feedback", guard, (req, res) => {
    const puzzleSlug = typeof req.query.puzzleSlug === "string" ? req.query.puzzleSlug.trim() : "";
    const reviewedFilter = typeof req.query.reviewed === "string" ? req.query.reviewed.trim() : "";

    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (puzzleSlug && puzzleSlug !== "all") {
      conditions.push("p.slug = ?");
      params.push(puzzleSlug);
    }
    if (reviewedFilter === "true") {
      conditions.push("s.reviewed = 1");
    } else if (reviewedFilter === "false") {
      conditions.push("s.reviewed = 0");
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const subRows = db
      .prepare(
        `SELECT s.id, s.puzzle_id, p.slug AS puzzle_slug, p.title AS puzzle_title,
                s.tester_name, s.overall_notes, s.completed, s.elapsed_seconds,
                s.checks_used, s.reveals_used, s.reviewed, s.owner_notes, s.created_at
         FROM submissions s
         JOIN puzzles p ON p.id = s.puzzle_id
         ${whereClause}
         ORDER BY s.created_at DESC, s.id DESC`
      )
      .all(...params) as unknown as SubmissionDbRow[];

    const commentRows = db
      .prepare(
        `SELECT id, submission_id AS submissionId, clue_key AS clueKey, dir, num, answer, clue_text AS clueText, comment
         FROM clue_comments
         ORDER BY CASE WHEN dir = 'A' THEN 0 ELSE 1 END, num ASC, id ASC`
      )
      .all() as unknown as ClueCommentRecord[];

    const commentsBySub = new Map<number, ClueCommentRecord[]>();
    for (const c of commentRows) {
      const list = commentsBySub.get(c.submissionId);
      if (list) list.push(c);
      else commentsBySub.set(c.submissionId, [c]);
    }

    const submissions: FeedbackSubmissionRecord[] = subRows.map((s) => ({
      id: s.id,
      puzzleId: s.puzzle_id,
      puzzleSlug: s.puzzle_slug,
      puzzleTitle: s.puzzle_title,
      testerName: s.tester_name,
      overallNotes: s.overall_notes,
      completed: Boolean(s.completed),
      elapsedSeconds: s.elapsed_seconds,
      checksUsed: s.checks_used,
      revealsUsed: s.reveals_used,
      reviewed: Boolean(s.reviewed),
      ownerNotes: s.owner_notes,
      createdAt: s.created_at,
      comments: commentsBySub.get(s.id) ?? [],
    }));

    res.json({ submissions });
  });

  // Owner: update reviewed status or owner notes on a submission
  router.patch("/owner/feedback/:id", guard, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid submission ID." });
      return;
    }

    const existing = db.prepare("SELECT id, reviewed, owner_notes FROM submissions WHERE id = ?").get(id) as
      | { id: number; reviewed: number; owner_notes: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: "Submission not found." });
      return;
    }

    const nextReviewed =
      typeof req.body?.reviewed === "boolean" ? (req.body.reviewed ? 1 : 0) : existing.reviewed;
    const nextNotes =
      typeof req.body?.ownerNotes === "string" ? req.body.ownerNotes.slice(0, 2000) : existing.owner_notes;

    db.prepare("UPDATE submissions SET reviewed = ?, owner_notes = ? WHERE id = ?").run(
      nextReviewed,
      nextNotes,
      id
    );

    res.json({ ok: true, reviewed: Boolean(nextReviewed), ownerNotes: nextNotes });
  });

  // Owner: delete a submission
  router.delete("/owner/feedback/:id", guard, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid submission ID." });
      return;
    }
    const result = db.prepare("DELETE FROM submissions WHERE id = ?").run(id);
    if (result.changes === 0) {
      res.status(404).json({ error: "Submission not found." });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
