import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { config } from "../config.js";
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

export function createAuthRouter(db: DatabaseSync): Router {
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

  router.get("/auth/me", (req, res) => {
    const user = getAuthenticatedOwner(db, req);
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
      const owner = getOwnerFromDb(db, verified.email);
      if (!owner) {
        res.status(403).json({
          error: `The Google account ${verified.email} is not on the owner allowlist.`,
        });
        return;
      }
      if (verified.name && !owner.name) {
        db.prepare("UPDATE owners SET name = ? WHERE email = ?").run(verified.name, owner.email);
        owner.name = verified.name;
      }
      setSessionCookie(res, owner.email);
      res.json({ user: owner });
    } catch (err) {
      console.error("Google auth error:", err);
      res.status(401).json({ error: "Google token verification failed." });
    }
  });

  router.post("/auth/request-code", authLimiter, (req, res) => {
    if (!config.allowDevCodeLogin) {
      res.status(403).json({ error: "Verification code login is disabled. Use Sign in with Google." });
      return;
    }
    const email = normalizeEmail(typeof req.body?.email === "string" ? req.body.email : "");
    if (!isValidEmail(email)) {
      res.status(400).json({ error: "Enter a valid Gmail address." });
      return;
    }
    const owner = getOwnerFromDb(db, email);
    if (!owner) {
      res.status(403).json({
        error: `${email} is not authorized as an owner. Ask an existing owner to add it first.`,
      });
      return;
    }
    const code = issueLoginCode(db, email);
    console.log(`\n[OWNER AUTH] One-time login code for ${email}: ${code} (expires in 10m)\n`);
    res.json({
      ok: true,
      message: "Verification code generated. Check the server terminal logs for your 6-digit code.",
    });
  });

  router.post("/auth/verify-code", authLimiter, (req, res) => {
    if (!config.allowDevCodeLogin) {
      res.status(403).json({ error: "Verification code login is disabled." });
      return;
    }
    const email = normalizeEmail(typeof req.body?.email === "string" ? req.body.email : "");
    const code = typeof req.body?.code === "string" ? req.body.code : "";
    if (!isValidEmail(email) || !code.trim()) {
      res.status(400).json({ error: "Email and 6-digit code are required." });
      return;
    }
    const owner = getOwnerFromDb(db, email);
    if (!owner) {
      res.status(403).json({ error: "Account is not an authorized owner." });
      return;
    }
    if (!consumeLoginCode(db, email, code)) {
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
  router.get("/owner/owners", guard, (_req, res) => {
    const owners = db
      .prepare("SELECT email, name, role, added_by AS addedBy, created_at AS createdAt FROM owners ORDER BY role DESC, created_at ASC")
      .all();
    res.json({ owners });
  });

  router.post("/owner/owners", guard, (req: AuthedRequest, res) => {
    const rawEmail = typeof req.body?.email === "string" ? req.body.email : "";
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const email = normalizeEmail(rawEmail);

    if (!isValidEmail(email)) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }

    const existing = getOwnerFromDb(db, email);
    if (existing) {
      res.status(409).json({ error: `${email} is already an owner.` });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO owners (email, name, role, added_by, created_at) VALUES (?, ?, 'owner', ?, ?)"
    ).run(email, rawName || null, req.owner?.email ?? null, now);

    const created = db
      .prepare("SELECT email, name, role, added_by AS addedBy, created_at AS createdAt FROM owners WHERE email = ?")
      .get(email);
    res.status(201).json({ owner: created });
  });

  router.delete("/owner/owners/:email", guard, (req: AuthedRequest, res) => {
    const rawParam = Array.isArray(req.params.email) ? req.params.email[0] : req.params.email;
    const targetEmail = normalizeEmail(decodeURIComponent(rawParam || ""));
    const target = getOwnerFromDb(db, targetEmail);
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
    db.prepare("DELETE FROM owners WHERE email = ?").run(targetEmail);
    res.json({ ok: true });
  });

  return router;
}
