import test from "node:test";
import assert from "node:assert/strict";
import { createDatabase } from "../../dist/server/db.js";
import { createApp } from "../../dist/server/app.js";
import { createSessionToken, issueLoginCode } from "../../dist/server/auth.js";

async function startTestServer() {
  const db = createDatabase(":memory:");
  const app = createApp(db);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    db,
    baseUrl,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => {
          db.close();
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

test("Crossword API: public puzzle, feedback submission, Gmail owner auth, and owner portal", async () => {
  const { db, baseUrl, close } = await startTestServer();
  try {
    // 1. Default puzzle seeded from crossword.html
    const puzRes = await fetch(`${baseUrl}/api/puzzles/default`);
    assert.equal(puzRes.status, 200);
    const puzBody = await puzRes.json();
    assert.equal(puzBody.puzzle.slug, "default");
    assert.equal(puzBody.puzzle.rows.length, 15);
    assert.equal(puzBody.puzzle.clues.A["1"], "Alternative to West Point");

    // 2. Unauthenticated user cannot access owner endpoints
    const unauthRes = await fetch(`${baseUrl}/api/owner/feedback`);
    assert.equal(unauthRes.status, 401);

    // 3. Public tester submits clue comments + overall notes
    const subRes = await fetch(`${baseUrl}/api/puzzles/default/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        testerName: "Alice",
        overallNotes: "Fun theme!",
        completed: true,
        elapsedSeconds: 420,
        checksUsed: 1,
        revealsUsed: 0,
        comments: {
          "1A": "Nice opener",
          "17A": "Great theme entry!",
        },
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = await subRes.json();
    assert.equal(subBody.ok, true);
    assert.equal(subBody.commentCount, 2);

    // 4. Primary owner (pedrov718@gmail.com) verifies via one-time code
    const code = issueLoginCode(db, "pedrov718@gmail.com");
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pedrov718@gmail.com", code }),
    });
    assert.equal(verifyRes.status, 200);
    const cookie = verifyRes.headers.get("set-cookie");
    assert.ok(cookie && cookie.includes("cw_owner_session="));
    const sessionCookie = cookie.split(";")[0];

    // 5. Owner reads feedback in portal
    const fbRes = await fetch(`${baseUrl}/api/owner/feedback`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(fbRes.status, 200);
    const fbBody = await fbRes.json();
    assert.equal(fbBody.submissions.length, 1);
    assert.equal(fbBody.submissions[0].testerName, "Alice");
    assert.equal(fbBody.submissions[0].comments.length, 2);
    assert.equal(fbBody.submissions[0].comments[0].answer, "ROTC");

    // 6. Owner adds a co-owner via Gmail address
    const addOwnerRes = await fetch(`${baseUrl}/api/owner/owners`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: sessionCookie,
      },
      body: JSON.stringify({ email: "coauthor@gmail.com", name: "Co Author" }),
    });
    assert.equal(addOwnerRes.status, 201);

    // 7. Co-owner session works immediately
    const coToken = createSessionToken("coauthor@gmail.com");
    const coMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `cw_owner_session=${coToken}` },
    });
    const coMeBody = await coMe.json();
    assert.equal(coMeBody.user.email, "coauthor@gmail.com");
    assert.equal(coMeBody.user.role, "owner");

    // 8. Non-owner cannot request a code
    const badReq = await fetch(`${baseUrl}/api/auth/request-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "stranger@gmail.com" }),
    });
    assert.equal(badReq.status, 403);
  } finally {
    await close();
  }
});
