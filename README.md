# DockChat

A shared workspace where a team chats, asks `@ai` to plan and write code, reviews the changes and runs the app in the browser.

## Tech stack

**Frontend (`web/`)**

| Technology | Used for |
|---|---|
| React 19 + TypeScript | User interface |
| Vite 8 | Dev server and build; proxies `/api` and `/socket.io` to the backend |
| Tailwind CSS 4 | Styling, with light and dark themes |
| React Router 7 | Landing, sign in, register, projects and workspace pages |
| Socket.IO client | Live chat and AI progress |
| CodeMirror | Code editor |
| WebRTC | Video calls, sent directly between browsers |
| WebContainers | Runs the project's Node.js code inside the browser |
| react-markdown, diff, lucide-react | Messages, change previews, icons |

**Backend (`server/`)**

| Technology | Used for |
|---|---|
| Node.js 24+ and TypeScript | Runtime; `.ts` files run directly, with no build step |
| Express 5 | REST API |
| Socket.IO 4 | Real-time events |
| Zod | Validating requests, socket payloads and environment variables |
| jose (JWT) and Node `scrypt` | Access tokens and password hashing |
| Helmet | Security headers |
| Google Gemini (`@google/genai`) | The AI model |
| acorn | Syntax-checking the code the AI writes |
| Vitest | Tests |

`shared/contract.ts` holds the types that both sides use.

**Database**

| Store | When it is used | Holds |
|---|---|---|
| JSON file (`server/.data/store.json`) | Default, when `MONGODB_URI` is empty | All data, for local use |
| MongoDB with Mongoose 9 | When `MONGODB_URI` is set | All data |
| Redis with ioredis | When `REDIS_URL` is set | Rate-limit counters only; otherwise kept in memory |

Both data stores implement one `Store` interface (`server/src/store/types.ts`), so the rest of the code does not know which is active. MongoDB and Redis have been tested end to end against MongoDB Atlas and Upstash. `GET /api/health` shows what is in use.

MongoDB collections:

| Collection | Main fields | Indexes |
|---|---|---|
| `users` | email, name, passwordHash | unique email |
| `sessions` | userId, tokenHash, previousHash, expiresAt | expired sessions are removed automatically |
| `projects` | name, ownerId, members (userId, role), seq | unique ownerId + name; member lookup |
| `messages` | projectId, seq, senderId, clientId, text, proposal | unique projectId + seq, and projectId + senderId + clientId |
| `files` | projectId, path, content, version | unique projectId + path |

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React app]
        WC[WebContainer runs the project]
        UI --> WC
    end
    subgraph Server[Node.js server]
        API[Express REST API]
        RT[Socket.IO]
        AG[AI agent]
        ST[Store]
    end
    UI -- HTTP and JSON --> API
    UI <-- WebSocket --> RT
    API --> ST
    RT --> ST
    RT --> AG
    ST --> DB[(MongoDB or JSON file)]
    API --> RL[(Redis or memory)]
    RT --> RL
    AG --> G[Gemini API]
```

The browser talks to a single origin. In development Vite forwards API calls to port 4000; with `npm start` the server also serves the built web app.

## Request flow

### Every REST request

1. Helmet adds security headers.
2. The body (limit 256 KB) and cookies are parsed.
3. A request ID is assigned; the request is logged when it finishes.
4. `requireAuth` checks the access token and that its session still exists (all `/api/projects` routes).
5. `authorize` checks membership and role. Non-members get `404`.
6. Zod validates the input.
7. The store reads or writes. Changes are announced to the project over Socket.IO.
8. The error handler returns `{ "error": "..." }` without leaking internals.

### Sign in

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Server
    participant D as Database
    B->>S: POST /api/auth/login
    S->>S: rate limit
    S->>D: find user and check scrypt hash
    S->>D: create session with a token hash
    S-->>B: access token (15 min) and refresh cookie (14 days)
    Note over B: the access token stays in memory only
    B->>S: POST /api/auth/refresh after expiry or reload
    S->>D: compare hash and rotate the token
    S-->>B: new access token and cookie
```

