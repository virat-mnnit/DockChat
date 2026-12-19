# DockChat

A shared project workspace: chat with collaborators, ask `@ai` for Node.js files, edit them and run them
in the browser with WebContainers. The app lives in `Dock Chat/`.

> **Not safe to deploy.** Known authorization and stability bugs are recorded in
> `Dock Chat/backend/test/known-bugs.test.ts`. Run it only on your own machine.

## Run locally (no external services or keys)

Requires Node.js (tested on 26.8.1) and Git. From `Dock Chat/`:

```sh
npm ci --prefix backend
npm ci --prefix frontend
```

Copy `frontend/.env.example` to `frontend/.env` (only if you have no `.env` there already), then use two terminals:

```sh
npm run dev:backend    # port 3000, in-memory database and Redis, mock AI
npm run dev:frontend   # http://localhost:5173
```

All data is lost when the backend stops. The mock AI returns files when the prompt mentions "server" or
"express". `__fail__` and `__invalid__` in a prompt simulate AI errors.

The backend listens on all network interfaces, so block it in the firewall on shared networks.

## Checks

| Command | Current result |
|---|---|
| `npm run typecheck` | Passes (only `.ts` files are type-checked so far) |
| `npm test` | Passes: smoke test and known-bug tests |
| `npm run check:case` | Passes |
| `npm run build` | Passes on Windows; not yet verified on Linux |
| `npm run lint` | Fails on existing code. Run `npm --prefix backend run lint` and `npm --prefix frontend run lint` separately |

## Known limits of local mode

- `npm start` in `backend/` **does not run on Node 25 or later**: a dependency of `jsonwebtoken` uses the
  removed `SlowBuffer`. Local mode and tests load a shim (`backend/dev/node26-shim.ts`).
- The in-memory database is not MongoDB. Query, index and concurrency behaviour is unverified until M4.
