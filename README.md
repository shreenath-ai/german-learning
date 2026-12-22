# DeutschVerse engineering foundation

Milestone 1 · 22 December 2026 · Backend and learning logic only

Codex implements engineering. UI/UX is excluded. No cloud accounts, billing, subscriptions, paid APIs or public deployment have been activated. Prices and plan contents are undecided.

## Working now

- Local HTTP API with real SQLite persistence and owner-scoped records.
- Expiring development bearer sessions; only token hashes are stored.
- One semantic home scene, six noun entries and three small draft missions.
- Sequential task validation, hints, retries and independent/assisted evidence.
- Replay-safe event handling; conflicting event reuse is rejected.
- Actual established FSRS-7 scheduling through pinned ts-fsrs 6.0.1.
- Personal progress, export and account/data deletion.
- Bounded local tutor queue and loopback-only llama.cpp-compatible connector.
- A headless frontend API client, with no UI components or styling.

The tutor connector is implemented and tested with explicit stand-ins. **No actual model inference, German tutoring quality or remote PC connection has been verified.** Without a configured model the API returns AI_NOT_CONFIGURED rather than fake dialogue. The three missions are deterministic learning exercises, not AI conversations.

## Run on your machine

Requires Node.js 24 or later and npm. From this directory:

```sh
npm ci
npm run build
npm test
npm start
```

Open http://127.0.0.1:8787/api/health to see the JSON health response. There is deliberately no visual app yet. Stop with Ctrl+C. The server binds to 127.0.0.1; do not make this development build publicly reachable.

Default database: .local/deutschverse.sqlite. It persists across restarts. SQLite is the local development adapter; it has not replaced the planned cloud-auth/database design. Do not place SQLite on ephemeral serverless storage and call it durable hosted storage.

Optional configuration: copy .env.example to .env and edit privately. npm start and npm run dev load .env if it exists. Do not commit .env or distribute a database containing real learner records. Use only synthetic data in this milestone.

The local model URL is a base URL such as http://127.0.0.1:8081/v1. The adapter appends /chat/completions, rejects remote providers and redirects, bounds response size and times out after 20 seconds. Name the exact verified served model. Never assume a model file is an API service or that a key makes localhost reachable to remote users. Do not interrupt Claude's Writing Labs processes.

## Integrating separate UI/UX work

Use src/client/api.ts or the HTTP contracts in docs/API.md. The server accepts browser origins only when explicitly listed in DEUTSCHVERSE_ALLOWED_ORIGINS. Native HTTP development clients do not need a browser origin. No wildcard CORS is enabled.

The scene manifest contains semantic object and anchor identifiers only; the UI/UX team owns layout, camera, geometry, animation and presentation. Both 3D and accessible controls should submit the same task answers.

## Current limits

This is a local engineering milestone, not the public beta. Development signup is not production identity management: sessions cannot be recovered after losing the returned token. Cloud sign-in/sync, browser offline storage, cloud queue rules, recovery/retention operations, real audio and rendering remain to implement or integrate. German material requires qualified review. There is no certified CEFR score.

The in-process model worker assumes exactly one API process. It is not a distributed queue. Tutor timeouts/failures are reported honestly, with no paid fallback and no automatic mastery awards. The API admits at most 100 synthetic learner accounts, 120 requests per IP/minute, one active tutor turn per learner, 12 successful/pending turns per UTC day and 10 queued/running turns globally. These are engineering limits, not approved commercial allowances.

Delete removes application rows and invalidates the session. It does not claim forensic disk sanitization or erase independently copied backups. This milestone has no automatic retention cleanup yet; keep synthetic data only. Local filesystem protection and host backups remain operator responsibilities.

## Verification

npm run check validates strict TypeScript. npm test runs real local HTTP and SQLite integration tests plus clearly labeled model-transport stand-ins. npm run build produces dist/. Tests cover restart persistence, isolation, replay, task order, review scheduling, origin/host checks, malformed input, export/deletion and tutor failure handling. See docs/STATUS.md for actual evidence.
