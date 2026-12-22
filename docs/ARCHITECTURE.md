# Current implementation boundaries

```mermaid
flowchart TD
  C["Separate frontend or API client"] --> A["Loopback Node HTTP API"]
  A --> L["Mission and review domain"]
  L --> S["Local SQLite adapter"]
  L --> F["Pinned FSRS scheduler"]
  A --> Q["Local tutor jobs"]
  Q --> S
  Q --> M["Optional loopback model"]
```

Only engineering contracts exist for the frontend. No UI, 3D geometry, camera controls or artwork is included. The content manifest exposes semantic identifiers suitable for both visual and accessible controls.

Database schema version 1 uses learners, records and receipts. records and receipts are foreign-key owned by a learner and cascade on account deletion. Each learning mutation and its idempotency receipt commit in a single transaction. Foreign attempt/job lookups deliberately return not found. Export excludes authentication hashes and receipt internals.

The schema is a local development implementation, not a distributed cloud database. Node's SQLite module stores real data on the machine running the process. A cloud adapter, production identity, browser offline synchronization and distributed worker require their own configuration and tests. They have not been fabricated to fill missing credentials.

Memory scheduling uses the established ts-fsrs package; no model parameters were trained on user data. The scheduler version travels with card state. Both text mistakes and help affect task evidence, while only explicit review responses update memory. Model replies cannot mark a task completed or update a learner's FSRS cards.

Model calls are absent by default. LocalModel accepts only explicit HTTP loopback URLs, rejects redirects, bounds response size and uses a timeout. It has no hosted provider, paid fallback or automatic download. The queue is single-process only, bounded by active and daily request limits. Restarted in-flight jobs fail explicitly instead of pretending they completed.

Sources for implementation dependencies are their installed package documentation and licenses. The dependency lockfile records exact resolved versions. ts-fsrs and zod are third-party dependencies, not DeutschVerse-authored algorithms. See README.md for checks and limitations.
