import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import { OAuth2Client } from "google-auth-library";
import { config } from "./config.js";
import type { AuthUser } from "../shared/types.js";

const COOKIE_NAME = "cw_owner_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const CODE_TTL_MS = 1000 * 60 * 10; // 10 minutes

const googleClient = config.googleClientId ? new OAuth2Client(config.googleClientId) : null;

export interface AuthedRequest extends Request {
  owner?: AuthUser;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac("sha256", config.sessionSecret).update(payloadB64).digest("base64url");
}

export function createSessionToken(email: string): string {
  const payload = Buffer.from(
    JSON.stringify({ email: normalizeEmail(email), exp: Date.now() + SESSION_TTL_MS }),
    "utf8"
  ).toString("base64url");
  const sig = signPayload(payload);
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      email?: string;
      exp?: number;
    };
    if (!parsed.email || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return normalizeEmail(parsed.email);
  } catch {
    return null;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function setSessionCookie(res: Response, email: string): void {
  const token = createSessionToken(email);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.isProduction,
    maxAge: SESSION_TTL_MS,
    path: "/",
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, { path: "/" });
}

export function getOwnerFromDb(db: DatabaseSync, email: string): AuthUser | null {
  const row = db
    .prepare("SELECT email, name, role FROM owners WHERE email = ?")
    .get(normalizeEmail(email)) as { email: string; name: string | null; role: "primary" | "owner" } | undefined;
  return row ?? null;
}

export function getAuthenticatedOwner(db: DatabaseSync, req: Request): AuthUser | null {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  const email = verifySessionToken(token);
  if (!email) return null;
  return getOwnerFromDb(db, email);
}

export function requireOwner(db: DatabaseSync) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const owner = getAuthenticatedOwner(db, req);
    if (!owner) {
      res.status(401).json({ error: "Owner sign-in required." });
      return;
    }
    req.owner = owner;
    next();
  };
}

export async function verifyGoogleCredential(
  credential: string
): Promise<{ email: string; name: string | null } | null> {
  if (!googleClient || !config.googleClientId) return null;
  const ticket = await googleClient.verifyIdToken({
    idToken: credential,
    audience: config.googleClientId,
  });
  const payload = ticket.getPayload();
  if (!payload || !payload.email || !payload.email_verified) {
    return null;
  }
  return {
    email: normalizeEmail(payload.email),
    name: payload.name ?? null,
  };
}

export function hashCode(email: string, code: string): string {
  return crypto.createHmac("sha256", config.sessionSecret).update(`${normalizeEmail(email)}:${code}`).digest("hex");
}

export function issueLoginCode(db: DatabaseSync, email: string): string {
  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashCode(email, code);
  const expiresAt = Date.now() + CODE_TTL_MS;
  db.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts)
     VALUES (?, ?, ?, 0)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`
  ).run(normalizeEmail(email), codeHash, expiresAt);
  return code;
}

export function consumeLoginCode(db: DatabaseSync, email: string, code: string): boolean {
  const norm = normalizeEmail(email);
  const row = db
    .prepare("SELECT code_hash, expires_at, attempts FROM login_codes WHERE email = ?")
    .get(norm) as { code_hash: string; expires_at: number; attempts: number } | undefined;
  if (!row || Date.now() > row.expires_at) {
    if (row) db.prepare("DELETE FROM login_codes WHERE email = ?").run(norm);
    return false;
  }
  const actual = Buffer.from(hashCode(norm, code.trim()));
  const expected = Buffer.from(row.code_hash);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    const nextAttempts = (row.attempts || 0) + 1;
    if (nextAttempts >= 5) {
      db.prepare("DELETE FROM login_codes WHERE email = ?").run(norm);
    } else {
      db.prepare("UPDATE login_codes SET attempts = ? WHERE email = ?").run(nextAttempts, norm);
    }
    return false;
  }
  db.prepare("DELETE FROM login_codes WHERE email = ?").run(norm);
  return true;
}

export function requireSameOriginForMutations(req: Request, res: Response, next: NextFunction): void {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }
  try {
    const originHost = new URL(origin).host;
    const reqHost = req.get("x-forwarded-host") || req.get("host") || "";
    if (!reqHost || originHost !== reqHost) {
      res.status(403).json({ error: "Cross-origin state-changing request blocked." });
      return;
    }
  } catch {
    res.status(403).json({ error: "Invalid Origin header." });
    return;
  }
  next();
}
