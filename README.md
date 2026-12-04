# Crossword Playtest Web App

A modernized full-stack crossword playtesting web app built with **React + Vite + TypeScript**, **Express**, and a dual database layer (**PostgreSQL** via `DATABASE_URL` in production, or built-in **SQLite** via `node:sqlite` locally), converted from `crossword.html`.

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
4. Open `http://localhost:5173` to play, or `http://localhost:5173/owner` for the Owner Portal (uses local SQLite automatically when `DATABASE_URL` is blank).

## Deploying for \$0/Month (Render Free + Neon Free Postgres)

1. **Create a free Postgres database on [Neon](https://neon.tech)** (or Supabase):
   - Sign in with GitHub → Create a project → Copy your connection string (`postgresql://...`).
2. **Push your repo to GitHub** (`pedrov718/cross_word`).
3. **Deploy on [Render](https://render.com) using `render.yaml`**:
   - Click **New + → Blueprint** and select `pedrov718/cross_word`.
   - When prompted, paste:
     - `DATABASE_URL` = your Neon `postgresql://...` connection string
     - `GOOGLE_CLIENT_ID` = your Google OAuth Web Client ID
   - Render creates a free `https://<your-app>.onrender.com` URL (with `ALLOW_DEV_CODE_LOGIN=false` and a generated `SESSION_SECRET`).
4. **Authorize your Render URL in Google Cloud Console**:
   - Open Google Cloud Console → **APIs & Services → Credentials** → your OAuth 2.0 Web Client ID.
   - Add `https://<your-app>.onrender.com` under **Authorized JavaScript origins** and save.
5. **Test & Share**:
   - Open `https://<your-app>.onrender.com/owner` and sign in with `pedrov718@gmail.com`.
   - Email `https://<your-app>.onrender.com/` (or an unlisted `/p/...` link) to your playtesters.

## Tests & Typecheck

```bash
npm run typecheck
npm run build
npm test
```
