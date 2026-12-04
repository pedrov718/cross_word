import "dotenv/config";
import path from "node:path";

const rawGoogleClientId = (process.env.GOOGLE_CLIENT_ID || "").trim();

export const config = {
  port: Number(process.env.PORT || 3001),
  sessionSecret: (process.env.SESSION_SECRET || "dev-crossword-session-secret-change-in-prod").trim(),
  ownerEmails: (process.env.OWNER_EMAILS || "pedrov718@gmail.com")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  googleClientId: rawGoogleClientId || null,
  allowDevCodeLogin:
    process.env.ALLOW_DEV_CODE_LOGIN !== undefined
      ? process.env.ALLOW_DEV_CODE_LOGIN.toLowerCase() === "true"
      : !rawGoogleClientId,
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH || "./data/crossword.db"),
  isProduction: process.env.NODE_ENV === "production",
};
