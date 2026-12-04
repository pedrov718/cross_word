import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { requireSameOriginForMutations } from "./auth.js";
import { config } from "./config.js";
import type { DbClient } from "./db.js";
import { createAuthRouter } from "./routes/auth.js";
import { createPuzzlesRouter } from "./routes/puzzles.js";
import { createFeedbackRouter } from "./routes/feedback.js";

export function createApp(db: DbClient) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self' https://accounts.google.com",
        "style-src 'self' 'unsafe-inline' https://accounts.google.com",
        "frame-src https://accounts.google.com",
        "connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com",
        "img-src 'self' data: https://*.googleusercontent.com",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; ")
    );
    if (config.isProduction) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });

  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", async (_req, res) => {
    await db.get("SELECT 1 AS ok");
    res.json({ ok: true, db: db.dialect });
  });

  app.use("/api", requireSameOriginForMutations);
  app.use("/api", createAuthRouter(db));
  app.use("/api", createPuzzlesRouter(db));
  app.use("/api", createFeedbackRouter(db));

  // Serve built React app in production (when client/dist exists)
  const clientDist = path.resolve(process.cwd(), "client", "dist");
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get("/{*path}", (req, res, next) => {
      if (req.path.startsWith("/api")) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, "index.html"));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("Unhandled server error:", err);
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal server error." });
    }
  });

  return app;
}
