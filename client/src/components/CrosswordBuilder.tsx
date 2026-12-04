import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Circle, Grid, Save, Send, Square, Upload, X } from "lucide-react";
import { api } from "../lib/api";
import {
  MobileCrosswordInput,
  shouldUseNativeTouchInput,
  type MobileCrosswordInputHandle,
} from "./MobileCrosswordInput";
import { compilePuzzle, getEntryAnswer, validatePuzzleData } from "../../../shared/crossword";
import type { Direction, PuzzleData, PuzzleRecord } from "../../../shared/types";

type ToolMode = "letter" | "block" | "circle";
type VisibilityMode = "unlisted" | "public" | "draft";

interface CrosswordBuilderProps {
  initialPuzzle?: PuzzleRecord | null;
  onSaved: (puzzle: PuzzleRecord) => void;
  onCancel: () => void;
}

function createEmptyRows(size: number): string[] {
  return Array.from({ length: size }, () => ".".repeat(size));
}

function resizeRows(oldRows: string[], newSize: number): string[] {
  const oldSize = oldRows.length;
  return Array.from({ length: newSize }, (_, r) =>
    Array.from({ length: newSize }, (__, c) => (r < oldSize && c < oldSize ? oldRows[r][c] : ".")).join("")
  );
}

function extractPuzzleFromUpload(content: string): PuzzleData | null {
  const trimmed = content.trim();
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed) as PuzzleData;
  }
  const match = content.match(/const\s+PUZZLE\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (match) {
    return JSON.parse(match[1]) as PuzzleData;
  }
  return null;
}

