# Crossword Playtest Web App

A modernized full-stack crossword playtesting web app built with **React + Vite + TypeScript** and **Express + SQLite (`node:sqlite`)**, converted from `crossword.html`.

## Features

- **Crossword Player (`/` and `/p/:slug`)**:
  - Preserves the classic newspaper UI, circled squares, Check/Reveal (Letter/Word/Puzzle), Reset, keyboard navigation, and mobile touch keyboard.
  - Per-clue comment boxes + overall notes + solve timer, checks/reveals tracking.
  - **Direct online feedback submission** to the backend database (plus classic `.txt` download).
  - Shareable puzzle URLs (`/p/<slug>`) with one-click copy link.
- **Dedicated Owner Feedback Portal (`/owner`)**:
  - Protected by **Owner Gmail allowlist** (seeded with `pedrov718@gmail.com`).
  - Supports **Sign in with Google** (via Google Identity Services when `GOOGLE_CLIENT_ID` is configured) and local verification-code sign-in for development.
  - Review submissions grouped by **Submission** or **Clue**, filter by puzzle/review status, add private owner notes, and export `.txt` or `.json`.
  - Import new crossword JSON puzzles and generate shareable links.
  - Add or remove co-owners via their Gmail address.

## Local Development

1. Copy `.env.example` to `.env` (already pre-created for local dev with `OWNER_EMAILS=pedrov718@gmail.com`):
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
4. Open `http://localhost:5173` to play the crossword, or `http://localhost:5173/owner` for the Owner Feedback Portal.
   - In local dev (when `GOOGLE_CLIENT_ID` is blank), entering an allowlisted owner Gmail prints a 6-digit one-time verification code to the API terminal.

## Enabling Production Google Sign-In (Gmail Owner Auth)

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an **OAuth 2.0 Client ID** (Web application).
2. Add your local and production origins to **Authorized JavaScript origins** (e.g. `http://localhost:5173`, `http://localhost:3001`, `https://your-domain.com`).
3. Set in `.env`:
   ```env
   GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   ALLOW_DEV_CODE_LOGIN=false
   SESSION_SECRET=a-long-random-production-secret
   OWNER_EMAILS=pedrov718@gmail.com
   ```
4. Build and start production server:
   ```bash
   npm run build
   npm start
   ```

## Tests & Typecheck

```bash
npm run typecheck
npm run build
npm test
```
