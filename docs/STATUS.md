# Engineering status

22 December 2026 · Milestone 1

## Latest authoritative decisions

- User authorized Codex to resume engineering after the pause.
- UI/UX stays separate; no visual frontend, design system or 3D artwork was created.
- Google AI Studio is no longer the engineering execution owner.
- All pricing, Basic/Pro definitions and usage allowances are exploratory. Earlier blueprint statements calling €5/60 minutes confirmed are superseded. No commercial entitlements are implemented.
- New spending remains €0. No live cloud account, remote inference, paid service or billing was configured.

## Implemented and tested

Local API, SQLite storage, hashed expiring development sessions, three draft missions, semantic scene data, sequential answer validation, assisted/independent evidence, idempotent event receipts, actual FSRS-7 scheduling, progress/export/deletion, headless integration client and bounded local tutor jobs.

Checks completed in this workspace:

- Strict TypeScript check passed.
- TypeScript compilation passed.
- 25 automated tests passed: actual local HTTP plus SQLite and explicit model stand-ins.
- Restart persistence, token expiry, two-learner data separation and deletion tested.
- Compiled-code smoke passed: actual local HTTP signup, full discovery mission, FSRS review and cleanup using dist/ modules.
- Actual foundation-model inference: not tested; no model is connected.
- Public/cloud hosting: not provisioned or tested.

## Important implementation decisions

SQLite is a local persistence adapter to deliver verifiable engineering behavior without cloud credentials or spending. It does not imply SQLite persistence on Cloud Run, nor does it override the planned managed production-auth design. Server listens on loopback and rejects nonlocal host headers.

ts-fsrs 6.0.1 is pinned; card state includes its scheduler version. Unexpected scheduler versions are blocked until an explicit migration. No custom memory model or CEFR mastery formula was introduced.

The first test invocation encountered a sandbox restriction on the tsx command-line IPC pipe. Test/dev commands now use Node's --import tsx path; the actual HTTP tests run normally. A host-header test was corrected to use node:http because fetch manages its own Host header.

A separate cross-command Python health probe could not connect to the temporary listener. The compiled smoke was therefore run with an ephemeral loopback listener and HTTP client inside the same Node execution; it passed. No public or externally reachable listener is claimed. The temporary server was stopped after verification.

## Next engineering work

1. Integrate the separate UI/UX output through the documented API, without inventing its layout.
2. Verify a separate actual local model endpoint and German quality without touching Claude's Writing Labs work.
3. Implement/test production identity, cloud ownership rules and outbound worker only after the actual no-billing target is known.
4. Add account recovery, offline browser sync, retention/cleanup, operator recovery and bounded model evaluation.
5. Obtain German review and run an actual cross-device pilot before a public beta.

This milestone is a working local backend foundation, not a finished learner-facing product or a launch-ready hosted beta.
