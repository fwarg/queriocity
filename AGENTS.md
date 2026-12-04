# Queriocity: agent notes

Self-hosted, LLM-powered **research assistant web app** (not a game). It answers questions with
citations, using an OpenAI-compatible LLM, a private SearXNG instance and a local SQLite library of
chats, documents and notes. Everything is served by a single Bun process.

## Stack

- Runtime: Bun (TypeScript throughout).
- Server: Hono, Drizzle ORM, SQLite + `sqlite-vec` (vector search). Entry: `src/server/index.ts`.
- Client: React 19, built with Vite (`vite.config.ts`, `src/client/`).
- Shared code (citations, tags, i18n, settings) lives in `src/shared/`.

## Layout

- `src/server/routes/`: HTTP API (chat, files, history, spaces, memories, monitors, admin, auth).
- `src/server/lib/`: core logic.
  - Research pipeline: `researcher.ts`, `researcher-stream.ts`, `chat-executor.ts`, `answer.ts`, `reformulate.ts`.
  - Retrieval: `search/`, `embeddings.ts`, `reranker.ts`, `chunker.ts`, `chat-indexer.ts`, `fetch-url.ts`.
  - LLM access and metering: `llm.ts`, `llm-metering.ts`, `llm-usage.ts`.
  - Memory: `memory*`.
  - Data-exfiltration protection: `egress-guard.ts`, space locks.
  - Database and migrations: `db.ts`, `migrations.ts`.
- `src/client/src/`: React app (`components/`, `hooks/`, `lib/`).
- `scripts/`: one-off tools (research eval, DB migration, Claude import).
- Tests are colocated as `*.test.ts` next to the code they test.

## Commands

- `bun run dev` starts the server. `bun run dev:client` starts the Vite dev client. `bun run start` runs both.
- `bun run check` runs the typecheck, lint and tests (`typecheck`, `lint` and `test` are also separate scripts).

## Docs

- `README.md`: user guide, installation and the full environment-variable reference.
- `configuration.md`: retrieval tuning (embeddings, reranker, thresholds).
- `development.md`: design notes and plans; each section states its own status.
- `perftest.md`: LLM prompt-capacity/latency tests (not app profiling).
- `answer-feedback.md`: answer feedback and the research eval tooling (experimental).

## Conventions

- Configuration comes from env vars (see README) plus `app_settings` in the DB (editable in Admin).
- Run `bun run check` before considering a change done.
