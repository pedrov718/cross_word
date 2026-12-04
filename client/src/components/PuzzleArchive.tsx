import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Grid, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";

interface PublicPuzzleItem {
  slug: string;
  title: string;
  size: number;
  clueCount: number;
  createdAt: string;
}

function getLocalSolveStatus(slug: string): { status: "new" | "started"; elapsed?: number } {
  try {
    const raw = localStorage.getItem(`crossword-app-progress:${slug}`);
    if (!raw) return { status: "new" };
    const parsed = JSON.parse(raw) as { v?: string; elapsedSeconds?: number };
    const hasLetters = typeof parsed.v === "string" && /[A-Z]/i.test(parsed.v);
    if (!hasLetters && !parsed.elapsedSeconds) return { status: "new" };
    return { status: "started", elapsed: parsed.elapsedSeconds };
  } catch {
    return { status: "new" };
  }
}

export const PuzzleArchive: React.FC = () => {
  const [puzzles, setPuzzles] = useState<PublicPuzzleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Crossword Archive";
    api
      .listPublicPuzzles()
      .then((res) => setPuzzles([...res.puzzles].reverse()))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load archive."))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="portal-wrap">
      <div className="portal-header">
        <div>
          <h1>Crossword Archive</h1>
          <p className="portal-subtitle">
            Browse all published crosswords. Unlisted playtests remain hidden here unless made public by an owner.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="btn" to="/">
            <ArrowLeft size={15} /> Latest Puzzle
          </Link>
          <Link className="btn" to="/owner">
            <ShieldCheck size={15} /> Owner Portal
          </Link>
        </div>
      </div>

      {loading && <p>Loading crossword archive...</p>}
      {error && <p className="msg-err">{error}</p>}

      {!loading && !error && puzzles.length === 0 && (
        <div className="card">
          <p style={{ margin: 0, color: "var(--muted)" }}>
            No public crosswords are listed yet.
          </p>
        </div>
      )}

      <div className="submission-list">
        {puzzles.map((p) => {
          const local = getLocalSolveStatus(p.slug);
          const to = p.slug === "default" ? "/" : `/p/${p.slug}`;
          return (
            <div className="sub-card" key={p.slug}>
              <div className="sub-head" style={{ marginBottom: 0, alignItems: "center" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: "1.08rem" }}>
                      {p.title}
                    </strong>
                    <span className="badge">
                      <Grid size={12} /> {p.size}&times;{p.size}
                    </span>
                    <span className="badge">{p.clueCount} clues</span>
                    {local.status === "started" && (
                      <span className="badge ok">
                        <CheckCircle2 size={12} /> In progress
                        {local.elapsed ? ` (${Math.floor(local.elapsed / 60)}m)` : ""}
                      </span>
                    )}
                  </div>
                  <div className="portal-subtitle">
                    Published {new Date(p.createdAt).toLocaleDateString()} &middot; <code>{to}</code>
                  </div>
                </div>

                <Link className="btn primary" to={to}>
                  Play Crossword
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
