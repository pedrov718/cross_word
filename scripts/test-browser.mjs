import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Could not find Chrome or Edge binary for browser verification.");
}

async function startLocalServer() {
  process.env.NODE_ENV = "test";
  process.env.ALLOW_DEV_CODE_LOGIN = "true";
  process.env.OWNER_EMAILS = "pedrov718@gmail.com";
  process.env.SESSION_SECRET = "test-session-secret-at-least-32-chars";

  const { createDatabase } = await import("../dist/server/db.js");
  const { createApp } = await import("../dist/server/app.js");
  const { issueLoginCode } = await import("../dist/server/auth.js");

  const db = await createDatabase(":memory:");
  const app = createApp(db);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = server.address().port;
  return {
    db,
    issueLoginCode: () => issueLoginCode(db, "pedrov718@gmail.com"),
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(async () => {
          await db.close();
          resolve();
        });
      }),
  };
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async call(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.call("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

async function launchChrome() {
  const chromePath = findChromeBinary();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-chrome-e2e-"));
  const port = 9400 + Math.floor(Math.random() * 400);
  const proc = spawn(
    chromePath,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  let targets = null;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      targets = await r.json();
      if (Array.isArray(targets) && targets.length > 0) break;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  if (!targets || targets.length === 0) {
    proc.kill();
    throw new Error("Chrome DevTools failed to start");
  }
  const page = targets.find((t) => t.type === "page") || targets[0];
  const client = new CDPClient(page.webSocketDebuggerUrl);
  await client.call("Page.enable");
  await client.call("Runtime.enable");
  await client.call("DOM.enable");
  return {
    client,
    close: async () => {
      client.close();
      proc.kill();
      await new Promise((r) => setTimeout(r, 200));
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch {}
    },
  };
}

async function tapPoint(client, x, y, touch) {
  if (touch) {
    await client.call("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y, radiusX: 4, radiusY: 4, force: 1 }],
    });
    await client.call("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } else {
    await client.call("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await client.call("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  }
  await new Promise((r) => setTimeout(r, 70));
}

async function waitForSelector(client, selector, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await client.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timeout waiting for ${selector}`);
}

async function typeText(client, text, isMobile) {
  for (const ch of text) {
    if (isMobile) {
      await client.call("Input.insertText", { text: ch });
    } else {
      const k = ch.toLowerCase();
      await client.call("Input.dispatchKeyEvent", { type: "keyDown", key: k, text: k });
      await client.call("Input.dispatchKeyEvent", { type: "keyUp", key: k });
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function pressBackspace(client, isMobile) {
  if (isMobile) {
    await client.call("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Backspace",
      code: "Backspace",
      windowsVirtualKeyCode: 8,
    });
    await client.call("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Backspace",
      code: "Backspace",
      windowsVirtualKeyCode: 8,
    });
  } else {
    await client.call("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Backspace",
      code: "Backspace",
      windowsVirtualKeyCode: 8,
    });
    await client.call("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Backspace",
      code: "Backspace",
      windowsVirtualKeyCode: 8,
    });
  }
  await new Promise((r) => setTimeout(r, 30));
}

async function verifyPlayer(client, baseUrl, isMobile) {
  await client.call("Page.navigate", { url: baseUrl });
  await waitForSelector(client, ".board .cell");
  await client.eval("localStorage.clear()");
  await client.call("Page.reload");
  await waitForSelector(client, ".board .cell");
  await new Promise((r) => setTimeout(r, 200));

  // No horizontal overflow
  const dims = await client.eval(`({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    label: document.querySelector('.clue-bar .dir-toggle')?.textContent?.trim(),
  })`);
  assert.ok(
    dims.scrollWidth <= dims.innerWidth,
    `Horizontal overflow on player (${isMobile ? "mobile" : "desktop"}): ${dims.scrollWidth} > ${dims.innerWidth}`
  );
  assert.match(dims.label, /^1A/);

  // Tap cell (0,0) -> MUST stay on 1A (horizontal) and on mobile must open native input proxy
  const c00 = await client.eval(`(() => {
    const r = document.querySelectorAll('.board .cell')[0].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await tapPoint(client, c00.x, c00.y, isMobile);

  const afterFirstTap = await client.eval(`({
    label: document.querySelector('.clue-bar .dir-toggle')?.textContent?.trim(),
    activeTag: document.activeElement?.tagName,
    activeClass: document.activeElement?.className,
  })`);
  if (isMobile) {
    assert.match(afterFirstTap.label, /^1A/, "First tap on (0,0) on mobile must stay on 1A");
    assert.equal(afterFirstTap.activeClass, "mobile-kbd-proxy", "Mobile tap must focus native keyboard proxy");
  }

  // Ensure we are on 1A (on desktop, clicking an already-selected cell flips to 1D, so click dir-toggle back to 1A if needed)
  if (!/^1A/.test(afterFirstTap.label)) {
    const dirBtn = await client.eval(`(() => {
      const r = document.querySelector('.clue-bar .dir-toggle').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await tapPoint(client, dirBtn.x, dirBtn.y, isMobile);
  }

  // Type horizontal word 1A: ROTC
  await typeText(client, "ROTC", isMobile);
  let row0 = await client.eval(`(() => {
    const cells = document.querySelectorAll('.board .cell');
    return [0,1,2,3].map(i => cells[i].querySelector('.ltr')?.textContent || '').join('');
  })()`);
  assert.equal(row0, "ROTC", `Expected 1A to fill ROTC, got "${row0}"`);

  // Test backspace on 1A
  await pressBackspace(client, isMobile);
  row0 = await client.eval(`(() => {
    const cells = document.querySelectorAll('.board .cell');
    return [0,1,2,3].map(i => cells[i].querySelector('.ltr')?.textContent || '').join('');
  })()`);
  assert.equal(row0, "ROT", `Expected backspace in 1A to leave ROT, got "${row0}"`);
  await typeText(client, "C", isMobile);

  // Flip direction via clue-bar toggle button -> 4D (cursor is on last cell of ROTC, cell 4)
  const dirToggle = await client.eval(`(() => {
    const r = document.querySelector('.clue-bar .dir-toggle').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await tapPoint(client, dirToggle.x, dirToggle.y, isMobile);
  const labelDown = await client.eval(`document.querySelector('.clue-bar .dir-toggle')?.textContent?.trim()`);
  assert.match(labelDown, /^4D/, `Expected clue bar to switch to 4D at cell (0,3), got "${labelDown}"`);

  // Tap cell (0,0) and type Down word 1D (since direction is now D, tapping (0,0) selects 1D!)
  await tapPoint(client, c00.x, c00.y, isMobile);
  const label1D = await client.eval(`document.querySelector('.clue-bar .dir-toggle')?.textContent?.trim()`);
  assert.match(label1D, /^1D/, `Expected 1D at cell (0,0), got "${label1D}"`);
  await typeText(client, "REBS", isMobile);
  const col0 = await client.eval(`(() => {
    const cells = document.querySelectorAll('.board .cell');
    return [0, 15, 30, 45].map(i => cells[i].querySelector('.ltr')?.textContent || '').join('');
  })()`);
  assert.equal(col0, "REBS", `Expected 1D to fill REBS, got "${col0}"`);

  // Tap 17A in the Across clue list and fill it horizontally
  const clue17A = await client.eval(`(() => {
    const li = Array.from(document.querySelectorAll('.list-wrap')[0].querySelectorAll('.list li'))
      .find(el => el.querySelector('.n')?.textContent?.trim() === '17');
    li.scrollIntoView({ block: 'center' });
    const r = li.querySelector('.clue').getBoundingClientRect();
    return { x: r.left + 30, y: r.top + r.height / 2 };
  })()`);
  await tapPoint(client, clue17A.x, clue17A.y, isMobile);
  await new Promise((r) => setTimeout(r, 220));
  const label17A = await client.eval(`document.querySelector('.clue-bar .dir-toggle')?.textContent?.trim()`);
  assert.match(label17A, /^17A/, `Expected 17A after tapping Across list, got "${label17A}"`);

  await typeText(client, "ABC", isMobile);
  const row2 = await client.eval(`(() => {
    const cells = document.querySelectorAll('.board .cell');
    return [30, 31, 32, 33].map(i => cells[i].querySelector('.ltr')?.textContent || '').join('');
  })()`);
  assert.equal(row2, "BABC", `Expected 17A row to preserve crossing B and fill ABC -> BABC, got "${row2}"`);

  // Check menu dropdown stays inside viewport
  const checkBtn = await client.eval(`(() => {
    const btn = document.querySelector('.btn.check');
    btn.scrollIntoView({ block: 'center' });
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await tapPoint(client, checkBtn.x, checkBtn.y, isMobile);
  const dropRect = await client.eval(`(() => {
    const d = document.querySelector('.menu.open .drop');
    const r = d.getBoundingClientRect();
    return { left: r.left, right: r.right, iw: window.innerWidth };
  })()`);
  assert.ok(dropRect.left >= 0 && dropRect.right <= dropRect.iw, `Check dropdown clipped: ${JSON.stringify(dropRect)}`);
}

async function verifyPagesAndBuilder(client, baseUrl, issueLoginCode, isMobile) {
  // Check /archive overflow
  await client.call("Page.navigate", { url: `${baseUrl}/archive` });
  await waitForSelector(client, ".portal-wrap");
  const archDims = await client.eval(`({ iw: window.innerWidth, sw: document.documentElement.scrollWidth })`);
  assert.ok(archDims.sw <= archDims.iw, `/archive overflow: ${archDims.sw} > ${archDims.iw}`);

  // Check /create behind SSO -> sign in (if not already) -> type horizontal & vertical in builder
  await client.call("Page.navigate", { url: `${baseUrl}/create` });
  await waitForSelector(client, "#ownerEmail, .builder-board");
  const needsAuth = await client.eval(`Boolean(document.querySelector('#ownerEmail'))`);
  if (needsAuth) {
    const reqBtn = await client.eval(`(() => {
      const r = document.querySelector('.auth-card button[type="submit"]').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await tapPoint(client, reqBtn.x, reqBtn.y, isMobile);
    await waitForSelector(client, "#ownerCode");
    const latestCode = await issueLoginCode();
    await client.eval(`(() => {
      const el = document.querySelector('#ownerCode');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(latestCode)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const verifyBtn = await client.eval(`(() => {
      const r = document.querySelector('.auth-card button[type="submit"]').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await tapPoint(client, verifyBtn.x, verifyBtn.y, isMobile);
    await waitForSelector(client, ".builder-board");
  }

  const builderDims = await client.eval(`({
    iw: window.innerWidth,
    sw: document.documentElement.scrollWidth,
    boardRight: document.querySelector('.builder-board').getBoundingClientRect().right,
  })`);
  assert.ok(builderDims.sw <= builderDims.iw, `/create overflow: ${builderDims.sw} > ${builderDims.iw}`);
  assert.ok(builderDims.boardRight <= builderDims.iw, `Builder board overflows viewport: ${builderDims.boardRight} > ${builderDims.iw}`);

  // Tap builder (0,0) and type horizontal word TEST
  const b00 = await client.eval(`(() => {
    const r = document.querySelectorAll('.builder-board .cell')[0].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await tapPoint(client, b00.x, b00.y, isMobile);
  await typeText(client, "TEST", isMobile);
  const bRow0 = await client.eval(`(() => {
    const cells = document.querySelectorAll('.builder-board .cell');
    return [0,1,2,3].map(i => cells[i].querySelector('.ltr')?.textContent || '').join('');
  })()`);
  assert.equal(bRow0, "TEST", `Builder horizontal fill failed: got "${bRow0}"`);
}

async function main() {
  const srv = await startLocalServer();
  const chrome = await launchChrome();
  try {
    for (const mode of ["mobile", "desktop"]) {
      const isMobile = mode === "mobile";
      if (isMobile) {
        await chrome.client.call("Emulation.setDeviceMetricsOverride", {
          width: 390,
          height: 844,
          deviceScaleFactor: 3,
          mobile: true,
        });
        await chrome.client.call("Emulation.setTouchEmulationEnabled", {
          enabled: true,
          maxTouchPoints: 5,
        });
      } else {
        await chrome.client.call("Emulation.setDeviceMetricsOverride", {
          width: 1280,
          height: 800,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await chrome.client.call("Emulation.setTouchEmulationEnabled", { enabled: false });
      }
      await verifyPlayer(chrome.client, srv.url, isMobile);
      await verifyPagesAndBuilder(chrome.client, srv.url, srv.issueLoginCode, isMobile);
      console.log(`PASS ${mode} browser verification (player across/down/backspace/dropdown + archive + SSO builder)`);
    }
  } finally {
    await chrome.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error("BROWSER E2E FAILED:", err);
  process.exit(1);
});
