import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  LogOut,
  Mail,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
} from "lucide-react";
import { api } from "../lib/api";
import { CrosswordBuilder } from "./CrosswordBuilder";
import type {
  AuthConfig,
  AuthUser,
  FeedbackSubmissionRecord,
  OwnerRecord,
  PuzzleData,
  PuzzleRecord,
  PuzzleSummary,
} from "../../../shared/types";

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

type Tab = "feedback" | "puzzles" | "owners";
type FeedbackViewMode = "submissions" | "by-clue";

export const OwnerPortal: React.FC = () => {
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);

  // Login state
  const [loginEmail, setLoginEmail] = useState("pedrov718@gmail.com");
  const [loginCode, setLoginCode] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  // Portal data state
  const [tab, setTab] = useState<Tab>("feedback");
  const [submissions, setSubmissions] = useState<FeedbackSubmissionRecord[]>([]);
  const [puzzles, setPuzzles] = useState<PuzzleSummary[]>([]);
  const [owners, setOwners] = useState<OwnerRecord[]>([]);
  const [portalError, setPortalError] = useState<string | null>(null);
  const [portalInfo, setPortalInfo] = useState<string | null>(null);

  // Feedback filters
  const [puzzleFilter, setPuzzleFilter] = useState("all");
  const [reviewedFilter, setReviewedFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<FeedbackViewMode>("submissions");
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  // Add / edit puzzle form
  const [builderTarget, setBuilderTarget] = useState<"closed" | "create" | PuzzleRecord>("closed");
  const [showAddPuzzle, setShowAddPuzzle] = useState(false);
  const [newPuzzleSlug, setNewPuzzleSlug] = useState("");
  const [newPuzzleJson, setNewPuzzleJson] = useState("");
  const [newPuzzlePublic, setNewPuzzlePublic] = useState(true);
  const [newPuzzleUnlisted, setNewPuzzleUnlisted] = useState(true);
  const [newPuzzleRandomLink, setNewPuzzleRandomLink] = useState(true);

  // Add owner form
  const [newOwnerEmail, setNewOwnerEmail] = useState("");
  const [newOwnerName, setNewOwnerName] = useState("");

  useEffect(() => {
    document.title = "Owner Feedback Portal — Crossword";
    Promise.all([api.getAuthConfig(), api.getMe()])
      .then(([cfg, me]) => {
        setAuthConfig(cfg);
        setUser(me.user);
      })
      .catch((err) => {
        setAuthError(err instanceof Error ? err.message : "Failed to initialize auth.");
      })
      .finally(() => setLoadingAuth(false));
  }, []);

  const loadPortalData = useCallback(async () => {
    setPortalError(null);
    try {
      const [fbRes, puzRes, ownRes] = await Promise.all([
        api.listOwnerFeedback(),
        api.listOwnerPuzzles(),
        api.listOwners(),
      ]);
      setSubmissions(fbRes.submissions);
      setPuzzles(puzRes.puzzles);
      setOwners(ownRes.owners);
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to load portal data.");
    }
  }, []);

  useEffect(() => {
    if (user) {
      loadPortalData();
    }
  }, [user, loadPortalData]);

  // Render Google Identity button when client ID is present
  useEffect(() => {
    if (user || !authConfig?.googleClientId || !googleBtnRef.current) return;
    const gsi = window.google?.accounts?.id;
    if (!gsi) return;

    gsi.initialize({
      client_id: authConfig.googleClientId,
      callback: async (resp) => {
        if (!resp.credential) return;
        setAuthError(null);
        try {
          const res = await api.loginWithGoogle(resp.credential);
          setUser(res.user);
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : "Google Sign-In failed.");
        }
      },
    });

    googleBtnRef.current.innerHTML = "";
    gsi.renderButton(googleBtnRef.current, {
      theme: "outline",
      size: "large",
      text: "signin_with",
      width: 320,
    });
  }, [user, authConfig]);

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);
    try {
      const res = await api.requestLoginCode(loginEmail);
      setCodeRequested(true);
      setAuthInfo(res.message);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Could not request code.");
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.verifyLoginCode(loginEmail, loginCode);
      setUser(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Invalid code.");
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setCodeRequested(false);
    setLoginCode("");
  };

  const filteredSubmissions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return submissions.filter((s) => {
      if (puzzleFilter !== "all" && s.puzzleSlug !== puzzleFilter) return false;
      if (reviewedFilter === "reviewed" && !s.reviewed) return false;
      if (reviewedFilter === "unreviewed" && s.reviewed) return false;
      if (!q) return true;
      if (s.testerName.toLowerCase().includes(q) || s.overallNotes.toLowerCase().includes(q)) return true;
      return s.comments.some(
        (c) =>
          c.clueKey.toLowerCase().includes(q) ||
          c.answer.toLowerCase().includes(q) ||
          c.clueText.toLowerCase().includes(q) ||
          c.comment.toLowerCase().includes(q)
      );
    });
  }, [submissions, puzzleFilter, reviewedFilter, searchQuery]);

  const groupedByClue = useMemo(() => {
    const map = new Map<
      string,
      {
        clueKey: string;
        puzzleTitle: string;
        answer: string;
        clueText: string;
        items: Array<{ testerName: string; comment: string; createdAt: string; submissionId: number }>;
      }
    >();
    for (const s of filteredSubmissions) {
      for (const c of s.comments) {
        const mapKey = `${s.puzzleSlug}:${c.clueKey}`;
        const existing = map.get(mapKey);
        const item = {
          testerName: s.testerName,
          comment: c.comment,
          createdAt: s.createdAt,
          submissionId: s.id,
        };
        if (existing) existing.items.push(item);
        else {
          map.set(mapKey, {
            clueKey: c.clueKey,
            puzzleTitle: s.puzzleTitle,
            answer: c.answer,
            clueText: c.clueText,
            items: [item],
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.items.length - a.items.length);
  }, [filteredSubmissions]);

  const stats = useMemo(() => {
    const totalSubs = submissions.length;
    const unreviewed = submissions.filter((s) => !s.reviewed).length;
    const totalComments = submissions.reduce((acc, s) => acc + s.comments.length, 0);
    return { totalSubs, unreviewed, totalComments, puzzleCount: puzzles.length };
  }, [submissions, puzzles]);

  const toggleReviewed = async (sub: FeedbackSubmissionRecord) => {
    try {
      const res = await api.updateFeedback(sub.id, { reviewed: !sub.reviewed });
      setSubmissions((prev) => prev.map((x) => (x.id === sub.id ? { ...x, reviewed: res.reviewed } : x)));
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to update submission.");
    }
  };

  const saveOwnerNotes = async (subId: number, ownerNotes: string) => {
    try {
      await api.updateFeedback(subId, { ownerNotes });
      setSubmissions((prev) => prev.map((x) => (x.id === subId ? { ...x, ownerNotes } : x)));
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to save owner notes.");
    }
  };

  const deleteSub = async (subId: number) => {
    if (!window.confirm("Delete this feedback submission permanently?")) return;
    try {
      await api.deleteFeedback(subId);
      setSubmissions((prev) => prev.filter((x) => x.id !== subId));
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to delete submission.");
    }
  };

  const exportSubmissionTxt = (s: FeedbackSubmissionRecord) => {
    const lines: string[] = [
      "CROSSWORD FEEDBACK",
      `Puzzle: ${s.puzzleTitle} (${s.puzzleSlug})`,
      `Tester: ${s.testerName}`,
      `Date: ${new Date(s.createdAt).toLocaleString()}`,
      `Completed: ${s.completed ? "Yes" : "No"} | Time: ${formatDuration(s.elapsedSeconds)} | Checks: ${s.checksUsed} | Reveals: ${s.revealsUsed}`,
    ];
    if (s.overallNotes) {
      lines.push("", "OVERALL NOTES", s.overallNotes);
    }
    lines.push("", "CLUE COMMENTS");
    if (s.comments.length === 0) {
      lines.push("", "(none)");
    } else {
      for (const c of s.comments) {
        lines.push("", `${c.clueKey}  ${c.answer}`, `Clue: ${c.clueText}`, `Comment: ${c.comment}`);
      }
    }
    const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `feedback-${s.puzzleSlug}-${s.id}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportAllJson = () => {
    const blob = new Blob([JSON.stringify(filteredSubmissions, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "crossword-feedback-export.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCreatePuzzle = async (e: React.FormEvent) => {
    e.preventDefault();
    setPortalError(null);
    setPortalInfo(null);
    try {
      const parsed = JSON.parse(newPuzzleJson) as PuzzleData;
      const res = await api.createPuzzle({
        puzzle: parsed,
        slug: newPuzzleRandomLink ? undefined : newPuzzleSlug.trim() || undefined,
        isPublic: newPuzzlePublic,
        listed: !newPuzzleUnlisted,
        unguessableLink: newPuzzleRandomLink,
      });
      setNewPuzzleJson("");
      setNewPuzzleSlug("");
      setShowAddPuzzle(false);
      setPortalInfo(`Published "${res.puzzle.title}" at /p/${res.puzzle.slug}`);
      await loadPortalData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Invalid puzzle JSON.");
    }
  };

  const handleTogglePuzzlePublic = async (p: PuzzleSummary) => {
    try {
      await api.updatePuzzle(p.slug, { isPublic: !p.isPublic });
      await loadPortalData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to update puzzle.");
    }
  };

  const handleTogglePuzzleListed = async (p: PuzzleSummary) => {
    try {
      await api.updatePuzzle(p.slug, { listed: !p.listed });
      await loadPortalData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to update puzzle listing.");
    }
  };

  const handleRotatePuzzleLink = async (p: PuzzleSummary) => {
    if (!window.confirm(`Generate a new secret link for "${p.title}"? The previous link will stop working.`)) {
      return;
    }
    try {
      const res = await api.rotatePuzzleLink(p.slug);
      setPortalInfo(`Rotated share link for "${p.title}" to /p/${res.puzzle.slug}`);
      await loadPortalData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to rotate link.");
    }
  };

  const handleDeletePuzzle = async (p: PuzzleSummary) => {
    if (!window.confirm(`Delete "${p.title}" and all of its feedback?`)) return;
    try {
      await api.deletePuzzle(p.slug);
      await loadPortalData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to delete puzzle.");
    }
  };

  const handleOpenEditPuzzle = async (slug: string) => {
    setPortalError(null);
    try {
      const res = await api.getPuzzle(slug);
      setShowAddPuzzle(false);
      setBuilderTarget(res.puzzle);
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to load puzzle for editing.");
    }
  };

  const handleAddOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setPortalError(null);
    setPortalInfo(null);
    try {
      const res = await api.addOwner(newOwnerEmail, newOwnerName);
      setNewOwnerEmail("");
      setNewOwnerName("");
      setPortalInfo(`Added ${res.owner.email} as a co-owner.`);
      await loadPortalData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to add owner.");
    }
  };

  const handleRemoveOwner = async (email: string) => {
    if (!window.confirm(`Revoke owner access for ${email}?`)) return;
    setPortalError(null);
    try {
      await api.removeOwner(email);
      await loadPortalData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : "Failed to remove owner.");
    }
  };

  const copyShareUrl = async (slug: string) => {
    const url = `${window.location.origin}/p/${encodeURIComponent(slug)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSlug(slug);
      window.setTimeout(() => setCopiedSlug(null), 2000);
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
      <div className="portal-wrap">
        <div style={{ marginBottom: 12 }}>
          <Link className="btn" to="/">
            <ArrowLeft size={15} /> Back to Crossword
          </Link>
        </div>

        <div className="card auth-card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <ShieldCheck size={20} />
            <h2 style={{ margin: 0 }}>Owner Feedback Portal</h2>
          </div>
          <p className="portal-subtitle" style={{ marginBottom: 16 }}>
            Sign in with an allowlisted owner Gmail account to review playtester feedback, share puzzle links, and manage co-owners.
          </p>

          {authConfig?.googleClientId && (
            <>
              <div ref={googleBtnRef} style={{ display: "flex", justifyContent: "center", marginBottom: 10 }} />
              {authConfig.allowDevCodeLogin && <div className="divider">or local verification code</div>}
            </>
          )}

          {authConfig?.allowDevCodeLogin && (
            <form onSubmit={codeRequested ? handleVerifyCode : handleRequestCode}>
              <div className="field">
                <label htmlFor="ownerEmail">Owner Gmail address</label>
                <input
                  id="ownerEmail"
                  type="email"
                  className="input"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="pedrov718@gmail.com"
                />
              </div>

              {codeRequested && (
                <div className="field">
                  <label htmlFor="ownerCode">6-digit verification code (from server terminal)</label>
                  <input
                    id="ownerCode"
                    type="text"
                    className="input"
                    required
                    inputMode="numeric"
                    value={loginCode}
                    onChange={(e) => setLoginCode(e.target.value)}
                    placeholder="123456"
                  />
                </div>
              )}

              {authError && <p className="msg-err">{authError}</p>}
              {authInfo && <p className="msg-ok">{authInfo}</p>}

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                <button className="btn primary" type="submit">
                  <Mail size={15} />
                  {codeRequested ? "Verify & Sign in" : "Send Verification Code"}
                </button>
                {codeRequested && (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      setCodeRequested(false);
                      setLoginCode("");
                    }}
                  >
                    Change email
                  </button>
                )}
              </div>
            </form>
          )}

          {!authConfig?.googleClientId && !authConfig?.allowDevCodeLogin && (
            <p className="msg-err">
              Neither GOOGLE_CLIENT_ID nor dev code login is enabled on the server.
            </p>
          )}
          {!authConfig?.allowDevCodeLogin && authError && <p className="msg-err">{authError}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="portal-wrap">
      <div className="portal-header">
        <div>
          <h1>Owner Feedback Portal</h1>
          <p className="portal-subtitle">
            Signed in as <strong>{user.email}</strong> ({user.role})
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="btn" to="/">
            <ArrowLeft size={15} /> Play Crossword
          </Link>
          <button className="btn" type="button" onClick={handleLogout}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </div>

      {portalError && <p className="msg-err">{portalError}</p>}
      {portalInfo && <p className="msg-ok">{portalInfo}</p>}

      {authConfig && (!authConfig.googleClientId || authConfig.allowDevCodeLogin) && (
        <div className="card" style={{ marginBottom: 14, borderColor: "var(--sel)" }}>
          <strong>Security checklist before sharing publicly:</strong>{" "}
          <span className="portal-subtitle">
            {!authConfig.googleClientId && "Set GOOGLE_CLIENT_ID to enable real Google Sign-In. "}
            {authConfig.allowDevCodeLogin && "Set ALLOW_DEV_CODE_LOGIN=false in production. "}
            Use an unlisted unguessable link under Puzzles &amp; Share Links for invite-only email sharing.
          </span>
        </div>
      )}

      <div className="stats-grid">
        <div className="stat-card">
          <div className="k">Submissions</div>
          <div className="v">{stats.totalSubs}</div>
        </div>
        <div className="stat-card">
          <div className="k">Needs Review</div>
          <div className="v">{stats.unreviewed}</div>
        </div>
        <div className="stat-card">
          <div className="k">Clue Comments</div>
          <div className="v">{stats.totalComments}</div>
        </div>
        <div className="stat-card">
          <div className="k">Puzzles</div>
          <div className="v">{stats.puzzleCount}</div>
        </div>
      </div>

      <div className="tabs">
        <button
          type="button"
          className={`tab-btn${tab === "feedback" ? " active" : ""}`}
          onClick={() => setTab("feedback")}
        >
          Feedback ({submissions.length})
        </button>
        <button
          type="button"
          className={`tab-btn${tab === "puzzles" ? " active" : ""}`}
          onClick={() => setTab("puzzles")}
        >
          Puzzles & Share Links ({puzzles.length})
        </button>
        <button
          type="button"
          className={`tab-btn${tab === "owners" ? " active" : ""}`}
          onClick={() => setTab("owners")}
        >
          Owners ({owners.length})
        </button>
      </div>

      {tab === "feedback" && (
        <>
          <div className="filter-bar">
            <select
              className="puzzle-select"
              value={puzzleFilter}
              onChange={(e) => setPuzzleFilter(e.target.value)}
            >
              <option value="all">All puzzles</option>
              {puzzles.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.title} ({p.slug})
                </option>
              ))}
            </select>

            <select
              className="puzzle-select"
              value={reviewedFilter}
              onChange={(e) => setReviewedFilter(e.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="unreviewed">Unreviewed only</option>
              <option value="reviewed">Reviewed only</option>
            </select>

            <input
              type="text"
              className="input"
              style={{ maxWidth: 260 }}
              placeholder="Search tester, clue, answer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

            <select
              className="puzzle-select"
              value={viewMode}
              onChange={(e) => setViewMode(e.target.value as FeedbackViewMode)}
            >
              <option value="submissions">Group by submission</option>
              <option value="by-clue">Group by clue</option>
            </select>

            <button className="btn" type="button" onClick={exportAllJson}>
              <Download size={15} /> Export JSON
            </button>
          </div>

          {filteredSubmissions.length === 0 ? (
            <div className="card">
              <p style={{ margin: 0, color: "var(--muted)" }}>
                No feedback submissions match the current filters yet. Share your crossword link with testers!
              </p>
            </div>
          ) : viewMode === "submissions" ? (
            <div className="submission-list">
              {filteredSubmissions.map((s) => (
                <article key={s.id} className={`sub-card${s.reviewed ? " reviewed" : ""}`}>
                  <div className="sub-head">
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <strong>{s.testerName}</strong>
                        <span className="badge">{s.puzzleTitle}</span>
                        {s.completed ? <span className="badge ok">Completed</span> : <span className="badge">In progress</span>}
                        {s.reviewed && <span className="badge ok">Reviewed</span>}
                      </div>
                      <div className="portal-subtitle">
                        {new Date(s.createdAt).toLocaleString()} &middot; Time: {formatDuration(s.elapsedSeconds)} &middot;
                        Checks: {s.checksUsed} &middot; Reveals: {s.revealsUsed} &middot; {s.comments.length} clue comment(s)
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button className="btn" type="button" onClick={() => toggleReviewed(s)}>
                        <CheckCircle2 size={15} />
                        {s.reviewed ? "Unmark reviewed" : "Mark reviewed"}
                      </button>
                      <button className="btn" type="button" onClick={() => exportSubmissionTxt(s)}>
                        <Download size={15} /> .txt
                      </button>
                      <button className="btn danger" type="button" onClick={() => deleteSub(s.id)}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {s.overallNotes && (
                    <div className="comment-item" style={{ marginBottom: 8 }}>
                      <div className="comment-item-head">
                        <span className="comment-key">Overall Notes</span>
                      </div>
                      <div className="comment-body">{s.overallNotes}</div>
                    </div>
                  )}

                  {s.comments.length > 0 && (
                    <div className="comment-grid">
                      {s.comments.map((c) => (
                        <div className="comment-item" key={c.id}>
                          <div className="comment-item-head">
                            <span className="comment-key">{c.clueKey}</span>
                            <span className="comment-answer">{c.answer}</span>
                            <span className="comment-clue">{c.clueText}</span>
                          </div>
                          <div className="comment-body">{c.comment}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ marginTop: 10 }}>
                    <input
                      type="text"
                      className="input"
                      placeholder="Private owner notes (auto-saves on blur)..."
                      defaultValue={s.ownerNotes}
                      onBlur={(e) => {
                        if (e.target.value !== s.ownerNotes) {
                          saveOwnerNotes(s.id, e.target.value);
                        }
                      }}
                    />
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="submission-list">
              {groupedByClue.map((g) => (
                <div className="sub-card" key={`${g.puzzleTitle}-${g.clueKey}`}>
                  <div className="comment-item-head" style={{ marginBottom: 8 }}>
                    <span className="comment-key">{g.clueKey}</span>
                    <span className="comment-answer">{g.answer}</span>
                    <span className="badge">{g.puzzleTitle}</span>
                    <span className="comment-clue">{g.clueText}</span>
                  </div>
                  <div className="comment-grid">
                    {g.items.map((item, idx) => (
                      <div className="comment-item" key={`${item.submissionId}-${idx}`}>
                        <div style={{ fontSize: "0.78rem", color: "var(--muted)", marginBottom: 2 }}>
                          <strong>{item.testerName}</strong> &middot; {new Date(item.createdAt).toLocaleDateString()}
                        </div>
                        <div className="comment-body">{item.comment}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "puzzles" && (
        builderTarget !== "closed" ? (
          <CrosswordBuilder
            initialPuzzle={builderTarget === "create" ? null : builderTarget}
            onCancel={() => setBuilderTarget("closed")}
            onSaved={async (saved) => {
              setBuilderTarget("closed");
              setPortalInfo(
                saved.isPublic
                  ? `Saved "${saved.title}"! Share link: ${window.location.origin}/p/${saved.slug}`
                  : `Saved private draft "${saved.title}".`
              );
              await loadPortalData();
            }}
          />
        ) : (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Shareable Puzzles</h2>
              <p className="portal-subtitle">Create new crosswords visually, edit existing ones, or copy share links for playtesters.</p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                className="btn primary"
                type="button"
                onClick={() => {
                  setShowAddPuzzle(false);
                  setBuilderTarget("create");
                }}
              >
                <Plus size={15} /> Create Crossword
              </button>
              <button className="btn" type="button" onClick={() => setShowAddPuzzle((v) => !v)}>
                {showAddPuzzle ? "Cancel JSON" : "Paste JSON"}
              </button>
            </div>
          </div>

          {showAddPuzzle && (
            <form onSubmit={handleCreatePuzzle} className="comment-item" style={{ marginBottom: 16 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.88rem", marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={newPuzzleRandomLink}
                  onChange={(e) => setNewPuzzleRandomLink(e.target.checked)}
                />
                Generate unguessable share link (recommended for email sharing)
              </label>
              {!newPuzzleRandomLink && (
                <div className="field">
                  <label htmlFor="pSlug">Custom URL slug (optional)</label>
                  <input
                    id="pSlug"
                    type="text"
                    className="input"
                    placeholder="sunday-theme-v2"
                    value={newPuzzleSlug}
                    onChange={(e) => setNewPuzzleSlug(e.target.value)}
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="pJson">Puzzle JSON (title, rows, clues, circles)</label>
                <textarea
                  id="pJson"
                  className="textarea-full"
                  required
                  placeholder='{"title":"My Puzzle","rows":["..."],"clues":{"A":{"1":"..."},"D":{"1":"..."}},"circles":[]}'
                  value={newPuzzleJson}
                  onChange={(e) => setNewPuzzleJson(e.target.value)}
                />
              </div>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 10 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.88rem" }}>
                  <input
                    type="checkbox"
                    checked={newPuzzlePublic}
                    onChange={(e) => setNewPuzzlePublic(e.target.checked)}
                  />
                  Accessible via share link
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.88rem" }}>
                  <input
                    type="checkbox"
                    checked={newPuzzleUnlisted}
                    onChange={(e) => setNewPuzzleUnlisted(e.target.checked)}
                  />
                  Unlisted (hidden from public dropdown; link-only)
                </label>
              </div>
              <button className="btn primary" type="submit">
                Publish Puzzle
              </button>
            </form>
          )}

          {puzzles.map((p) => (
            <div className="puzzle-row" key={p.slug}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <strong>{p.title}</strong>
                  <span className="badge">/p/{p.slug}</span>
                  <span className={`badge${p.isPublic ? " ok" : ""}`}>
                    {!p.isPublic ? "Private" : p.listed ? "Public & Listed" : "Unlisted (link-only)"}
                  </span>
                </div>
                <div className="portal-subtitle">
                  {p.size}&times;{p.size} grid &middot; {p.clueCount} clues &middot; {p.submissionCount} submission(s) &middot;{" "}
                  {p.commentCount} comment(s)
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn" type="button" onClick={() => handleOpenEditPuzzle(p.slug)}>
                  <Pencil size={14} /> Edit
                </button>
                <button className="btn" type="button" onClick={() => copyShareUrl(p.slug)}>
                  <Copy size={14} /> {copiedSlug === p.slug ? "Copied!" : "Copy link"}
                </button>
                <Link className="btn" to={p.slug === "default" ? "/" : `/p/${p.slug}`}>
                  <ExternalLink size={14} /> Open
                </Link>
                <button className="btn" type="button" onClick={() => handleTogglePuzzlePublic(p)}>
                  {p.isPublic ? "Make Private" : "Enable Link"}
                </button>
                {p.isPublic && (
                  <button className="btn" type="button" onClick={() => handleTogglePuzzleListed(p)}>
                    {p.listed ? "Make Unlisted" : "List Publicly"}
                  </button>
                )}
                {p.slug !== "default" && (
                  <button className="btn" type="button" onClick={() => handleRotatePuzzleLink(p)}>
                    Rotate Link
                  </button>
                )}
                {puzzles.length > 1 && (
                  <button className="btn danger" type="button" onClick={() => handleDeletePuzzle(p)}>
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        )
      )}

      {tab === "owners" && (
        <div className="card">
          <h2 style={{ margin: "0 0 6px", fontSize: "1.1rem" }}>Owner Gmail Accounts</h2>
          <p className="portal-subtitle" style={{ marginBottom: 14 }}>
            Only Gmail accounts on this list can sign in to the Owner Feedback Portal, import puzzles, or manage feedback.
          </p>

          <form
            onSubmit={handleAddOwner}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}
          >
            <input
              type="email"
              className="input"
              style={{ flex: "1 1 240px" }}
              required
              placeholder="co-owner@gmail.com"
              value={newOwnerEmail}
              onChange={(e) => setNewOwnerEmail(e.target.value)}
            />
            <input
              type="text"
              className="input"
              style={{ flex: "1 1 160px" }}
              placeholder="Name (optional)"
              value={newOwnerName}
              onChange={(e) => setNewOwnerName(e.target.value)}
            />
            <button className="btn primary" type="submit">
              <UserPlus size={15} /> Add Owner
            </button>
          </form>

          {owners.map((o) => (
            <div className="owner-row" key={o.email}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <strong>{o.email}</strong>
                  {o.name && <span>({o.name})</span>}
                  <span className={`badge${o.role === "primary" ? " ok" : ""}`}>{o.role}</span>
                </div>
                <div className="portal-subtitle">
                  Added {new Date(o.createdAt).toLocaleDateString()}
                  {o.addedBy ? ` by ${o.addedBy}` : ""}
                </div>
              </div>
              {o.role !== "primary" && o.email !== user.email && (
                <button className="btn danger" type="button" onClick={() => handleRemoveOwner(o.email)}>
                  <Trash2 size={14} /> Remove
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
