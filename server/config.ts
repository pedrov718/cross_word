import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import { parseEnv } from "@neon/env";
import neonConfig from "../neon.js";

const isProduction = process.env.NODE_ENV === "production";
const rawGoogleClientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
const rawSecret = (process.env.SESSION_SECRET || "").trim();
const insecureDefaults = new Set([
  "",
  "dev-crossword-session-secret-change-in-prod",
  "change-me-to-a-long-random-secret",
]);

let sessionSecret = rawSecret;
let usedEphemeralSecret = false;
if (isProduction && (insecureDefaults.has(rawSecret) || rawSecret.length < 24)) {
  sessionSecret = crypto.randomBytes(32).toString("hex");
  usedEphemeralSecret = true;
} else if (!rawSecret) {
  sessionSecret = "dev-crossword-session-secret-change-in-prod";
}

let databaseUrl: string | null = null;
let databaseUrlUnpooled: string | null = null;
if ((process.env.DATABASE_URL || "").trim()) {
  if ((process.env.DATABASE_URL_UNPOOLED || "").trim()) {
    const neonEnv = parseEnv(neonConfig, ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]);
    databaseUrl = neonEnv.postgres.databaseUrl;
    databaseUrlUnpooled = neonEnv.postgres.databaseUrlUnpooled;
  } else {
    const neonEnv = parseEnv(neonConfig, ["DATABASE_URL"]);
    databaseUrl = neonEnv.postgres.databaseUrl;
  }
}

export const config = {
  port: Number(process.env.PORT || 3001),
  sessionSecret,
  usedEphemeralSecret,
  ownerEmails: (process.env.OWNER_EMAILS || "pedrov718@gmail.com")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  googleClientId: rawGoogleClientId || null,
  allowDevCodeLogin:
    process.env.ALLOW_DEV_CODE_LOGIN !== undefined
      ? process.env.ALLOW_DEV_CODE_LOGIN.toLowerCase() === "true"
      : !isProduction && !rawGoogleClientId,
  databaseUrl,
  databaseUrlUnpooled,
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH || "./data/crossword.db"),
  isProduction,
};
