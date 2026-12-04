import { config } from "./config.js";
import { createDatabase } from "./db.js";
import { createApp } from "./app.js";

async function main() {
  const db = await createDatabase();
  const app = createApp(db);

  app.listen(config.port, () => {
    console.log(`Crossword server listening on http://localhost:${config.port} (db: ${db.dialect})`);
    console.log(`Seeded owner emails: ${config.ownerEmails.join(", ")}`);
    if (config.usedEphemeralSecret) {
      console.warn(
        "WARNING: SESSION_SECRET was not set (or used a placeholder) in production. Using a generated ephemeral secret; set SESSION_SECRET in your host environment."
      );
    }
    if (!config.googleClientId) {
      console.log(
        config.allowDevCodeLogin
          ? "GOOGLE_CLIENT_ID not set — owner verification-code dev login is enabled."
          : "GOOGLE_CLIENT_ID not set and dev code login is disabled — configure GOOGLE_CLIENT_ID to enable owner sign-in."
      );
    }
  });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
