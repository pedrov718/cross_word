export type Direction = "A" | "D";

export interface PuzzleData {
  title: string;
  rows: string[];
  clues: {
    A: Record<string, string>;
    D: Record<string, string>;
  };
  circles: [number, number][];
}

export interface PuzzleRecord extends PuzzleData {
  id: number;
  slug: string;
  isPublic: boolean;
  listed: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PuzzleSummary {
  id: number;
  slug: string;
  title: string;
  size: number;
  clueCount: number;
  isPublic: boolean;
  listed: boolean;
  submissionCount: number;
  commentCount: number;
  createdAt: string;
}

export interface CrosswordEntry {
  dir: Direction;
  num: number;
  cells: [number, number][];
}

export interface ClueCommentPayload {
  clueKey: string; // e.g. "17A"
  dir: Direction;
  num: number;
  answer: string;
  clueText: string;
  comment: string;
}

export interface FeedbackSubmissionInput {
  testerName: string;
  overallNotes: string;
  completed: boolean;
  elapsedSeconds: number;
  checksUsed: number;
  revealsUsed: number;
  gridLetters: string;
  comments: Record<string, string>;
}

export interface ClueCommentRecord {
  id: number;
  submissionId: number;
  clueKey: string;
  dir: Direction;
  num: number;
  answer: string;
  clueText: string;
  comment: string;
}

export interface FeedbackSubmissionRecord {
  id: number;
  puzzleId: number;
  puzzleSlug: string;
  puzzleTitle: string;
  testerName: string;
  overallNotes: string;
  completed: boolean;
  elapsedSeconds: number;
  checksUsed: number;
  revealsUsed: number;
  reviewed: boolean;
  ownerNotes: string;
  createdAt: string;
  comments: ClueCommentRecord[];
}

export interface OwnerRecord {
  email: string;
  name: string | null;
  role: "primary" | "owner";
  addedBy: string | null;
  createdAt: string;
}

export interface AuthConfig {
  googleClientId: string | null;
  allowDevCodeLogin: boolean;
}

export interface AuthUser {
  email: string;
  name: string | null;
  role: "primary" | "owner";
}
