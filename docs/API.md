# UI-independent API contract

Base URL: http://127.0.0.1:8787. All request/response bodies are JSON. API errors use {error:{code,message}} and may contain invalid field names. Every mutating request body uses application/json, max 16 KiB. Unexpected object fields are rejected.

All endpoints except health, catalog and learner creation require Authorization: Bearer <local-token>. Do not log or publish tokens. The local frontend wrapper is src/client/api.ts; it contains no UI/UX decisions.

| Method | Route | Request / behavior |
|---|---|---|
| GET | /api/health | Actual enabled modes, version and disabled billing |
| GET | /api/catalog | Current contentVersion, draft review status, semantic scene, lexicon, mission/task prompts |
| POST | /api/learners | {displayName}; returns profile, one-time token and expiry |
| GET | /api/me | Current learner profile |
| GET | /api/attempts | Own saved attempts and next task |
| POST | /api/attempts | {eventId,missionId,contentVersion}; starts once |
| GET | /api/attempts/:id | Own attempt, status and nextTask |
| POST | /api/attempts/:id/answer | {eventId,taskId,answer}; canonical bounded validation |
| POST | /api/attempts/:id/hint | {eventId,taskId}; records assistance before revealing hint |
| GET | /api/progress | Actual completion/evidence/review counts; no official language level |
| GET | /api/review/due | Own due cards with prompt and dueAt |
| POST | /api/review | {eventId,cardId,answer}; evaluates recall and schedules through FSRS |
| GET | /api/tutor/availability | Configured state, local-only mode and realInferenceVerified=false |
| POST | /api/tutor/jobs | {eventId,sceneId:"home",message}; 202 queued or explicit unavailable |
| GET | /api/tutor/jobs/:id | Own job state/result/error |
| GET | /api/export | Own progress export, excluding token/hash/receipts |
| DELETE | /api/me | Requires X-Confirm-Delete: delete-my-data; deletes rows and revokes session |

eventId must contain 8–100 ASCII letters/digits/underscores/hyphens. Reuse an ID only to retry the same operation with the same input. A conflict returns 409. Generate a new UUID for a new intentional action. Retried requests return the original result, so fetch the attempt afterward if newer actions may have happened.

## First complete learning flow

1. POST /api/learners with a synthetic displayName; retain the returned token privately.
2. GET /api/catalog and read contentVersion.
3. POST /api/attempts with missionId=home-discovery, contentVersion from catalog and a new eventId.
4. Read nextTask. Submit taskId=find-table and answer=tisch to the attempt's answer route.
5. Submit recall-cup with answer=die Tasse, then recall-shelf with answer=das Regal, each with a new eventId. A prior hint or incorrect answer changes subsequent success to assisted evidence.
6. Confirm status=completed and nextTask=null. GET /api/progress to read recorded results.
7. GET /api/review/due. Review cardId=tisch with answer=der Tisch and a new eventId. The next dueAt comes from the actual pinned scheduler.
8. Restart the backend with the same database and token; the attempts and card state remain.

Answer normalization permits case, whitespace, NFC equivalence and trailing .!? punctuation. It does not remove umlauts, approximate arbitrary spelling, grade free German or accept every valid paraphrase. Task feedback and catalog explicitly describe the bounded exercise. Recognition, spatial selection and independent production remain distinct.

## Spatial integration

For mission home-placement, place-cup accepts semantic answer cup-on-table. The second task accepts auf dem Tisch as a location phrase. The renderer must not decide grammar validity or mark a mission complete independently. The content is a draft A2 extension; the beginner route is separate.

## Tutor integration

The default has no model configured. Submission returns 503 AI_NOT_CONFIGURED. With an explicitly configured local server, queued/running/completed/failed are real persisted states. The server processes one turn at a time; it does not stream voice or guarantee response time. Results contain plain text; render them as text, never as trusted HTML. Do not treat tutor output as mission completion, confirmed grammar feedback or a language certification.

realInferenceVerified remains false in this milestone even if an endpoint is configured: configuration and successful contract tests do not establish qualified model evaluation. The local server's availability does not establish a remote connection to the founder's PC.

## Deployment boundary

These are local development contracts. Production Firebase identity, cloud data rules, an outbound private worker and a tested zero-billing hosting target are not configured here. Do not replace the local session system with open cloud rules or put a model key in frontend code to make integration easier.