The refresh cookie is `httpOnly` and `SameSite=Strict`. If an old refresh token is replayed, the session is deleted.

**Google and GitHub:** the server sends the browser to the provider with a random `state` and a PKCE challenge, kept in a short-lived cookie. On return it checks `state`, exchanges the code, and accepts only an email the provider has verified. It then starts the same session as a password sign-in. An email that already belongs to another account is never linked automatically, because whoever registered it first could otherwise take over the account.

### Sending a chat message

```mermaid
sequenceDiagram
    participant A as Sender
    participant S as Socket.IO
    participant D as Database
    participant O as Other members
    A->>S: message:send (projectId, clientId, text)
    S->>S: check session, validate, rate limit, check role
    S->>D: save with the next sequence number
    S->>O: message:new
    S-->>A: acknowledgement with the saved message
```

- Sending the same `clientId` twice saves one message, so retrying is safe.
- After a reconnect, the browser sends `project:join` with the last sequence number it saw and receives what it missed.

### Asking the AI

```mermaid
sequenceDiagram
    participant M as Members
    participant S as Server
    participant A as Agent
    participant G as Gemini
    M->>S: message:send with @ai
    S->>M: ai:start
    S->>A: run (one per project)
    A->>G: chat, members, files and request
    alt question or small change
        G-->>A: answer, sometimes with files
    else bigger job
        G-->>A: plan of 2 to 5 steps
        loop each step
            A->>M: ai:progress (checklist)
            A->>G: carry out this step
            G-->>A: files
        end
        A->>A: check syntax, imports and package.json
        A->>G: review and fix
        G-->>A: fixes and summary
    end
    A-->>S: final text and proposed files
    S->>M: message:new, then ai:end
```

- Reply text streams to the project as `ai:chunk` while the agent works.
- The agent sees up to the last 100 messages, member names and roles (not emails) and the project files.
- It writes to a staging copy. Nothing is saved until a person accepts.
- A model that is busy, or sends nothing within 25 seconds, is replaced by the fallback model. If both are busy, the step is retried.
- The agent can propose deleting files. A run that stops early never proposes deletions.
- Its checks cover what usually breaks **Run**: missing files or packages, syntax errors, and a `start` script that needs an earlier build.
- If Run fails anyway, **Fix with AI** sends the terminal output back to the agent.
- A run can be stopped from the chat and times out after 10 minutes.

### Video calls

```mermaid
sequenceDiagram
    participant N as New person
    participant S as Socket.IO
    participant P as Person in the call
    N->>S: call:join
    S->>S: check membership and the limit of 6
    S->>P: call:peers (who is in the call)
    S-->>N: people in the call and ICE servers
    N->>S: call:signal (offer)
    S->>P: call:signal (offer)
    P->>S: call:signal (answer)
    S->>N: call:signal (answer)
    Note over N,P: network candidates are exchanged the same way
    N->>P: audio and video, directly and encrypted
```

- Every member of a project can join its call, including viewers. Nothing is recorded or stored.
- The server only passes connection details, and only between people in the same call.
- Microphone, camera and shared screen are swapped without reconnecting.

### Accepting changes and running the app

1. **Accept** calls `POST /api/projects/:id/proposals/:messageId/accept`.
2. The server answers `409` if a file changed since the AI replied, or if the suggestion was already handled.
3. Files are saved with a new version number and `files:changed` is sent to everyone.
4. **Run** mounts the files in a WebContainer, runs `npm install` and `npm run start`, and shows the app in the preview. Project code never runs on the server.

## API reference

All routes start with `/api`.