export const CrosswordBuilder: React.FC<CrosswordBuilderProps> = ({
  initialPuzzle,
  onSaved,
  onCancel,
}) => {
  const isEditing = Boolean(initialPuzzle);

  const [title, setTitle] = useState(initialPuzzle?.title || "Untitled Crossword");
  const [rows, setRows] = useState<string[]>(() => initialPuzzle?.rows ?? createEmptyRows(15));
  const [cluesA, setCluesA] = useState<Record<string, string>>(() => initialPuzzle?.clues.A ?? {});
  const [cluesD, setCluesD] = useState<Record<string, string>>(() => initialPuzzle?.clues.D ?? {});
  const [circleSet, setCircleSet] = useState<Set<string>>(
    () => new Set((initialPuzzle?.circles ?? []).map(([r, c]) => `${r},${c}`))
  );

  const [visibility, setVisibility] = useState<VisibilityMode>(() => {
    if (!initialPuzzle) return "unlisted";
    if (!initialPuzzle.isPublic) return "draft";
    return initialPuzzle.listed ? "public" : "unlisted";
  });

  const [tool, setTool] = useState<ToolMode>("letter");
  const [symmetry, setSymmetry] = useState(true);
  const [sel, setSel] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [dir, setDir] = useState<Direction>("A");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const mobileInputRef = useRef<MobileCrosswordInputHandle | null>(null);
  const lastPointerTypeRef = useRef<string | null>(null);

  const puzzleSnapshot: PuzzleData = useMemo(
    () => ({
      title: title.trim() || "Untitled Crossword",
      rows,
      clues: { A: cluesA, D: cluesD },
      circles: Array.from(circleSet).map((key) => {
        const [r, c] = key.split(",").map(Number);
        return [r, c] as [number, number];
      }),
    }),
    [title, rows, cluesA, cluesD, circleSet]
  );

  const compiled = useMemo(() => compilePuzzle(puzzleSnapshot), [puzzleSnapshot]);
  const n = rows.length;

  const stats = useMemo(() => {
    let blocks = 0;
    let emptyWhite = 0;
    let isolated = 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const ch = rows[r][c];
        if (ch === "#") {
          blocks++;
        } else {
          if (ch === ".") emptyWhite++;
          const key = `${r},${c}`;
          if (compiled.entryAt.A[key] === undefined && compiled.entryAt.D[key] === undefined) {
            isolated++;
          }
        }
      }
    }
    const twoLetterWords = compiled.entries.filter((e) => e.cells.length < 3).length;
    const acrossCount = compiled.entries.filter((e) => e.dir === "A").length;
    const downCount = compiled.entries.filter((e) => e.dir === "D").length;
    return {
      blocks,
      blockPct: Math.round((blocks / (n * n)) * 100),
      emptyWhite,
      isolated,
      twoLetterWords,
      acrossCount,
      downCount,
    };
  }, [rows, n, compiled]);

  const activeEntryIdx = useMemo(() => {
    const key = `${sel.r},${sel.c}`;
    if (compiled.entryAt[dir][key] !== undefined) return compiled.entryAt[dir][key];
    const other: Direction = dir === "A" ? "D" : "A";
    return compiled.entryAt[other][key];
  }, [compiled, dir, sel.r, sel.c]);

  const inWordSet = useMemo(() => {
    const s = new Set<string>();
    if (activeEntryIdx !== undefined) {
      for (const [r, c] of compiled.entries[activeEntryIdx].cells) s.add(`${r},${c}`);
    }
    return s;
  }, [compiled, activeEntryIdx]);

  const toggleBlockAt = useCallback(
    (r: number, c: number) => {
      setRows((prev) => {
        const size = prev.length;
        const grid = prev.map((row) => row.split(""));
        const makeBlock = grid[r][c] !== "#";
        const nextVal = makeBlock ? "#" : ".";
        grid[r][c] = nextVal;
        if (symmetry) {
          const sr = size - 1 - r;
          const sc = size - 1 - c;
          grid[sr][sc] = nextVal;
        }
        return grid.map((row) => row.join(""));
      });
      setCircleSet((prev) => {
        const next = new Set(prev);
        if (rows[r][c] !== "#") {
          next.delete(`${r},${c}`);
          if (symmetry) next.delete(`${n - 1 - r},${n - 1 - c}`);
        }
        return next;
      });
    },
    [symmetry, rows, n]
  );

  const toggleCircleAt = useCallback((r: number, c: number) => {
    if (rows[r][c] === "#") return;
    const key = `${r},${c}`;
    setCircleSet((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, [rows]);

  const setCellChar = useCallback((r: number, c: number, ch: string) => {
    setRows((prev) =>
      prev.map((row, ri) => (ri !== r ? row : row.slice(0, c) + ch + row.slice(c + 1)))
    );
  }, []);

  const moveStep = useCallback(
    (r: number, c: number, dr: number, dc: number, skipBlocks = true) => {
      let nr = r + dr;
      let nc = c + dc;
      while (nr >= 0 && nc >= 0 && nr < n && nc < n && skipBlocks && rows[nr][nc] === "#") {
        nr += dr;
        nc += dc;
      }
      if (nr >= 0 && nc >= 0 && nr < n && nc < n) {
        setSel({ r: nr, c: nc });
      }
    },
    [n, rows]
  );

  const typeBuilderLetter = useCallback(
    (ch: string) => {
      if (rows[sel.r][sel.c] === "#") return;
      setCellChar(sel.r, sel.c, ch);
      const dr = dir === "D" ? 1 : 0;
      const dc = dir === "A" ? 1 : 0;
      const nr = sel.r + dr;
      const nc = sel.c + dc;
      if (nr < n && nc < n && rows[nr][nc] !== "#") {
        setSel({ r: nr, c: nc });
      }
    },
    [rows, sel.r, sel.c, setCellChar, dir, n]
  );

  const handleBuilderBackspace = useCallback(() => {
    if (rows[sel.r][sel.c] !== "." && rows[sel.r][sel.c] !== "#") {
      setCellChar(sel.r, sel.c, ".");
      return;
    }
    const dr = dir === "D" ? -1 : 0;
    const dc = dir === "A" ? -1 : 0;
    const pr = sel.r + dr;
    const pc = sel.c + dc;
    if (pr >= 0 && pc >= 0 && rows[pr][pc] !== "#") {
      setSel({ r: pr, c: pc });
      setCellChar(pr, pc, ".");
    }
  }, [rows, sel.r, sel.c, setCellChar, dir]);

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k.length === 1 && /[a-zA-Z]/.test(k)) {
      e.preventDefault();
      typeBuilderLetter(k.toUpperCase());
      return;
    }

    if (k === "#" || k === ".") {
      e.preventDefault();
      toggleBlockAt(sel.r, sel.c);
      return;
    }

    switch (k) {
      case "Backspace":
      case "Delete":
        e.preventDefault();
        handleBuilderBackspace();
        break;
      case "ArrowLeft":
        e.preventDefault();
        moveStep(sel.r, sel.c, 0, -1, false);
        break;
      case "ArrowRight":
        e.preventDefault();
        moveStep(sel.r, sel.c, 0, 1, false);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveStep(sel.r, sel.c, -1, 0, false);
        break;
      case "ArrowDown":
        e.preventDefault();
        moveStep(sel.r, sel.c, 1, 0, false);
        break;
      case " ":
        e.preventDefault();
        setDir((d) => (d === "A" ? "D" : "A"));
        break;
    }
  };

  useEffect(() => {
    setError(null);
  }, [rows, title, visibility]);

  const handleResize = (newSize: number) => {
    if (newSize === n) return;
    const hasContent = rows.some((r) => /[^.]/.test(r));
    if (hasContent && !window.confirm(`Resize grid to ${newSize}×${newSize}? Cells outside the new bounds will be trimmed.`)) {
      return;
    }
    setRows((prev) => resizeRows(prev, newSize));
    setCircleSet((prev) => {
      const next = new Set<string>();
      for (const key of prev) {
        const [r, c] = key.split(",").map(Number);
        if (r < newSize && c < newSize) next.add(key);
      }
      return next;
    });
    setSel({ r: 0, c: 0 });
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      const extracted = extractPuzzleFromUpload(text);
      if (!extracted) {
        setError("Could not find puzzle JSON or `const PUZZLE = {...};` in that file.");
        return;
      }
      const validated = validatePuzzleData(extracted, { allowBlanks: true });
      if (!validated.ok) {
        setError(validated.error);
        return;
      }
      setTitle(validated.puzzle.title);
      setRows(validated.puzzle.rows);
      setCluesA(validated.puzzle.clues.A);
      setCluesD(validated.puzzle.clues.D);
      setCircleSet(new Set(validated.puzzle.circles.map(([r, c]) => `${r},${c}`)));
      setSel({ r: 0, c: 0 });
    } catch {
      setError("Failed to read or parse that file.");
    }
  };

  const handleSave = async (modeOverride?: VisibilityMode) => {
    const targetMode = modeOverride ?? visibility;
    const isPublic = targetMode !== "draft";
    const listed = targetMode === "public";

    // Prune clues that no longer correspond to an active entry number in the grid
    const validA = new Set(compiled.entries.filter((e) => e.dir === "A").map((e) => String(e.num)));
    const validD = new Set(compiled.entries.filter((e) => e.dir === "D").map((e) => String(e.num)));
    const cleanedPuzzle: PuzzleData = {
      ...puzzleSnapshot,
      clues: {
        A: Object.fromEntries(Object.entries(cluesA).filter(([k, v]) => validA.has(k) && v.trim())),
        D: Object.fromEntries(Object.entries(cluesD).filter(([k, v]) => validD.has(k) && v.trim())),
      },
    };

    const validated = validatePuzzleData(cleanedPuzzle, { allowBlanks: !isPublic });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = isEditing && initialPuzzle
        ? await api.updatePuzzle(initialPuzzle.slug, {
            puzzle: validated.puzzle,
            isPublic,
            listed,
          })
        : await api.createPuzzle({
            puzzle: validated.puzzle,
            isPublic,
            listed,
            unguessableLink: targetMode === "unlisted",
          });
      onSaved(res.puzzle);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save puzzle.");
    } finally {
      setSaving(false);
    }
  };

  const acrossEntries = compiled.entries.filter((e) => e.dir === "A");
  const downEntries = compiled.entries.filter((e) => e.dir === "D");

  return (
    <div className="card">
      <div className="builder-topbar">
        <div>
          <h2 style={{ margin: 0, fontSize: "1.2rem", fontFamily: 'Georgia, "Times New Roman", serif' }}>
            {isEditing ? `Edit Puzzle: ${initialPuzzle?.title}` : "Create New Crossword"}
          </h2>
          <p className="portal-subtitle">
            Click cells to place letters or black squares (tip: press <code>.</code> or <code>#</code> for black squares, <code>Space</code> to flip direction).
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.html,.htm"
            style={{ display: "none" }}
            onChange={handleFileImport}
          />
          <button className="btn" type="button" onClick={() => fileInputRef.current?.click()}>
            <Upload size={15} /> Import .html / .json
          </button>
          <button className="btn" type="button" onClick={onCancel}>
            <X size={15} /> Cancel
          </button>
        </div>
      </div>

      <div className="builder-meta-row">
        <div className="field" style={{ flex: "2 1 240px", marginBottom: 0 }}>
          <label htmlFor="builderTitle">Puzzle Title</label>
          <input
            id="builderTitle"
            type="text"
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Sunday Mini / Theme Draft"
          />
        </div>

        <div className="field" style={{ flex: "1 1 130px", marginBottom: 0 }}>
          <label htmlFor="builderSize">Grid Size</label>
          <select
            id="builderSize"
            className="puzzle-select"
            value={n}
            onChange={(e) => handleResize(Number(e.target.value))}
          >
            {[5, 7, 9, 11, 13, 15, 21].map((s) => (
              <option key={s} value={s}>
                {s}&times;{s}
              </option>
            ))}
          </select>
        </div>

        <div className="field" style={{ flex: "2 1 230px", marginBottom: 0 }}>
          <label htmlFor="builderVisibility">Visibility</label>
          <select
            id="builderVisibility"
            className="puzzle-select"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as VisibilityMode)}
          >
            <option value="unlisted">Unlisted (unguessable share link)</option>
            <option value="public">Public &amp; Listed</option>
            <option value="draft">Private Draft (allows blank squares)</option>
          </select>
        </div>
      </div>

      <div className="builder-toolbar">
        <div className="builder-tool-group">
          <button
            type="button"
            className={`btn${tool === "letter" ? " primary" : ""}`}
            onClick={() => {
              setTool("letter");
              gridContainerRef.current?.focus();
            }}
          >
            <Grid size={15} /> Type Letters ({dir === "A" ? "Across" : "Down"})
          </button>
          <button
            type="button"
            className={`btn${tool === "block" ? " primary" : ""}`}
            onClick={() => setTool("block")}
          >
            <Square size={15} /> Black Squares
          </button>
          <button
            type="button"
            className={`btn${tool === "circle" ? " primary" : ""}`}
            onClick={() => setTool("circle")}
          >
            <Circle size={15} /> Circles
          </button>
        </div>

        <div className="builder-tool-group">
          <button
            type="button"
            className="btn"
            onClick={() => setDir((d) => (d === "A" ? "D" : "A"))}
          >
            Dir: <strong>{dir === "A" ? "Across →" : "Down ↓"}</strong>
          </button>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.86rem" }}>
            <input
              type="checkbox"
              checked={symmetry}
              onChange={(e) => setSymmetry(e.target.checked)}
            />
            180° Symmetry
          </label>
        </div>
      </div>

      <div className="builder-stats">
        <span>{n}&times;{n} grid</span>
        <span>&middot; {stats.blocks} black squares ({stats.blockPct}%)</span>
        <span>&middot; {stats.acrossCount} Across, {stats.downCount} Down</span>
        <span>&middot; {stats.emptyWhite} unfilled white cell(s)</span>
        {stats.twoLetterWords > 0 && (
          <span className="warn-txt">&middot; {stats.twoLetterWords} short (&lt;3) word(s)</span>
        )}
        {stats.isolated > 0 && (
          <span className="warn-txt">&middot; {stats.isolated} unchecked isolated cell(s)</span>
        )}
      </div>

      {error && <p className="msg-err">{error}</p>}

      <div className="builder-workspace">
        <div className="builder-grid-col">
          <div
            ref={gridContainerRef}
            tabIndex={0}
            className="board builder-board"
            role="grid"
            aria-label="Crossword builder grid"
            style={{ "--n": n } as React.CSSProperties}
            onPointerDownCapture={(e) => {
              lastPointerTypeRef.current = e.pointerType;
            }}
            onKeyDown={handleGridKeyDown}
          >
            {rows.map((rowStr, r) =>
              rowStr.split("").map((ch, c) => {
                const key = `${r},${c}`;
                const isBlock = ch === "#";
                const isSel = r === sel.r && c === sel.c;
                const isWord = inWordSet.has(key) && !isSel;
                const num = compiled.numbers[key];
                const hasCircle = circleSet.has(key);

                const cls = [
                  "cell",
                  isBlock ? "block" : "",
                  hasCircle ? "circle" : "",
                  isSel ? "sel" : "",
                  isWord ? "word" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div
                    key={key}
                    className={cls}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={(e) => {
                      if (tool === "block" || e.altKey) {
                        toggleBlockAt(r, c);
                        setSel({ r, c });
                        gridContainerRef.current?.focus({ preventScroll: true });
                        return;
                      }
                      if (tool === "circle" || e.shiftKey) {
                        toggleCircleAt(r, c);
                        setSel({ r, c });
                        gridContainerRef.current?.focus({ preventScroll: true });
                        return;
                      }
                      const isTouchTap = shouldUseNativeTouchInput(lastPointerTypeRef.current);
                      const wasFocused = isTouchTap
                        ? mobileInputRef.current?.isFocused() ?? false
                        : document.activeElement === gridContainerRef.current;
                      if (!isBlock && sel.r === r && sel.c === c) {
                        if (wasFocused) {
                          setDir((d) => (d === "A" ? "D" : "A"));
                        }
                      } else {
                        setSel({ r, c });
                      }
                      if (isTouchTap) {
                        mobileInputRef.current?.focus();
                      } else {
                        gridContainerRef.current?.focus({ preventScroll: true });
                      }
                    }}
                  >
                    {!isBlock && num ? <span className="num">{num}</span> : null}
                    {!isBlock ? <span className="ltr">{ch === "." ? "" : ch}</span> : null}
                  </div>
                );
              })
            )}
          </div>
          <MobileCrosswordInput
            ref={mobileInputRef}
            ariaLabel="Crossword builder letter input"
            onLetter={typeBuilderLetter}
            onBackspace={handleBuilderBackspace}
            onSpecialChar={() => toggleBlockAt(sel.r, sel.c)}
            onFlipDir={() => setDir((d) => (d === "A" ? "D" : "A"))}
            onArrow={(dr, dc) => moveStep(sel.r, sel.c, dr, dc, false)}
          />
        </div>

        <div className="builder-clues-col">
          {[
            { label: "Across", dirKey: "A" as const, items: acrossEntries, map: cluesA, setter: setCluesA },
            { label: "Down", dirKey: "D" as const, items: downEntries, map: cluesD, setter: setCluesD },
          ].map(({ label, dirKey, items, map, setter }) => (
            <div className="list-wrap" key={label}>
              <div className="lh" style={{ gridTemplateColumns: "1fr auto" }}>
                <h2>{label} ({items.length})</h2>
                <span className="ch">Fill clues alongside grid answers</span>
              </div>
              <ul className="list builder-clue-list">
                {items.length === 0 ? (
                  <li style={{ gridTemplateColumns: "1fr", color: "var(--muted)", cursor: "default" }}>
                    No {label.toLowerCase()} words yet.
                  </li>
                ) : (
                  items.map((entry) => {
                    const numStr = String(entry.num);
                    const answer = getEntryAnswer(puzzleSnapshot, entry).replace(/\./g, "_");
                    const isEntryActive =
                      activeEntryIdx !== undefined &&
                      compiled.entries[activeEntryIdx]?.dir === dirKey &&
                      compiled.entries[activeEntryIdx]?.num === entry.num;
                    return (
                      <li
                        key={`${entry.num}${dirKey}`}
                        className={`builder-clue-row${isEntryActive ? " active" : ""}`}
                        onClick={() => {
                          setDir(dirKey);
                          const [r, c] = entry.cells[0];
                          setSel({ r, c });
                        }}
                      >
                        <span className="n">{entry.num}</span>
                        <span className="comment-answer builder-clue-answer">
                          {answer}
                        </span>
                        <input
                          type="text"
                          className="input builder-clue-input"
                          placeholder={`Clue for ${entry.num}${dirKey}...`}
                          value={map[numStr] ?? ""}
                          onFocus={() => {
                            setDir(dirKey);
                            const [r, c] = entry.cells[0];
                            setSel({ r, c });
                          }}
                          onChange={(ev) => {
                            const val = ev.target.value;
                            setter((prev) => ({ ...prev, [numStr]: val }));
                          }}
                        />
                      </li>
                    );
                  })
                )}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <div className="builder-footer">
        <button
          type="button"
          className="btn"
          disabled={saving}
          onClick={() => handleSave("draft")}
        >
          <Save size={15} /> {saving ? "Saving..." : "Save Private Draft"}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={saving}
          onClick={() => handleSave(visibility === "draft" ? "unlisted" : visibility)}
        >
          <Send size={15} /> {saving ? "Saving..." : isEditing ? "Save & Publish Changes" : "Publish Crossword"}
        </button>
      </div>
    </div>
  );
};
