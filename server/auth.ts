import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import { config } from "./config.js";
import type { DbClient } from "./db.js";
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

export async function getOwnerFromDb(db: DbClient, email: string): Promise<AuthUser | null> {
  const row = await db.get<{ email: string; name: string | null; role: "primary" | "owner" }>(
    "SELECT email, name, role FROM owners WHERE email = ?",
    [normalizeEmail(email)]
  );
  return row ?? null;
}

export async function getAuthenticatedOwner(db: DbClient, req: Request): Promise<AuthUser | null> {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  const email = verifySessionToken(token);
  if (!email) return null;
  return getOwnerFromDb(db, email);
}

export function requireOwner(db: DbClient) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const owner = await getAuthenticatedOwner(db, req);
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

export async function issueLoginCode(db: DbClient, email: string): Promise<string> {
  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashCode(email, code);
  const expiresAt = Date.now() + CODE_TTL_MS;
  await db.run(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts)
     VALUES (?, ?, ?, 0)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`,
    [normalizeEmail(email), codeHash, expiresAt]
  );
  return code;
}

export async function consumeLoginCode(db: DbClient, email: string, code: string): Promise<boolean> {
  const norm = normalizeEmail(email);
  const row = await db.get<{ code_hash: string; expires_at: number | string; attempts: number }>(
    "SELECT code_hash, expires_at, attempts FROM login_codes WHERE email = ?",
    [norm]
  );
  if (!row || Date.now() > Number(row.expires_at)) {
    if (row) await db.run("DELETE FROM login_codes WHERE email = ?", [norm]);
    return false;
  }
  const actual = Buffer.from(hashCode(norm, code.trim()));
  const expected = Buffer.from(row.code_hash);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    const nextAttempts = Number(row.attempts || 0) + 1;
    if (nextAttempts >= 5) {
      await db.run("DELETE FROM login_codes WHERE email = ?", [norm]);
    } else {
      await db.run("UPDATE login_codes SET attempts = ? WHERE email = ?", [nextAttempts, norm]);
    }
    return false;
  }
  await db.run("DELETE FROM login_codes WHERE email = ?", [norm]);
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
