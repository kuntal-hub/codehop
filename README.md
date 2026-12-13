# CodeShare

Instant text/code sharing rooms: chat plus shared editor tabs. Nothing is stored. See
[SPEC.md](SPEC.md) for the full specification.

## Local development

Requirements: Node 22+, pnpm 10.

```sh
pnpm install
pnpm dev          # server on :8787, web on :5173
```

Open http://localhost:5173.

| Command                     | What it does                                  |
| --------------------------- | --------------------------------------------- |
| `pnpm typecheck`            | TypeScript (strict) across all packages       |
| `pnpm lint` / `pnpm format` | ESLint / Prettier                             |
| `pnpm test`                 | Unit + server integration tests (Vitest)      |
| `pnpm test:e2e`             | Playwright E2E (starts server and web itself) |
| `pnpm build`                | Production builds (`apps/*/dist`)             |

Environment variables are documented in `apps/server/.env.example` and `apps/web/.env.example`.
Deployment instructions arrive in phase 7.

## Layout

```
apps/web         Vite + React SPA
apps/server      Node HTTP + WebSocket server (all state in memory)
packages/shared  Zod protocol, constants, room-code utils
e2e/             Playwright tests
```
