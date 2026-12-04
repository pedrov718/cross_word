# Crossword Playtest Web App

A modernized full-stack crossword playtesting web app built with **React + Vite + TypeScript** and **Express + SQLite (`node:sqlite`)**, converted from `crossword.html`.

## Features

- **Crossword Player (`/` and `/p/:slug`)**:
  - Preserves the classic newspaper UI, circled squares, Check/Reveal (Letter/Word/Puzzle), Reset, keyboard navigation, and mobile touch keyboard.
  - Per-clue comment boxes + overall notes + solve timer, checks/reveals tracking.
  - **Direct online feedback submission** to the backend database (plus classic `.txt` download).
  - Shareable puzzle URLs (`/p/<slug>`) with support for **unlisted, unguessable links** so only people you email can find a puzzle.
- **Dedicated Owner Feedback Portal (`/owner`)**:
  - Protected by **Owner Gmail allowlist** (seeded with `pedrov718@gmail.com`).
  - Supports **Sign in with Google** (via Google Identity Services when `GOOGLE_CLIENT_ID` is configured) and rate-limited local verification-code sign-in for development.
  - Review submissions grouped by **Submission** or **Clue**, filter by puzzle/review status, add private owner notes, and export `.txt` or `.json`.
  - Import new crossword JSON puzzles, generate/rotate unguessable share links, and add or remove co-owners via their Gmail address.
- **Built-in Security Hardening**:
  - Rejects hardcoded placeholder `SESSION_SECRET` values in production (auto-generates a 256-bit ephemeral secret if unset).
  - Disables dev verification-code login by default when `NODE_ENV=production` and locks out codes after 5 failed attempts.
  - Security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Strict-Transport-Security` in prod), Same-Origin CSRF checks on mutations, and IP rate limiting on auth & feedback endpoints.

## Local Development

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run both the Express API (`:3001`) and Vite dev server (`:5173`):
   ```bash
   npm run dev
   ```
4. Open `http://localhost:5173` to play, or `http://localhost:5173/owner` for the Owner Portal (in local dev mode, the 6-digit login code prints to the API terminal).

## Deploying Securely for Email Sharing

### Option A: Render Blueprint (`render.yaml` included)
1. Push your repo to GitHub.
2. In Render, choose **New + → Blueprint** and select your `pedrov718/cross_word` repo (`render.yaml` configures Node 24, `/api/health`, a persistent `/data` disk for SQLite, auto-generated `SESSION_SECRET`, and `ALLOW_DEV_CODE_LOGIN=false`).
3. Set `GOOGLE_CLIENT_ID` in Render's environment variables (see Google Sign-In below).

### Option B: Railway / Docker (`Dockerfile` included)
1. Deploy from GitHub or using `Dockerfile`.
2. Mount a persistent volume at `/data` and set:
   ```env
   NODE_ENV=production
   DB_PATH=/data/crossword.db
   SESSION_SECRET=<long-random-secret>
   OWNER_EMAILS=pedrov718@gmail.com
   ALLOW_DEV_CODE_LOGIN=false
   GOOGLE_CLIENT_ID=<your-client-id>.apps.googleusercontent.com
   ```

### Configuring Google Sign-In (Gmail Owner Auth)
1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an **OAuth 2.0 Client ID** (Web application).
2. Add your live URL (e.g. `https://your-app.onrender.com`) and `http://localhost:5173` under **Authorized JavaScript origins**.
3. Set `GOOGLE_CLIENT_ID` in your host environment variables and redeploy.
4. Visit `https://your-app.com/owner`, sign in with `pedrov718@gmail.com`, and optionally import an **unlisted** puzzle with an unguessable `/p/...` link to email to testers.

## Tests & Typecheck

```bash
npm run typecheck
npm run build
npm test
```
