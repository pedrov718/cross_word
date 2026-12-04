# Crossword Playtest Web App

A full-stack crossword builder, archive, and playtesting web app built with **React 19 + Vite + TypeScript**, **Express 5**, and a dual database layer (**PostgreSQL / Neon** via `DATABASE_URL` in production, or built-in **SQLite** via `node:sqlite` locally), evolved from `crossword.html`.

## Features

- **Crossword Player (`/` and `/p/:slug`)**:
  - Classic newspaper grid UI with circled squares, Check/Reveal (Letter, Word, Puzzle), Reset, keyboard navigation, and mobile touch keyboard.
  - Per-clue comment boxes, overall notes, solve timer, and checks/reveals tracking persisted locally in `localStorage`.
  - **Direct online feedback submission** to the backend database (plus classic `.txt` download).
  - Shareable puzzle URLs (`/p/<slug>`) with support for **unlisted, unguessable links** so only people you share the link with can find a puzzle.
- **Crossword Archive (`/archive`)**:
  - Public directory of all published, listed crosswords showing grid dimensions, clue counts, publish dates, and local in-progress solve status.
  - Unlisted playtests and private drafts remain hidden from the archive and puzzle dropdown.
- **Owner Portal & Visual Crossword Builder (`/owner`)**:
  - **Authentication & Allowlist**: Protected by an Owner Gmail allowlist (seeded from `OWNER_EMAILS` on startup), supporting **Sign in with Google** (Google Identity Services via `GOOGLE_CLIENT_ID`) and rate-limited local verification-code sign-in for development.
  - **Visual Crossword Builder**:
    - Create new puzzles or edit existing ones in-browser across `5×5`, `7×7`, `9×9`, `11×11`, `13×13`, `15×15`, and `21×21` grids.
    - Tools for typing letters (Across/Down), placing black squares (with optional 180° rotational symmetry), and toggling circled squares.
    - Live grid stats (black square percentage, Across/Down counts, unfilled cell count, and warnings for `<3`-letter words or isolated cells) paired with a synchronized Across/Down clue editor.
    - Import existing `.json` or legacy `.html`/`.htm` (`const PUZZLE = {...}`) files directly into the builder, or paste puzzle JSON manually.
    - Save as a **Private Draft** (allows blank `.` squares while constructing), publish as **Unlisted** (unguessable `/p/<slug>` link), or publish as **Public & Listed** (appears in `/archive` and the player dropdown).
  - **Puzzle & Link Management**: Toggle visibility (`Private` / `Public`), toggle archive listing (`Listed` / `Unlisted`), rotate unguessable share links (revoking old slugs), and delete puzzles.
  - **Feedback Review**: View submissions grouped by **Submission** or **Clue**, filter by puzzle/review status/search text, record private owner notes, and export `.txt` or `.json`.
  - **Co-owner Management**: Add or remove co-owners by Gmail address.
- **Built-in Security Hardening**:
  - Rejects hardcoded placeholder `SESSION_SECRET` values in production (auto-generates an ephemeral 256-bit secret if unset).
  - Disables dev verification-code login by default when `NODE_ENV=production` and locks out codes after 5 failed attempts.
  - Security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security` in production), Same-Origin CSRF checks on `/api` mutations, and IP rate limiting on auth and feedback endpoints.

## Local Development

**Prerequisites:** Node.js `>=22.5.0` (required for built-in `node:sqlite`).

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
4. Open `http://localhost:5173` to play, `http://localhost:5173/archive` for the archive, or `http://localhost:5173/owner` for the Owner Portal & Visual Builder.
   - When `DATABASE_URL` is blank, the app automatically stores data in local SQLite (`./data/crossword.db` by default).
   - When `DATABASE_URL` (and optionally `DATABASE_URL_UNPOOLED`) is set, the app connects to PostgreSQL/Neon—running startup schema DDL over the unpooled direct connection and runtime queries over the pooled connection, configured via `neon.ts` (`@neon/config` + `@neon/env`, with a 7-day TTL policy for new non-default Neon branches).

## Environment Variables

See [`.env.example`](.env.example) for defaults:

| Variable | Description |
| --- | --- |
| `PORT` | Express server port (default `3001`) |
| `SESSION_SECRET` | Cookie signing secret (required long random string in production) |
| `OWNER_EMAILS` | Comma-separated Gmail addresses seeded on startup |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 Web Client ID for Sign in with Google |
| `ALLOW_DEV_CODE_LOGIN` | Enable local verification-code login (`false` in production) |
| `DATABASE_URL` | Optional PostgreSQL / Neon pooled connection string |
| `DATABASE_URL_UNPOOLED` | Optional Neon direct connection string used for schema DDL |
| `DB_PATH` | Local SQLite file path when `DATABASE_URL` is blank (default `./data/crossword.db`) |

