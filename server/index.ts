import { config } from "./config.js";
import { createDatabase } from "./db.js";
import { createApp } from "./app.js";

const db = createDatabase(config.dbPath);
const app = createApp(db);

app.listen(config.port, () => {
  console.log(`Crossword server listening on http://localhost:${config.port}`);
  console.log(`Seeded owner emails: ${config.ownerEmails.join(", ")}`);
  if (!config.googleClientId) {
    console.log("GOOGLE_CLIENT_ID not set — owner verification-code dev login is enabled.");
  }
});
