# DockChat

A shared workspace where a team chats, asks `@ai` for code, reviews the changes and runs the app in the browser.

**Stack:** React, TypeScript, Vite, Tailwind, CodeMirror, WebContainers · Node, Express, Socket.IO, MongoDB, Redis · Gemini

The code is in `server/`, `web/` and `shared/`. `Dock Chat/` holds the original college version.

## Run locally

Requires Node.js 24 or later.

```sh
npm install
npm run dev
```

Open http://localhost:5173. No keys are needed: data is kept in `server/.data/store.json` and the AI is a mock.

## Use real services

Copy `server/.env.example` to `server/.env`, fill in what you have and restart. Each setting is independent.

| Variable | Effect |
|---|---|
| `MONGODB_URI` | Store data in MongoDB. Local JSON data is not migrated |
| `REDIS_URL` | Keep rate limits in Redis |
| `GEMINI_API_KEY` | Use Gemini. Chat and project files are sent to Google |

`.env` is ignored by Git. Never commit keys.

## Commands

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type-check server and web |
| `npm test` | Server integration tests |
| `npm run build` | Build the web app |
| `npm start` | Serve API and built app on one port. For production set `NODE_ENV=production`, `JWT_SECRET` and `HOST` |

## How it works

```
browser (React + WebContainer) ── REST + Socket.IO, same origin ──> Express
                                                                     ├── auth, projects, files, AI
                                                                     ├── Store: MongoDB | JSON file
                                                                     └── rate limits: Redis | memory
```

- **Auth:** 15-minute access token held in memory, rotating refresh token in an httpOnly SameSite=Strict cookie, reuse detection.
- **Authorization:** owner, editor and viewer roles, checked on every request and socket event.
- **Messaging:** saved before acknowledgement, numbered per project, safe to retry, missed messages replayed on reconnect.
- **AI agent:** `@ai` sees the chat, members and files. Big requests are planned, built step by step, checked for broken references and syntax errors, then fixed. File changes are suggestions that a person accepts, with a diff and a stale-version check.
- **Files:** versioned, so concurrent edits are rejected rather than overwritten.

See `docs/PLAN.md` for decisions.

## Limits

- One server instance: AI runs and Socket.IO rooms are in process memory.
- WebContainers need a supported browser and network access to StackBlitz. Commercial production use needs a licence.
- No password reset or email verification.