| Method and path | Purpose | Who |
|---|---|---|
| `GET /health` | Status and active services | anyone |
| `POST /auth/register`, `POST /auth/login` | Create an account, sign in | anyone |
| `GET /auth/providers` | Sign-in options that are set up | anyone |
| `GET /auth/oauth/:provider`, `GET /auth/oauth/:provider/callback` | Sign in with Google or GitHub | anyone |
| `POST /auth/refresh`, `POST /auth/logout` | Renew or end a session | refresh cookie |
| `GET /projects`, `POST /projects` | List or create projects | signed in |
| `GET /projects/:id` | Details and members | viewer |
| `DELETE /projects/:id` | Delete a project | owner |
| `PUT /projects/:id/members` | Add a member or change a role | owner |
| `DELETE /projects/:id/members/:userId` | Remove a member, or leave | owner, or yourself |
| `GET /projects/:id/messages` | Older messages | viewer |
| `GET /projects/:id/files` | List files | viewer |
| `PUT /projects/:id/files`, `DELETE /projects/:id/files` | Save or delete a file | editor |
| `POST /projects/:id/proposals/:messageId/accept` or `/discard` | Handle AI changes | editor |

| Socket events from the browser | Socket events from the server |
|---|---|
| `project:join`, `message:send`, `ai:cancel`, `call:join`, `call:leave`, `call:state`, `call:signal` | `message:new`, `message:update`, `files:changed`, `members:changed`, `ai:start`, `ai:progress`, `ai:chunk`, `ai:end`, `call:peers`, `call:signal` |

## Folder layout

```
server/src/    app, auth, projects, realtime, calls, agent, ai, limiter, config, store/
server/test/   tests
web/src/       pages/, workspace/, components/, lib/
shared/        types used by both
docs/          design decisions
Dock Chat/     the original college version
```

## Run locally

Requires Node.js 24 or later.

```sh
npm install
npm run dev
```

Open http://localhost:5173. No keys are needed: data is kept in the JSON file and the AI is a mock.

## Use real services

Copy `server/.env.example` to `server/.env`, fill in what you have and restart. Each setting is independent.

| Variable | Effect |
|---|---|
| `MONGODB_URI` | Store data in MongoDB. Local JSON data is not migrated |
| `REDIS_URL` | Keep rate limits in Redis |
| `GEMINI_API_KEY` | Use Gemini. Chat and project files are sent to Google |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | Choose the models |
| `ICE_SERVERS` | STUN/TURN servers for calls, as a JSON list. Defaults to Cloudflare's free STUN |
| `TURN_CREDENTIALS_URL` | A URL that returns TURN servers with logins, such as Metered's `https://APP.metered.live/api/v1/turn/credentials?apiKey=KEY`. Needed when people on strict networks (offices, some mobile carriers) can't connect directly. The server fetches it, caches it for 10 minutes and gives it only to people joining a call |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Show the Google and GitHub sign-in buttons |
| `PUBLIC_URL` | Address of the app, used for the sign-in callbacks |
| `JWT_SECRET` | Required in production (32+ characters) |

`.env` is ignored by Git. Never commit keys.

## Commands

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type-check server and web |
| `npm test` | Server tests |
| `npm run build` | Build the web app |
| `npm start` | Serve API and built app on one port. For production set `NODE_ENV=production`, `JWT_SECRET` and `HOST` |

## Deploy

The server needs a host that keeps one Node.js process running, because chat, AI runs and calls use live connections. On Render, create a web service with:

| Setting | Value |
|---|---|
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Environment | `NODE_ENV=production`, `HOST=0.0.0.0`, `NODE_VERSION`, `TRUST_PROXY=3`, `JWT_SECRET`, `MONGODB_URI`, `REDIS_URL`, `GEMINI_API_KEY` |

Run one instance only. MongoDB Atlas must allow connections from the host.

See `docs/PLAN.md` for design decisions.

## Limits

- One server instance: AI runs, calls and Socket.IO rooms are in process memory.
- Calls hold up to 6 people, because each browser sends its video to every other one. Screen sharing has no computer sound.
- Browsers allow the camera only on localhost or HTTPS.
- The AI checks its code but does not run it.
- WebContainers need a supported browser and network access to StackBlitz. Commercial production use needs a licence.
- No password reset or email verification for password accounts.
