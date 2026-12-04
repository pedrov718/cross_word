import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Archive, Check, Copy, Download, Plus, RotateCcw, Send, ShieldCheck, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import {
  MobileCrosswordInput,
  shouldUseNativeTouchInput,
  type MobileCrosswordInputHandle,
} from "./MobileCrosswordInput";
import {
  buildFeedbackText,
  compilePuzzle,
  getClueText,
  isWhiteCell,
} from "../../../shared/crossword";
import type { Direction, PuzzleRecord } from "../../../shared/types";

interface CellState {
  v: string;
  wrong: boolean;
  rev: boolean;
  ok?: boolean;
}

type Scope = "letter" | "word" | "puzzle";

const FIN_TITLE = "When you\u2019re done: submit your feedback directly or download a copy!";
const FIN_READY = "You finished! Submit your feedback so the puzzle author can review it!";

function makeEmptyGrid(rows: string[]): CellState[][] {
  return rows.map((row) => row.split("").map(() => ({ v: "", wrong: false, rev: false })));
}

function findFirstWhite(rows: string[]): { r: number; c: number } {
  const n = rows.length;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (isWhiteCell(rows, r, c)) return { r, c };
    }
  }
  return { r: 0, c: 0 };
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const CrosswordPlayer: React.FC = () => {
  const { slug: routeSlug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();
  const activeSlug = routeSlug || "default";

  const [puzzle, setPuzzle] = useState<PuzzleRecord | null>(null);
  const [publicPuzzles, setPublicPuzzles] = useState<Array<{ slug: string; title: string }>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [grid, setGrid] = useState<CellState[][]>([]);
  const [sel, setSel] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [dir, setDir] = useState<Direction>("A");
  const [comments, setComments] = useState<Record<string, string>>({});
  const [testerName, setTesterName] = useState("");
  const [overallNotes, setOverallNotes] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [checksUsed, setChecksUsed] = useState(0);
  const [revealsUsed, setRevealsUsed] = useState(0);

  const [openMenu, setOpenMenu] = useState<"check" | "reveal" | null>(null);
  const [checkBanner, setCheckBanner] = useState<{ type: "ok" | "err" | "info"; text: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [savedState, setSavedState] = useState(false);

  const finishRef = useRef<HTMLDivElement | null>(null);
  const clueBarRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const mobileInputRef = useRef<MobileCrosswordInputHandle | null>(null);
  const lastPointerTypeRef = useRef<string | null>(null);
  const liRefs = useRef<Record<number, HTMLLIElement | null>>({});
  const wasCompleteRef = useRef(false);
  const hydratedRef = useRef(false);

  const compiled = useMemo(() => (puzzle ? compilePuzzle(puzzle) : null), [puzzle]);
  const storeKey = useMemo(() => `crossword-app-progress:${activeSlug}`, [activeSlug]);

  // Load puzzle & public puzzle list
  useEffect(() => {
    let cancelled = false;
    hydratedRef.current = false;
    wasCompleteRef.current = false;
    setLoadError(null);
    setSubmitMessage(null);
    setSavedState(false);

    Promise.all([
      api.getPuzzle(activeSlug),
      api.listPublicPuzzles().catch(() => ({ puzzles: [] })),
    ])
      .then(([{ puzzle: loaded }, { puzzles }]) => {
        if (cancelled) return;
        setPuzzle(loaded);
        setPublicPuzzles(puzzles.map((p) => ({ slug: p.slug, title: p.title })));
        document.title = loaded.title || "Crossword";

        const nextGrid = makeEmptyGrid(loaded.rows);
        let nextSel = findFirstWhite(loaded.rows);
        let nextDir: Direction = "A";
        let nextComments: Record<string, string> = {};
        let nextName = "";
        let nextNotes = "";
        let nextElapsed = 0;
        let nextChecks = 0;
        let nextReveals = 0;

        try {
          const raw = localStorage.getItem(`crossword-app-progress:${activeSlug}`);
          if (raw) {
            const d = JSON.parse(raw) as {
              v?: string;
              rev?: string;
              r?: number;
              c?: number;
              dir?: Direction;
              comments?: Record<string, string>;
              name?: string;
              overallNotes?: string;
              elapsedSeconds?: number;
              checksUsed?: number;
              revealsUsed?: number;
            };
            const n = loaded.rows.length;
            if (typeof d.v === "string" && typeof d.rev === "string") {
              for (let r = 0; r < n; r++) {
                for (let c = 0; c < n; c++) {
                  if (!isWhiteCell(loaded.rows, r, c)) continue;
                  const ch = d.v[r * n + c];
                  nextGrid[r][c].v = ch && ch !== "." ? ch : "";
                  nextGrid[r][c].rev = d.rev[r * n + c] === "1";
                }
              }
            }
            if (typeof d.r === "number" && typeof d.c === "number" && isWhiteCell(loaded.rows, d.r, d.c)) {
              nextSel = { r: d.r, c: d.c };
              nextDir = d.dir === "D" ? "D" : "A";
            }
            if (d.comments) nextComments = d.comments;
            if (typeof d.name === "string") nextName = d.name;
            if (typeof d.overallNotes === "string") nextNotes = d.overallNotes;
            if (typeof d.elapsedSeconds === "number") nextElapsed = d.elapsedSeconds;
            if (typeof d.checksUsed === "number") nextChecks = d.checksUsed;
            if (typeof d.revealsUsed === "number") nextReveals = d.revealsUsed;
          }
        } catch {
          // Ignore storage read errors
        }

        setGrid(nextGrid);
        setSel(nextSel);
        setDir(nextDir);
        setComments(nextComments);
        setTesterName(nextName);
        setOverallNotes(nextNotes);
        setElapsedSeconds(nextElapsed);
        setChecksUsed(nextChecks);
        setRevealsUsed(nextReveals);

        // Compute initial completion state so reload doesn't auto-scroll
        const n = loaded.rows.length;
        let initiallyComplete = true;
        for (let r = 0; r < n; r++) {
          for (let c = 0; c < n; c++) {
            if (isWhiteCell(loaded.rows, r, c) && nextGrid[r][c].v !== loaded.rows[r][c]) {
              initiallyComplete = false;
              break;
            }
          }
          if (!initiallyComplete) break;
        }
        wasCompleteRef.current = initiallyComplete;
        hydratedRef.current = true;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load puzzle.");
      });

    return () => {
      cancelled = true;
    };
  }, [activeSlug]);

  // Persist to localStorage
  useEffect(() => {
    if (!puzzle || !hydratedRef.current || grid.length === 0) return;
    try {
      const data = JSON.stringify({
        v: grid.map((row) => row.map((x) => x.v || ".").join("")).join(""),
        rev: grid.map((row) => row.map((x) => (x.rev ? "1" : "0")).join("")).join(""),
        r: sel.r,
        c: sel.c,
        dir,
        comments,
        name: testerName,
        overallNotes,
        elapsedSeconds,
        checksUsed,
        revealsUsed,
      });
      localStorage.setItem(storeKey, data);
    } catch {
      // Ignore storage errors
    }
  }, [puzzle, grid, sel, dir, comments, testerName, overallNotes, elapsedSeconds, checksUsed, revealsUsed, storeKey]);

  const isComplete = useMemo(() => {
    if (!puzzle || grid.length === 0) return false;
    const n = puzzle.rows.length;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (isWhiteCell(puzzle.rows, r, c) && grid[r]?.[c]?.v !== puzzle.rows[r][c]) {
          return false;
        }
      }
    }
    return true;
  }, [puzzle, grid]);

  // Timer pauses when hidden or complete
  useEffect(() => {
    if (!puzzle || isComplete) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setElapsedSeconds((prev) => prev + 1);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [puzzle, isComplete]);

  // Scroll finish banner into view on completion transition
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (isComplete && !wasCompleteRef.current) {
      setSavedState(false);
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      const timer = window.setTimeout(() => {
        finishRef.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
      }, 450);
      wasCompleteRef.current = true;
      return () => window.clearTimeout(timer);
    }
    wasCompleteRef.current = isComplete;
  }, [isComplete]);

  const resolveActiveDirection = useCallback(
    (r: number, c: number, preferred: Direction): { idx: number; activeDir: Direction } | null => {
      if (!compiled) return null;
      const key = `${r},${c}`;
      if (compiled.entryAt[preferred][key] !== undefined) {
        return { idx: compiled.entryAt[preferred][key], activeDir: preferred };
      }
      const other: Direction = preferred === "A" ? "D" : "A";
      if (compiled.entryAt[other][key] !== undefined) {
        return { idx: compiled.entryAt[other][key], activeDir: other };
      }
      return null;
    },
    [compiled]
  );

  const activeInfo = useMemo(
    () => resolveActiveDirection(sel.r, sel.c, dir),
    [resolveActiveDirection, sel.r, sel.c, dir]
  );

  const currentEntry = activeInfo && compiled ? compiled.entries[activeInfo.idx] : null;
  const activeDir = activeInfo?.activeDir ?? dir;

  const crossIdx = useMemo(() => {
    if (!compiled) return undefined;
    const other: Direction = activeDir === "A" ? "D" : "A";
    return compiled.entryAt[other][`${sel.r},${sel.c}`];
  }, [compiled, activeDir, sel.r, sel.c]);

  const inWordSet = useMemo(() => {
    const s = new Set<string>();
    if (currentEntry) {
      for (const [r, c] of currentEntry.cells) s.add(`${r},${c}`);
    }
    return s;
  }, [currentEntry]);

  // Keep active & crossing clue visible in clue lists
  useEffect(() => {
    const scrollItem = (li: HTMLLIElement | null) => {
      if (!li || !li.parentElement) return;
      const list = li.parentElement;
      const top = li.offsetTop;
      const bottom = top + li.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top - 4;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
    };
    if (activeInfo) scrollItem(liRefs.current[activeInfo.idx] ?? null);
    if (crossIdx !== undefined) scrollItem(liRefs.current[crossIdx] ?? null);
  }, [activeInfo, crossIdx]);

  // Keep --vvh synced to visualViewport height so mobile clue bar + grid fit above native keyboard
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewportHeight = () => {
      document.documentElement.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    };
    syncViewportHeight();
    vv.addEventListener("resize", syncViewportHeight);
    return () => {
      vv.removeEventListener("resize", syncViewportHeight);
      document.documentElement.style.removeProperty("--vvh");
    };
  }, []);

  // Blur textboxes when clicking outside inputs so typing resumes on grid
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      lastPointerTypeRef.current = e.pointerType;
      const a = document.activeElement as HTMLElement | null;
      const target = e.target as HTMLElement | null;
      if (!a) return;

      if (mobileInputRef.current?.contains(a)) {
        if (!target?.closest(".board, .clue-bar, .tools, .list li")) {
          a.blur();
        }
        return;
      }

      if (
        (a.tagName === "TEXTAREA" || a.tagName === "INPUT" || a.tagName === "SELECT") &&
        !target?.closest("textarea, input, select, summary, label")
      ) {
        a.blur();
      }
    };
    const onDocClick = () => setOpenMenu(null);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onDocClick);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onDocClick);
    };
  }, []);

  const focusBoardKeyboard = useCallback(() => {
    if (!shouldUseNativeTouchInput(lastPointerTypeRef.current)) return;
    mobileInputRef.current?.focus();
    window.setTimeout(() => {
      const bar = clueBarRef.current;
      const board = boardRef.current;
      if (!bar) return;
      const barRect = bar.getBoundingClientRect();
      const boardRect = board?.getBoundingClientRect();
      const vvHeight = window.visualViewport?.height ?? window.innerHeight;
      if (barRect.top < 0 || (boardRect && boardRect.bottom > vvHeight - 8)) {
        bar.scrollIntoView({ block: "start", behavior: "smooth" });
      }
    }, 160);
  }, []);

  const flipDirection = useCallback(
    (openMobileKbd = false) => {
      if (!puzzle || !compiled || !isWhiteCell(puzzle.rows, sel.r, sel.c)) return;
      const other: Direction = activeDir === "A" ? "D" : "A";
      if (compiled.entryAt[other][`${sel.r},${sel.c}`] !== undefined) {
        setDir(other);
      }
      if (openMobileKbd) {
        focusBoardKeyboard();
      } else if (mobileInputRef.current?.isFocused()) {
        mobileInputRef.current.reset();
      }
    },
    [puzzle, compiled, sel.r, sel.c, activeDir, focusBoardKeyboard]
  );

  const gotoEntry = useCallback(
    (entryIdx: number, openMobileKbd = false) => {
      if (!compiled) return;
      const e = compiled.entries[entryIdx];
      if (!e) return;
      setDir(e.dir);
      const empty = e.cells.find(([r, c]) => !grid[r]?.[c]?.v);
      const [r, c] = empty ?? e.cells[0];
      setSel({ r, c });
      if (openMobileKbd) {
        focusBoardKeyboard();
      } else if (mobileInputRef.current?.isFocused()) {
        mobileInputRef.current.reset();
      }
    },
    [compiled, grid, focusBoardKeyboard]
  );

  const stepClue = useCallback(
    (delta: number) => {
      if (!compiled || !activeInfo) return;
      const pos = compiled.order.indexOf(activeInfo.idx);
      const next = compiled.order[(pos + delta + compiled.order.length) % compiled.order.length];
      gotoEntry(next);
    },
    [compiled, activeInfo, gotoEntry]
  );

  const selectCell = useCallback(
    (r: number, c: number, openMobileKbd = false) => {
      if (!puzzle || !compiled || !isWhiteCell(puzzle.rows, r, c)) return;
      const isTouchTap = openMobileKbd && shouldUseNativeTouchInput(lastPointerTypeRef.current);
      const wasKbdFocused = mobileInputRef.current?.isFocused() ?? false;
      if (sel.r === r && sel.c === c) {
        if (!isTouchTap || wasKbdFocused) {
          const other: Direction = activeDir === "A" ? "D" : "A";
          if (compiled.entryAt[other][`${r},${c}`] !== undefined) {
            setDir(other);
          }
        }
      } else {
        setSel({ r, c });
        if (compiled.entryAt[activeDir][`${r},${c}`] === undefined) {
          setDir(activeDir === "A" ? "D" : "A");
        }
      }
      if (openMobileKbd) {
        focusBoardKeyboard();
      } else if (mobileInputRef.current?.isFocused()) {
        mobileInputRef.current.reset();
      }
    },
    [puzzle, compiled, sel.r, sel.c, activeDir, focusBoardKeyboard]
  );

  const typeLetter = useCallback(
    (ch: string) => {
      if (!currentEntry) return;
      setCheckBanner(null);
      setGrid((prev) =>
        prev.map((row, r) =>
          r !== sel.r ? row : row.map((cell, c) => (c !== sel.c ? cell : { v: ch, wrong: false, rev: false, ok: false }))
        )
      );
      const pos = currentEntry.cells.findIndex(([r, c]) => r === sel.r && c === sel.c);
      if (pos >= 0 && pos < currentEntry.cells.length - 1) {
        const [nr, nc] = currentEntry.cells[pos + 1];
        setSel({ r: nr, c: nc });
      }
    },
    [currentEntry, sel.r, sel.c]
  );

  const handleBackspace = useCallback(() => {
    if (!currentEntry) return;
    setCheckBanner(null);
    const curCell = grid[sel.r]?.[sel.c];
    if (curCell?.v) {
      setGrid((prev) =>
        prev.map((row, r) =>
          r !== sel.r ? row : row.map((cell, c) => (c !== sel.c ? cell : { v: "", wrong: false, rev: false, ok: false }))
        )
      );
      return;
    }
    const pos = currentEntry.cells.findIndex(([r, c]) => r === sel.r && c === sel.c);
    if (pos > 0) {
      const [pr, pc] = currentEntry.cells[pos - 1];
      setSel({ r: pr, c: pc });
      setGrid((prev) =>
        prev.map((row, r) =>
          r !== pr ? row : row.map((cell, c) => (c !== pc ? cell : { v: "", wrong: false, rev: false, ok: false }))
        )
      );
    }
  }, [currentEntry, grid, sel.r, sel.c]);

  const handleArrow = useCallback(
    (dr: number, dc: number) => {
      if (!puzzle || !compiled) return;
      const wantDir: Direction = dr !== 0 ? "D" : "A";
      if (wantDir !== activeDir) {
        if (compiled.entryAt[wantDir][`${sel.r},${sel.c}`] !== undefined) {
          setDir(wantDir);
        }
        return;
      }
      const n = puzzle.rows.length;
      let r = sel.r + dr;
      let c = sel.c + dc;
      while (r >= 0 && c >= 0 && r < n && c < n && !isWhiteCell(puzzle.rows, r, c)) {
        r += dr;
        c += dc;
      }
      if (isWhiteCell(puzzle.rows, r, c)) {
        setSel({ r, c });
        if (compiled.entryAt[activeDir][`${r},${c}`] === undefined) {
          setDir(activeDir === "A" ? "D" : "A");
        }
      }
    },
    [puzzle, compiled, activeDir, sel.r, sel.c]
  );

  // Global keyboard handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const k = e.key;
      if (k.length === 1 && /[a-zA-Z]/.test(k)) {
        e.preventDefault();
        typeLetter(k.toUpperCase());
        return;
      }
      switch (k) {
        case "Backspace":
        case "Delete":
          e.preventDefault();
          handleBackspace();
          break;
        case "ArrowLeft":
          e.preventDefault();
          handleArrow(0, -1);
          break;
        case "ArrowRight":
          e.preventDefault();
          handleArrow(0, 1);
          break;
        case "ArrowUp":
          e.preventDefault();
          handleArrow(-1, 0);
          break;
        case "ArrowDown":
          e.preventDefault();
          handleArrow(1, 0);
          break;
        case " ":
          e.preventDefault();
          selectCell(sel.r, sel.c);
          break;
        case "Tab":
        case "Enter":
          e.preventDefault();
          stepClue(e.shiftKey ? -1 : 1);
          break;
        case "Escape":
          setOpenMenu(null);
          break;
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [typeLetter, handleBackspace, handleArrow, selectCell, sel.r, sel.c, stepClue]);

  const scopeCells = (scope: Scope): [number, number][] => {
    if (!puzzle) return [];
    if (scope === "letter") return [[sel.r, sel.c]];
    if (scope === "word") return currentEntry?.cells ?? [];
    const all: [number, number][] = [];
    const n = puzzle.rows.length;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (isWhiteCell(puzzle.rows, r, c)) all.push([r, c]);
      }
    }
    return all;
  };

  const doCheck = (scope: Scope) => {
    if (!puzzle) return;
    setOpenMenu(null);
    const cells = scopeCells(scope);
    const targets = new Set(cells.map(([r, c]) => `${r},${c}`));
    setChecksUsed((n) => n + 1);

    let wrongCount = 0;
    let rightCount = 0;
    let emptyCount = 0;
    for (const [r, c] of cells) {
      const val = grid[r]?.[c]?.v || "";
      if (!val) emptyCount++;
      else if (val !== puzzle.rows[r][c]) wrongCount++;
      else rightCount++;
    }

    setGrid((prev) =>
      prev.map((row, r) =>
        row.map((cell, c) => {
          if (!targets.has(`${r},${c}`)) return cell;
          if (!cell.v) {
            return { ...cell, wrong: false, ok: false };
          }
          if (cell.v !== puzzle.rows[r][c]) {
            return { ...cell, wrong: true, ok: false };
          }
          return { ...cell, wrong: false, ok: true };
        })
      )
    );

    const scopeLabel =
      scope === "letter"
        ? "Letter check"
        : scope === "word"
        ? `Word check (${currentEntry ? `${currentEntry.num}${currentEntry.dir}` : "word"})`
        : "Puzzle check";

    if (wrongCount > 0) {
      setCheckBanner({
        type: "err",
        text: `${scopeLabel}: ${wrongCount} incorrect letter${wrongCount === 1 ? "" : "s"} marked in red${emptyCount > 0 ? ` (${emptyCount} empty)` : ""}.`,
      });
    } else if (rightCount > 0 && emptyCount === 0) {
      setCheckBanner({
        type: "ok",
        text: `${scopeLabel}: all ${rightCount} letter${rightCount === 1 ? "" : "s"} ${rightCount === 1 ? "is" : "are"} correct!`,
      });
    } else if (rightCount > 0) {
      setCheckBanner({
        type: "info",
        text: `${scopeLabel}: ${rightCount} correct so far, ${emptyCount} still empty.`,
      });
    } else {
      setCheckBanner({
        type: "info",
        text: `${scopeLabel}: fill in a letter first to check.`,
      });
    }
  };

  const doReveal = (scope: Scope) => {
    if (!puzzle) return;
    setOpenMenu(null);
    if (scope === "puzzle" && !window.confirm("Reveal the whole puzzle?")) return;
    const targets = new Set(scopeCells(scope).map(([r, c]) => `${r},${c}`));
    setRevealsUsed((n) => n + 1);
    setCheckBanner(null);
    setGrid((prev) =>
      prev.map((row, r) =>
        row.map((cell, c) => {
          if (!targets.has(`${r},${c}`)) return cell;
          const sol = puzzle.rows[r][c];
          if (cell.v !== sol || cell.wrong) {
            return { v: sol, wrong: false, rev: true, ok: false };
          }
          return { ...cell, wrong: false };
        })
      )
    );
  };

  const resetAll = () => {
    if (!puzzle) return;
    if (!window.confirm("Clear all your answers and start over? Your comments will be kept.")) return;
    setGrid(makeEmptyGrid(puzzle.rows));
    setSel(findFirstWhite(puzzle.rows));
    setDir("A");
    setElapsedSeconds(0);
    setChecksUsed(0);
    setRevealsUsed(0);
    setCheckBanner(null);
    setSavedState(false);
  };

  const copyShareLink = async () => {
    const isLocalHost =
      window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    const shareUrl = `${window.location.origin}/p/${encodeURIComponent(activeSlug)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      if (isLocalHost) {
        setSubmitMessage({
          type: "err",
          text: `Copied ${shareUrl} — note: localhost links only work on this PC. Deploy the app to get a real URL you can email.`,
        });
      }
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      window.prompt("Copy this shareable puzzle link:", shareUrl);
    }
  };

  const handleDownloadTxt = () => {
    if (!puzzle) return;
    const text = buildFeedbackText(puzzle, testerName, comments, overallNotes);
    const who =
      (testerName.trim() || "tester")
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase() || "tester";
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `crossword-feedback-${activeSlug}-${who}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSubmitOnline = async () => {
    if (!puzzle) return;
    setSubmitting(true);
    setSubmitMessage(null);
    try {
      const gridLetters = grid.map((row) => row.map((x) => x.v || ".").join("")).join("");
      const res = await api.submitFeedback(activeSlug, {
        testerName: testerName.trim() || "Anonymous tester",
        overallNotes,
        completed: isComplete,
        elapsedSeconds,
        checksUsed,
        revealsUsed,
        gridLetters,
        comments,
      });
      setSavedState(true);
      setSubmitMessage({
        type: "ok",
        text: `Feedback submitted (#${res.submissionId}, ${res.commentCount} clue comments saved). Thank you!`,
      });
    } catch (err) {
      setSubmitMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Could not submit feedback.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loadError) {
    return (
      <div className="portal-wrap">
        <div className="card auth-card">
          <h2>Puzzle not found</h2>
          <p className="msg-err">{loadError}</p>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <Link className="btn" to="/">
              Go to default puzzle
            </Link>
            <Link className="btn" to="/owner">
              Owner Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!puzzle || !compiled || grid.length === 0) {
    return (
      <div className="portal-wrap">
        <p>Loading crossword...</p>
      </div>
    );
  }

  const acrossEntries = compiled.entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.dir === "A");
  const downEntries = compiled.entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.dir === "D");

  const commentedCount = Object.values(comments).filter((v) => v.trim()).length;

  return (
    <>
      <header className="cw-header">
        <div className="cw-header-left">
          <h1>{puzzle.title}</h1>
          {publicPuzzles.length > 1 && (
            <select
              className="puzzle-select"
              aria-label="Select puzzle"
              value={activeSlug}
              onChange={(e) => navigate(e.target.value === "default" ? "/" : `/p/${e.target.value}`)}
            >
              {publicPuzzles.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
          <div className="tools">
            <div className={`menu${openMenu === "check" ? " open" : ""}`}>
              <button
                className="btn check"
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu((m) => (m === "check" ? null : "check"));
                }}
              >
                <Check size={16} aria-hidden="true" />
                Check
              </button>
              <div className="drop">
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => doCheck("letter")}>
                  Letter
                </button>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => doCheck("word")}>
                  Word
                </button>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => doCheck("puzzle")}>
                  Puzzle
                </button>
              </div>
            </div>

            <div className={`menu${openMenu === "reveal" ? " open" : ""}`}>
              <button
                className="btn reveal"
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu((m) => (m === "reveal" ? null : "reveal"));
                }}
              >
                <Sparkles size={16} aria-hidden="true" />
                Reveal
              </button>
              <div className="drop">
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => doReveal("letter")}>
                  Letter
                </button>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => doReveal("word")}>
                  Word
                </button>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => doReveal("puzzle")}>
                  Puzzle
                </button>
              </div>
            </div>

            <button
              className="btn reset"
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={resetAll}
            >
              <RotateCcw size={15} aria-hidden="true" />
              Reset
            </button>
          </div>
        </div>

        <div className="cw-header-right">
          <span className="timer-pill" title="Solve timer">
            {formatDuration(elapsedSeconds)}
          </span>
          <Link className="btn" to="/archive">
            <Archive size={15} aria-hidden="true" />
            Archive
          </Link>
          <Link className="btn" to="/create">
            <Plus size={15} aria-hidden="true" />
            Create Crossword
          </Link>
          <button
            className="btn"
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={copyShareLink}
          >
            <Copy size={15} aria-hidden="true" />
            {copiedLink ? "Link copied!" : "Share"}
          </button>
          <Link className="btn" to="/owner">
            <ShieldCheck size={15} aria-hidden="true" />
            Owner Portal
          </Link>
        </div>
      </header>

      <main className="cw-main">
        <section className="play">
          <div
            ref={clueBarRef}
            className="clue-bar"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              flipDirection(true);
            }}
          >
            <button
              className="arrow"
              type="button"
              aria-label="Previous clue"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => stepClue(-1)}
            >
              &#8249;
            </button>
            <button
              type="button"
              className="label dir-toggle"
              title="Switch Across / Down"
              aria-label={
                currentEntry
                  ? `${currentEntry.num} ${currentEntry.dir === "A" ? "Across" : "Down"}. Tap to switch direction`
                  : "Switch direction"
              }
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => flipDirection(true)}
            >
              {currentEntry ? `${currentEntry.num}${currentEntry.dir}` : ""}{" "}
              <span className="dir-arrow" aria-hidden="true">
                {activeDir === "A" ? "→" : "↓"}
              </span>
            </button>
            <div className="text">
              {currentEntry ? getClueText(puzzle, currentEntry.dir, currentEntry.num) : ""}
            </div>
            <button
              className="arrow"
              type="button"
              aria-label="Next clue"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => stepClue(1)}
            >
              &#8250;
            </button>
          </div>

          {(checkBanner || isComplete) && (
            <div
              className={`check-banner ${checkBanner ? checkBanner.type : "ok"}`}
              role="status"
              aria-live="polite"
            >
              {checkBanner
                ? checkBanner.text
                : `Puzzle solved in ${formatDuration(elapsedSeconds)}! Submit your feedback in the comments panel.`}
            </div>
          )}

          <div
            ref={boardRef}
            className="board"
            role="grid"
            aria-label="Crossword grid"
            style={{ "--n": compiled.size } as React.CSSProperties}
          >
            {puzzle.rows.map((rowStr, r) =>
              rowStr.split("").map((_, c) => {
                const white = isWhiteCell(puzzle.rows, r, c);
                const key = `${r},${c}`;
                const num = compiled.numbers[key];
                const cell = grid[r]?.[c];
                const isSel = r === sel.r && c === sel.c;
                const isWord = inWordSet.has(key) && !isSel;
                const hasCircle = compiled.circles.has(key);

                const cls = [
                  "cell",
                  white ? "" : "block",
                  hasCircle ? "circle" : "",
                  isSel ? "sel" : "",
                  isWord ? "word" : "",
                  cell?.wrong ? "wrong" : "",
                  cell?.ok ? "ok" : "",
                  cell?.rev ? "rev" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div
                    key={key}
                    className={cls}
                    role={white ? "gridcell" : undefined}
                    onMouseDown={(e) => {
                      if (!white) return;
                      e.preventDefault();
                    }}
                    onClick={() => {
                      if (!white) return;
                      selectCell(r, c, true);
                    }}
                  >
                    {white && num ? <span className="num">{num}</span> : null}
                    {white ? <span className="ltr">{cell?.v ?? ""}</span> : null}
                  </div>
                );
              })
            )}
          </div>

          <MobileCrosswordInput
            ref={mobileInputRef}
            onLetter={typeLetter}
            onBackspace={handleBackspace}
            onArrow={handleArrow}
            onFlipDir={() => selectCell(sel.r, sel.c)}
            onNextClue={stepClue}
            onEscape={() => setOpenMenu(null)}
          />
        </section>

        <section className="lists">
          <div
            ref={finishRef}
            className={`finish${isComplete && !savedState ? " ready" : ""}${savedState ? " saved" : ""}`}
            aria-live="polite"
          >
            <h2>
              {savedState
                ? "Feedback submitted! Thank you for playtesting."
                : isComplete
                ? FIN_READY
                : FIN_TITLE}
            </h2>
            <div className="finish-controls">
              <input
                type="text"
                placeholder="Your name"
                autoComplete="off"
                value={testerName}
                onChange={(e) => {
                  setTesterName(e.target.value);
                  setSavedState(false);
                }}
              />
              <input
                type="text"
                className="overall-input"
                placeholder="Overall thoughts on theme, difficulty, etc. (optional)"
                value={overallNotes}
                onChange={(e) => {
                  setOverallNotes(e.target.value);
                  setSavedState(false);
                }}
              />
              <button
                className="btn primary"
                type="button"
                disabled={submitting}
                onClick={handleSubmitOnline}
              >
                <Send size={15} aria-hidden="true" />
                {submitting ? "Submitting..." : "Submit feedback"}
              </button>
              <button className="btn" type="button" onClick={handleDownloadTxt}>
                <Download size={15} aria-hidden="true" />
                Download .txt
              </button>
            </div>
            {submitMessage ? (
              <span className={`stat ${submitMessage.type}`}>{submitMessage.text}</span>
            ) : (
              <span className="stat">
                {commentedCount} clue comment{commentedCount === 1 ? "" : "s"} drafted. Progress & comments stay saved locally in this browser until you submit.
              </span>
            )}
          </div>

          {[
            { title: "Across", items: acrossEntries },
            { title: "Down", items: downEntries },
          ].map(({ title, items }) => (
            <div className="list-wrap" key={title}>
              <div className="lh">
                <h2>{title}</h2>
                <span className="ch">Comments (optional, but pls be brutally honest)</span>
              </div>
              <ul className="list">
                {items.map(({ e, i }) => {
                  const key = `${e.num}${e.dir}`;
                  const isActive = activeInfo?.idx === i;
                  const isCross = crossIdx === i;
                  const isEntryDone = e.cells.every(([r, c]) => Boolean(grid[r]?.[c]?.v));
                  const cls = [
                    isActive ? "active" : "",
                    isCross ? "cross" : "",
                    isEntryDone ? "done" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <li
                      key={key}
                      ref={(el) => {
                        liRefs.current[i] = el;
                      }}
                      className={cls}
                      onClick={(ev) => {
                        if ((ev.target as HTMLElement).tagName !== "TEXTAREA") {
                          gotoEntry(i, true);
                        }
                      }}
                    >
                      <div className="clue">
                        <span className="n">{e.num}</span>
                        <span className="t">{getClueText(puzzle, e.dir, e.num)}</span>
                      </div>
                      <textarea
                        rows={1}
                        placeholder="too easy, too hard, makes no sense, etc..."
                        aria-label={`Comment on ${key}`}
                        value={comments[key] ?? ""}
                        onFocus={() => {
                          if (activeInfo?.idx !== i) gotoEntry(i);
                        }}
                        onChange={(ev) => {
                          const val = ev.target.value;
                          setComments((prev) => ({ ...prev, [key]: val }));
                          setSavedState(false);
                        }}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      </main>
    </>
  );
};
