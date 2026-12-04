import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Copy, ExternalLink, LogOut, Plus, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { CrosswordBuilder } from "./CrosswordBuilder";
import { OwnerSignInCard, useOwnerAuth } from "./OwnerAuthGate";
import type { PuzzleRecord } from "../../../shared/types";

export const CrosswordBuilderPage: React.FC = () => {
  const { slug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = (location.state as { from?: string } | null)?.from || (slug ? "/owner" : "/");

  const { authConfig, user, setUser, loadingAuth, initError, logout } = useOwnerAuth();

  const [loadedPuzzle, setLoadedPuzzle] = useState<PuzzleRecord | null>(null);
  const [loadingPuzzle, setLoadingPuzzle] = useState(Boolean(slug));
  const [loadError, setLoadError] = useState<string | null>(null);

  const [savedPuzzle, setSavedPuzzle] = useState<PuzzleRecord | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [builderResetKey, setBuilderResetKey] = useState(0);

  const isEditRoute = Boolean(slug);

  useEffect(() => {
    document.title = isEditRoute ? "Edit Crossword" : "Create New Crossword";
  }, [isEditRoute]);

  useEffect(() => {
    if (!slug) {
      setLoadedPuzzle(null);
      setLoadingPuzzle(false);
      setLoadError(null);
      return;
    }
    if (!user) return;

    let cancelled = false;
    setLoadingPuzzle(true);
    setLoadError(null);
    api
      .getPuzzle(slug)
      .then((res) => {
        if (!cancelled) {
          setLoadedPuzzle(res.puzzle);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load puzzle for editing.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPuzzle(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, user]);

  const handleCopyShareUrl = async (targetSlug: string) => {
    const url = `${window.location.origin}${targetSlug === "default" ? "/" : `/p/${encodeURIComponent(targetSlug)}`}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      window.prompt("Copy shareable puzzle URL:", url);
    }
  };

  if (loadingAuth) {
    return (
      <div className="portal-wrap">
        <p>Checking owner session...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <OwnerSignInCard
        authConfig={authConfig}
        initialError={initError}
        title={isEditRoute ? "Edit Crossword" : "Create New Crossword"}
        subtitle="Sign in with an allowlisted owner Gmail account to create or edit crosswords."
        backTo={returnTo}
        backLabel={returnTo === "/owner" ? "Back to Owner Portal" : "Back to Crossword"}
        onAuthenticated={setUser}
      />
    );
  }

  const activePuzzle = savedPuzzle ?? loadedPuzzle;
  const playUrl = savedPuzzle
    ? savedPuzzle.slug === "default"
      ? "/"
      : `/p/${savedPuzzle.slug}`
    : null;

  return (
    <div className="portal-wrap">
      <div className="portal-header">
        <div>
          <h1>{isEditRoute ? "Edit Crossword" : "Create New Crossword"}</h1>
          <p className="portal-subtitle">
            Signed in as <strong>{user.email}</strong> ({user.role})
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="btn" to="/">
            <ArrowLeft size={15} /> Play Crossword
          </Link>
          <Link className="btn" to="/owner">
            <ShieldCheck size={15} /> Owner Portal
          </Link>
          <button className="btn" type="button" onClick={logout}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </div>

      {savedPuzzle && playUrl && (
        <div className="card" style={{ marginBottom: 14, borderColor: "var(--accent)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div>
              <p className="msg-ok" style={{ margin: 0, fontWeight: 600 }}>
                {savedPuzzle.isPublic
                  ? `Saved "${savedPuzzle.title}"! Share link: ${window.location.origin}${playUrl}`
                  : `Saved private draft "${savedPuzzle.title}".`}
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link className="btn primary" to={playUrl}>
                <ExternalLink size={15} /> Open Crossword
              </Link>
              {savedPuzzle.isPublic && (
                <button
                  className="btn"
                  type="button"
                  onClick={() => handleCopyShareUrl(savedPuzzle.slug)}
                >
                  <Copy size={15} /> {copiedLink ? "Copied!" : "Copy Share Link"}
                </button>
              )}
              {!isEditRoute && (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setSavedPuzzle(null);
                    setLoadedPuzzle(null);
                    setCopiedLink(false);
                    setBuilderResetKey((k) => k + 1);
                  }}
                >
                  <Plus size={15} /> New Puzzle
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {loadingPuzzle ? (
        <div className="card">
          <p style={{ margin: 0 }}>Loading crossword for editing...</p>
        </div>
      ) : loadError ? (
        <div className="card">
          <p className="msg-err">{loadError}</p>
          <Link className="btn" to="/owner">
            <ArrowLeft size={15} /> Back to Owner Portal
          </Link>
        </div>
      ) : (
        <CrosswordBuilder
          key={`${slug ?? "new"}-${builderResetKey}`}
          initialPuzzle={activePuzzle}
          onCancel={() => navigate(returnTo)}
          onSaved={(saved) => {
            setSavedPuzzle(saved);
            setLoadedPuzzle(saved);
            setCopiedLink(false);
          }}
        />
      )}
    </div>
  );
};
