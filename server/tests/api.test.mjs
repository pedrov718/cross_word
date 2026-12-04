import test from "node:test";
import assert from "node:assert/strict";

// Ensure deterministic test config regardless of local .env settings
process.env.NODE_ENV = "test";
process.env.ALLOW_DEV_CODE_LOGIN = "true";
process.env.OWNER_EMAILS = "pedrov718@gmail.com";
process.env.SESSION_SECRET = "test-session-secret-at-least-32-chars";

const { config } = await import("../../dist/server/config.js");
const { createDatabase, toPgSql } = await import("../../dist/server/db.js");
const { createApp } = await import("../../dist/server/app.js");
const { createSessionToken, issueLoginCode } = await import("../../dist/server/auth.js");
const { DEFAULT_PUZZLE } = await import("../../dist/shared/defaultPuzzle.js");

async function startTestServer() {
  const db = await createDatabase(":memory:");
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
        server.close(async (err) => {
          await db.close();
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

test("toPgSql translates placeholders outside string literals", () => {
  assert.equal(
    toPgSql("SELECT * FROM puzzles WHERE slug = ? AND note = 'why?' AND id = ?"),
    "SELECT * FROM puzzles WHERE slug = $1 AND note = 'why?' AND id = $2"
  );
});

test("Crossword API: public puzzle, feedback submission, Gmail owner auth, and owner portal", async () => {
  const { db, baseUrl, close } = await startTestServer();
  try {
    // 1. Default puzzle seeded from crossword.html + security headers present
    const puzRes = await fetch(`${baseUrl}/api/puzzles/default`);
    assert.equal(puzRes.status, 200);
    assert.equal(puzRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(puzRes.headers.get("x-frame-options"), "DENY");
    assert.ok(puzRes.headers.get("content-security-policy")?.includes("https://accounts.google.com"));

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
    const code = await issueLoginCode(db, "pedrov718@gmail.com");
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

test("Security hardening: CSRF origin block, login code lockout, disabled dev code login, and unlisted link rotation", async () => {
  const { db, baseUrl, close } = await startTestServer();
  try {
    const token = createSessionToken("pedrov718@gmail.com");
    const sessionCookie = `cw_owner_session=${token}`;

    // 1. Cross-origin state-changing request is blocked
    const csrfRes = await fetch(`${baseUrl}/api/owner/owners`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: sessionCookie,
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ email: "attacker@gmail.com" }),
    });
    assert.equal(csrfRes.status, 403);

    // 2. Login code brute-force lockout after 5 wrong guesses
    const validCode = await issueLoginCode(db, "pedrov718@gmail.com");
    for (let i = 0; i < 5; i++) {
      const badTry = await fetch(`${baseUrl}/api/auth/verify-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "pedrov718@gmail.com", code: "000000" }),
      });
      assert.equal(badTry.status, 401);
    }
    // Even the valid code is now invalidated
    const postLockout = await fetch(`${baseUrl}/api/auth/verify-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pedrov718@gmail.com", code: validCode }),
    });
    assert.equal(postLockout.status, 401);

    // 3. Disabling dev code login blocks verify-code with 403
    const prevAllowDev = config.allowDevCodeLogin;
    config.allowDevCodeLogin = false;
    const disabledRes = await fetch(`${baseUrl}/api/auth/verify-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pedrov718@gmail.com", code: "123456" }),
    });
    assert.equal(disabledRes.status, 403);
    config.allowDevCodeLogin = prevAllowDev;

    // 4. Unlisted unguessable puzzle is omitted from public list but accessible via secret slug
    const createRes = await fetch(`${baseUrl}/api/owner/puzzles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: sessionCookie,
      },
      body: JSON.stringify({
        puzzle: { ...DEFAULT_PUZZLE, title: "Secret Playtest" },
        listed: false,
        unguessableLink: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).puzzle;
    assert.equal(created.listed, false);
    assert.match(created.slug, /^secret-playtest-[0-9a-f]{10}$/);

    const pubList = await (await fetch(`${baseUrl}/api/puzzles/public`)).json();
    assert.ok(!pubList.puzzles.some((p) => p.slug === created.slug));

    const directGet = await fetch(`${baseUrl}/api/puzzles/${created.slug}`);
    assert.equal(directGet.status, 200);

    // 5. Rotating the share link revokes the old slug
    const rotateRes = await fetch(`${baseUrl}/api/owner/puzzles/${created.slug}/rotate-link`, {
      method: "POST",
      headers: { Cookie: sessionCookie },
    });
    assert.equal(rotateRes.status, 200);
    const rotated = (await rotateRes.json()).puzzle;
    assert.notEqual(rotated.slug, created.slug);

    const oldSlugRes = await fetch(`${baseUrl}/api/puzzles/${created.slug}`);
    assert.equal(oldSlugRes.status, 404);
    const newSlugRes = await fetch(`${baseUrl}/api/puzzles/${rotated.slug}`);
    assert.equal(newSlugRes.status, 200);

    // 6. Draft puzzles allow blank '.' cells, refuse publishing until filled, and publish cleanly once edited
    const draftPayload = {
      title: "Mini Draft",
      rows: ["CAT", "A.E", "TEN"],
      clues: { A: { "1": "Feline", "5": "Number" }, D: { "1": "Meower" } },
      circles: [[0, 0]],
    };
    const draftRes = await fetch(`${baseUrl}/api/owner/puzzles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({ puzzle: draftPayload, isPublic: false, listed: false, unguessableLink: true }),
    });
    assert.equal(draftRes.status, 201);
    const draft = (await draftRes.json()).puzzle;
    assert.equal(draft.isPublic, false);

    // Cannot publish while a '.' blank cell remains
    const badPublishRes = await fetch(`${baseUrl}/api/owner/puzzles/${draft.slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({ isPublic: true }),
    });
    assert.equal(badPublishRes.status, 400);

    // Fill the blank cell and publish via PATCH
    const goodPublishRes = await fetch(`${baseUrl}/api/owner/puzzles/${draft.slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({
        puzzle: { ...draftPayload, rows: ["CAT", "ARE", "TEN"] },
        isPublic: true,
        listed: false,
      }),
    });
    assert.equal(goodPublishRes.status, 200);
    const published = (await goodPublishRes.json()).puzzle;
    assert.equal(published.isPublic, true);
    assert.equal(published.rows[1], "ARE");
  } finally {
    await close();
  }
});
