# DockChat v2 decisions

A modular monolith: one Express + Socket.IO process, a React SPA, and code execution in the browser.

| Area | Decision | Why |
|---|---|---|
| TypeScript | The server runs on Node's type stripping | No server build step |
| Storage | One `Store` interface, MongoDB or JSON file | Runs with no setup; MongoDB for real use |
| Redis | Rate limiting only | Sessions and messages belong in the database |
| Passwords | `scrypt` from Node | No native dependency |
| Tokens | `jose` | The old `jsonwebtoken` chain fails on Node 26 |
| AI output | Delimited file blocks, not JSON | Streams as readable text |

Not included yet: Socket.IO Redis adapter, job queue, email, OAuth.