## How Render & Neon Are Used

### Render (Application Hosting)
Defined in [`render.yaml`](render.yaml), **Render** runs the full-stack application as a single Node.js 24 web service (`crossword-playtest`) on the Free plan:
- **Build & Start**: Render executes `npm ci && npm run build` (compiling `server/` TypeScript to `dist/` and bundling `client/` with Vite into `client/dist/`), then runs `npm start` (`node dist/server/index.js`).
- **Unified Serving**: In production, the Express server (`server/app.ts`) serves both the `/api/*` endpoints and the built React SPA static bundle from `client/dist/` with SPA fallback routing.
- **Health Checks & Security Defaults**: Render polls `/api/health` (which verifies database connectivity and returns `{ ok: true, db }`), sets `NODE_ENV=production` and `ALLOW_DEV_CODE_LOGIN=false`, auto-generates `SESSION_SECRET`, and injects `OWNER_EMAILS`, `GOOGLE_CLIENT_ID`, `DATABASE_URL`, and `DATABASE_URL_UNPOOLED`.

### Neon (Serverless Postgres Database)
Configured via [`neon.ts`](neon.ts), `server/config.ts`, and `server/db.ts`, **Neon** provides the hosted PostgreSQL persistence layer in production (while local development falls back automatically to built-in SQLite via `node:sqlite` when `DATABASE_URL` is blank):
- **Pooled vs. Direct Connections**:
  - `DATABASE_URL_UNPOOLED` (direct connection) is used at server startup for schema DDL (`CREATE TABLE IF NOT EXISTS` for `owners`, `puzzles`, `submissions`, `clue_comments`, and `login_codes`).
  - `DATABASE_URL` (pooled `-pooler` connection) is used for runtime application queries through a `pg.Pool` (up to 10 connections, SSL enabled for remote hosts).
- **Environment & Branch Policy (`neon.ts`)**: Uses `@neon/config` and `@neon/env` (`parseEnv`) to validate Neon environment variables and configure database branching (`auth: false`, default branch uses project defaults, and new non-default branches created via `neon checkout <name>` expire automatically after a `7d` TTL).

## Deployment

### Render Free + Neon Free Postgres (`render.yaml`)

1. **Create a free Postgres database on [Neon](https://neon.tech)**:
   - Sign in with GitHub → Create a project → Copy both your pooled (`DATABASE_URL`) and direct (`DATABASE_URL_UNPOOLED`) `postgresql://...` connection strings.
2. **Push your repo to GitHub** (`pedrov718/cross_word`).
3. **Deploy on [Render](https://render.com) using `render.yaml`**:
   - Click **New + → Blueprint** and select `pedrov718/cross_word`.
   - When prompted, set:
     - `DATABASE_URL` = your Neon pooled `postgresql://...` connection string
     - `DATABASE_URL_UNPOOLED` = your Neon direct `postgresql://...` connection string
     - `GOOGLE_CLIENT_ID` = your Google OAuth Web Client ID
   - Update `OWNER_EMAILS` in `render.yaml` or the Render dashboard to the owner Gmail address(es) that should have portal access.
4. **Authorize your Render URL in Google Cloud Console**:
   - Open Google Cloud Console → **APIs & Services → Credentials** → your OAuth 2.0 Web Client ID.
   - Add `https://<your-app>.onrender.com` under **Authorized JavaScript origins** and save.
5. **Test & Share**:
   - Open `https://<your-app>.onrender.com/owner` and sign in with an allowlisted Google account from `OWNER_EMAILS`.
   - Share `https://<your-app>.onrender.com/`, `/archive`, or an unlisted `/p/...` link with your playtesters.

### Docker (`Dockerfile`)

The repository includes a multi-stage `node:24-slim` [`Dockerfile`](Dockerfile) that compiles both the server and client bundles, runs as the non-root `node` user on port `3001`, checks `/api/health`, and defaults `DB_PATH=/data/crossword.db` if `DATABASE_URL` is not provided:

```bash
docker build -t crossword-playtest .
docker run -p 3001:3001 --env-file .env crossword-playtest
```

## Project Structure

- `client/` — React + TypeScript + Vite frontend (`CrosswordPlayer`, `PuzzleArchive`, `OwnerPortal`, `CrosswordBuilder`)
- `server/` — Express 5 API, auth, rate limiting, and dual SQLite/PostgreSQL database client
- `shared/` — Shared crossword grid compiler, validator, feedback formatter, types, and default puzzle
- `neon.ts` — `@neon/config` environment and branch policy configuration
- `render.yaml` & `Dockerfile` — Production deployment definitions

## Tests & Typecheck

```bash
npm run typecheck
npm run build
npm test
```
