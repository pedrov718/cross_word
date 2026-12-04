import { Router } from "express";
import { config } from "../config.js";
import type { DbClient } from "../db.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import {
  clearSessionCookie,
  consumeLoginCode,
  getAuthenticatedOwner,
  getOwnerFromDb,
  issueLoginCode,
  isValidEmail,
  normalizeEmail,
  requireOwner,
  setSessionCookie,
  verifyGoogleCredential,
  type AuthedRequest,
} from "../auth.js";

interface OwnerRow {
  email: string;
  name: string | null;
  role: "primary" | "owner";
  added_by: string | null;
  created_at: string;
}

function mapOwner(row: OwnerRow) {
  return {
    email: row.email,
    name: row.name,
    role: row.role,
    addedBy: row.added_by,
    createdAt: row.created_at,
  };
}

export function createAuthRouter(db: DbClient): Router {
  const router = Router();
  const guard = requireOwner(db);
  const authLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 25,
    message: "Too many sign-in attempts. Please wait a few minutes and try again.",
  });

  router.get("/auth/config", (_req, res) => {
    res.json({
      googleClientId: config.googleClientId,
      allowDevCodeLogin: config.allowDevCodeLogin,
    });
  });

  router.get("/auth/me", async (req, res) => {
    const user = await getAuthenticatedOwner(db, req);
    res.json({ user });
  });

  router.post("/auth/google", authLimiter, async (req, res) => {
    try {
      const credential = typeof req.body?.credential === "string" ? req.body.credential : "";
      if (!credential) {
        res.status(400).json({ error: "Missing Google credential." });
        return;
      }
      if (!config.googleClientId) {
        res.status(400).json({ error: "Google Sign-In is not configured on this server." });
        return;
      }
      const verified = await verifyGoogleCredential(credential);
      if (!verified) {
        res.status(401).json({ error: "Could not verify Google account." });
        return;
      }
      const owner = await getOwnerFromDb(db, verified.email);
      if (!owner) {
        res.status(403).json({
          error: `The Google account ${verified.email} is not on the owner allowlist.`,
        });
        return;
      }
      if (verified.name && !owner.name) {
        await db.run("UPDATE owners SET name = ? WHERE email = ?", [verified.name, owner.email]);
        owner.name = verified.name;
      }
      setSessionCookie(res, owner.email);
      res.json({ user: owner });
    } catch (err) {
      console.error("Google auth error:", err);
      res.status(401).json({ error: "Google token verification failed." });
    }
  });

  router.post("/auth/request-code", authLimiter, async (req, res) => {
    if (!config.allowDevCodeLogin) {
      res.status(403).json({ error: "Verification code login is disabled. Use Sign in with Google." });
      return;
    }
    const email = normalizeEmail(typeof req.body?.email === "string" ? req.body.email : "");
    if (!isValidEmail(email)) {
      res.status(400).json({ error: "Enter a valid Gmail address." });
      return;
    }
    const owner = await getOwnerFromDb(db, email);
    if (!owner) {
      res.status(403).json({
        error: `${email} is not authorized as an owner. Ask an existing owner to add it first.`,
      });
      return;
    }
    const code = await issueLoginCode(db, email);
    console.log(`\n[OWNER AUTH] One-time login code for ${email}: ${code} (expires in 10m)\n`);
    res.json({
      ok: true,
      message: "Verification code generated. Check the server terminal logs for your 6-digit code.",
    });
  });

  router.post("/auth/verify-code", authLimiter, async (req, res) => {
    if (!config.allowDevCodeLogin) {
      res.status(403).json({ error: "Verification code login is disabled. Use Sign in with Google." });
      return;
    }
    const email = normalizeEmail(typeof req.body?.email === "string" ? req.body.email : "");
    const code = typeof req.body?.code === "string" ? req.body.code : "";
    if (!isValidEmail(email) || !code.trim()) {
      res.status(400).json({ error: "Email and 6-digit code are required." });
      return;
    }
    const owner = await getOwnerFromDb(db, email);
    if (!owner) {
      res.status(403).json({ error: "Account is not an authorized owner." });
      return;
    }
    if (!(await consumeLoginCode(db, email, code))) {
      res.status(401).json({ error: "Invalid or expired verification code." });
      return;
    }
    setSessionCookie(res, owner.email);
    res.json({ user: owner });
  });

  router.post("/auth/logout", (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Owner management endpoints
  router.get("/owner/owners", guard, async (_req, res) => {
    const rows = await db.all<OwnerRow>(
      "SELECT email, name, role, added_by, created_at FROM owners ORDER BY role DESC, created_at ASC"
    );
    res.json({ owners: rows.map(mapOwner) });
  });

  router.post("/owner/owners", guard, async (req: AuthedRequest, res) => {
    const rawEmail = typeof req.body?.email === "string" ? req.body.email : "";
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const email = normalizeEmail(rawEmail);

    if (!isValidEmail(email)) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }

    const existing = await getOwnerFromDb(db, email);
    if (existing) {
      res.status(409).json({ error: `${email} is already an owner.` });
      return;
    }

    const now = new Date().toISOString();
    await db.run(
      "INSERT INTO owners (email, name, role, added_by, created_at) VALUES (?, ?, 'owner', ?, ?)",
      [email, rawName || null, req.owner?.email ?? null, now]
    );

    const created = await db.get<OwnerRow>(
      "SELECT email, name, role, added_by, created_at FROM owners WHERE email = ?",
      [email]
    );
    res.status(201).json({ owner: created ? mapOwner(created) : null });
  });

  router.delete("/owner/owners/:email", guard, async (req: AuthedRequest, res) => {
    const rawParam = Array.isArray(req.params.email) ? req.params.email[0] : req.params.email;
    const targetEmail = normalizeEmail(decodeURIComponent(rawParam || ""));
    const target = await getOwnerFromDb(db, targetEmail);
    if (!target) {
      res.status(404).json({ error: "Owner not found." });
      return;
    }
    if (target.role === "primary") {
      res.status(400).json({ error: "The primary owner cannot be removed." });
      return;
    }
    if (req.owner?.email === targetEmail) {
      res.status(400).json({ error: "You cannot remove your own active account." });
      return;
    }
    await db.run("DELETE FROM owners WHERE email = ?", [targetEmail]);
    res.json({ ok: true });
  });

  return router;
}
