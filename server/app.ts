import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createAuthRouter } from "./routes/auth.js";
import { createPuzzlesRouter } from "./routes/puzzles.js";
import { createFeedbackRouter } from "./routes/feedback.js";

export function createApp(db: DatabaseSync) {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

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

  return app;
}
