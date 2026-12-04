import type { CrosswordEntry, Direction, PuzzleData } from "./types.js";

export interface CompiledPuzzle {
  size: number;
  numbers: Record<string, number>;
  entries: CrosswordEntry[];
  entryAt: Record<Direction, Record<string, number>>;
  order: number[];
  circles: Set<string>;
}

export function isWhiteCell(rows: string[], r: number, c: number): boolean {
  const n = rows.length;
  return r >= 0 && c >= 0 && r < n && c < n && rows[r]?.[c] !== "#";
}

export function compilePuzzle(puzzle: PuzzleData): CompiledPuzzle {
  const rows = puzzle.rows;
  const n = rows.length;
  const circles = new Set((puzzle.circles ?? []).map(([r, c]) => `${r},${c}`));
  const numbers: Record<string, number> = {};
  const entries: CrosswordEntry[] = [];
  const entryAt: Record<Direction, Record<string, number>> = { A: {}, D: {} };

  let counter = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!isWhiteCell(rows, r, c)) continue;
      const startA = !isWhiteCell(rows, r, c - 1) && isWhiteCell(rows, r, c + 1);
      const startD = !isWhiteCell(rows, r - 1, c) && isWhiteCell(rows, r + 1, c);
      if (startA || startD) {
        numbers[`${r},${c}`] = ++counter;
      }
    }
  }

  for (const dir of ["A", "D"] as const) {
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isWhiteCell(rows, r, c)) continue;
        const start =
          dir === "A"
            ? !isWhiteCell(rows, r, c - 1) && isWhiteCell(rows, r, c + 1)
            : !isWhiteCell(rows, r - 1, c) && isWhiteCell(rows, r + 1, c);
        if (!start) continue;

        const cells: [number, number][] = [];
        let rr = r;
        let cc = c;
        while (isWhiteCell(rows, rr, cc)) {
          cells.push([rr, cc]);
          if (dir === "A") cc++;
          else rr++;
        }

        const idx = entries.length;
        entries.push({ dir, num: numbers[`${r},${c}`], cells });
        for (const [a, b] of cells) {
          entryAt[dir][`${a},${b}`] = idx;
        }
      }
    }
  }

  const order = entries
    .map((_, i) => i)
    .sort((a, b) => {
      const A = entries[a];
      const B = entries[b];
      if (A.dir !== B.dir) return A.dir === "A" ? -1 : 1;
      return A.num - B.num;
    });

  return { size: n, numbers, entries, entryAt, order, circles };
}

export function getClueText(puzzle: PuzzleData, dir: Direction, num: number): string {
  return puzzle.clues?.[dir]?.[String(num)] || "(no clue)";
}

export function getEntryAnswer(puzzle: PuzzleData, entry: CrosswordEntry): string {
  return entry.cells.map(([r, c]) => puzzle.rows[r]?.[c] ?? "").join("");
}

export function validatePuzzleData(
  input: unknown,
  options: { allowBlanks?: boolean } = {}
): { ok: true; puzzle: PuzzleData } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Puzzle payload must be a JSON object." };
  }
  const obj = input as Record<string, unknown>;
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "Crossword";
  if (!Array.isArray(obj.rows) || obj.rows.length < 3 || obj.rows.length > 25) {
    return { ok: false, error: "rows must be an array of 3 to 25 strings." };
  }
  const n = obj.rows.length;
  const pattern = options.allowBlanks ? /^[A-Z#.]+$/i : /^[A-Z#]+$/i;
  const rows: string[] = [];
  for (const r of obj.rows) {
    if (typeof r !== "string" || r.length !== n) {
      return { ok: false, error: `Each row must be a string of length ${n} (square grid).` };
    }
    if (!pattern.test(r)) {
      return {
        ok: false,
        error: options.allowBlanks
          ? "Rows may only contain letters A-Z, . for empty cells, and # for black squares."
          : "Every white square must be filled with a letter A-Z before publishing (use # for black squares, or save as a Private Draft).",
      };
    }
    rows.push(r.toUpperCase());
  }

  const cluesRaw = obj.clues as Record<string, unknown> | undefined;
  const cluesA: Record<string, string> = {};
  const cluesD: Record<string, string> = {};
  if (cluesRaw && typeof cluesRaw === "object") {
    if (cluesRaw.A && typeof cluesRaw.A === "object") {
      for (const [k, v] of Object.entries(cluesRaw.A as Record<string, unknown>)) {
        if (typeof v === "string") cluesA[k] = v;
      }
    }
    if (cluesRaw.D && typeof cluesRaw.D === "object") {
      for (const [k, v] of Object.entries(cluesRaw.D as Record<string, unknown>)) {
        if (typeof v === "string") cluesD[k] = v;
      }
    }
  }

  const circles: [number, number][] = [];
  if (Array.isArray(obj.circles)) {
    for (const pair of obj.circles) {
      if (
        Array.isArray(pair) &&
        pair.length === 2 &&
        typeof pair[0] === "number" &&
        typeof pair[1] === "number" &&
        pair[0] >= 0 &&
        pair[0] < n &&
        pair[1] >= 0 &&
        pair[1] < n
      ) {
        circles.push([pair[0], pair[1]]);
      }
    }
  }

  return {
    ok: true,
    puzzle: {
      title,
      rows,
      clues: { A: cluesA, D: cluesD },
      circles,
    },
  };
}

export function buildFeedbackText(
  puzzle: PuzzleData,
  testerName: string,
  comments: Record<string, string>,
  overallNotes = "",
  timestamp = new Date()
): string {
  const compiled = compilePuzzle(puzzle);
  const nl = "\r\n";
  const out: string[] = [];
  out.push("CROSSWORD FEEDBACK");
  out.push(`Puzzle: ${puzzle.title}`);
  out.push(`Tester: ${testerName.trim() || "(no name given)"}`);
  out.push(`Date: ${timestamp.toLocaleString()}`);
  if (overallNotes.trim()) {
    out.push("");
    out.push("OVERALL NOTES");
    out.push(overallNotes.trim());
  }
  out.push("");
  out.push("CLUE COMMENTS");
  let any = false;
  for (const idx of compiled.order) {
    const e = compiled.entries[idx];
    const key = `${e.num}${e.dir}`;
    const text = (comments[key] || "").trim();
    if (!text) continue;
    any = true;
    out.push("");
    out.push(`${key}  ${getEntryAnswer(puzzle, e)}`);
    out.push(`Clue: ${getClueText(puzzle, e.dir, e.num)}`);
    out.push(`Comment: ${text.replace(/\r?\n/g, " ")}`);
  }
  if (!any) {
    out.push("", "(none)");
  }
  return out.join(nl) + nl;
}
