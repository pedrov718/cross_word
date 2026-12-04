import type {
  AuthConfig,
  AuthUser,
  FeedbackSubmissionInput,
  FeedbackSubmissionRecord,
  OwnerRecord,
  PuzzleData,
  PuzzleRecord,
  PuzzleSummary,
} from "../../../shared/types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  // Public puzzle endpoints
  listPublicPuzzles: () =>
    request<{ puzzles: Array<{ slug: string; title: string; size: number; clueCount: number; createdAt: string }> }>(
      "/api/puzzles/public"
    ),

  getPuzzle: (slug: string) => request<{ puzzle: PuzzleRecord }>(`/api/puzzles/${encodeURIComponent(slug)}`),

  submitFeedback: (slug: string, payload: FeedbackSubmissionInput) =>
    request<{ ok: boolean; submissionId: number; commentCount: number; createdAt: string }>(
      `/api/puzzles/${encodeURIComponent(slug)}/feedback`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  // Auth endpoints
  getAuthConfig: () => request<AuthConfig>("/api/auth/config"),
  getMe: () => request<{ user: AuthUser | null }>("/api/auth/me"),
  loginWithGoogle: (credential: string) =>
    request<{ user: AuthUser }>("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential }),
    }),
  requestLoginCode: (email: string) =>
    request<{ ok: boolean; message: string }>("/api/auth/request-code", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  verifyLoginCode: (email: string, code: string) =>
    request<{ user: AuthUser }>("/api/auth/verify-code", {
      method: "POST",
      body: JSON.stringify({ email, code }),
    }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  // Owner portal endpoints
  listOwnerFeedback: (filters?: { puzzleSlug?: string; reviewed?: string }) => {
    const params = new URLSearchParams();
    if (filters?.puzzleSlug && filters.puzzleSlug !== "all") params.set("puzzleSlug", filters.puzzleSlug);
    if (filters?.reviewed && filters.reviewed !== "all") params.set("reviewed", filters.reviewed);
    const qs = params.toString();
    return request<{ submissions: FeedbackSubmissionRecord[] }>(`/api/owner/feedback${qs ? `?${qs}` : ""}`);
  },
  updateFeedback: (id: number, patch: { reviewed?: boolean; ownerNotes?: string }) =>
    request<{ ok: boolean; reviewed: boolean; ownerNotes: string }>(`/api/owner/feedback/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteFeedback: (id: number) =>
    request<{ ok: boolean }>(`/api/owner/feedback/${id}`, { method: "DELETE" }),

  listOwnerPuzzles: () => request<{ puzzles: PuzzleSummary[] }>("/api/owner/puzzles"),
  createPuzzle: (payload: {
    puzzle: PuzzleData;
    slug?: string;
    isPublic?: boolean;
    listed?: boolean;
    unguessableLink?: boolean;
  }) =>
    request<{ puzzle: PuzzleRecord }>("/api/owner/puzzles", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePuzzle: (
    slug: string,
    patch: { title?: string; isPublic?: boolean; listed?: boolean; puzzle?: PuzzleData }
  ) =>
    request<{ puzzle: PuzzleRecord }>(`/api/owner/puzzles/${encodeURIComponent(slug)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  rotatePuzzleLink: (slug: string) =>
    request<{ puzzle: PuzzleRecord }>(`/api/owner/puzzles/${encodeURIComponent(slug)}/rotate-link`, {
      method: "POST",
    }),
  deletePuzzle: (slug: string) =>
    request<{ ok: boolean }>(`/api/owner/puzzles/${encodeURIComponent(slug)}`, { method: "DELETE" }),

  listOwners: () => request<{ owners: OwnerRecord[] }>("/api/owner/owners"),
  addOwner: (email: string, name?: string) =>
    request<{ owner: OwnerRecord }>("/api/owner/owners", {
      method: "POST",
      body: JSON.stringify({ email, name }),
    }),
  removeOwner: (email: string) =>
    request<{ ok: boolean }>(`/api/owner/owners/${encodeURIComponent(email)}`, { method: "DELETE" }),
};
