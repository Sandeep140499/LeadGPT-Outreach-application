# Verification for this update

Automated checks completed on the development host:

- Backend production TypeScript build and strict source/test type-check.
- 99 unit and HTTP tests covering authentication, OAuth, CSV, templates, campaign revisions, mailbox selection, claims/retries/quota behavior, HMAC verification over raw/gzip bytes, reply matching, classification, setup registration, header lookup identity checks and Docker env generation.
- 21 real-Mongo integration tests: 11 sending/recovery cases and 10 reply/idempotency/cancellation/enrichment/review cases. These ran against a disposable **MongoDB 7.0.14** process; the host could not start MongoDB 8 due to its CPU topology restrictions. Run `npm run test:integration` against the target MongoDB 8 installation as well.
- Frontend production build and Oxlint check of `src` and `vite.config.ts` using the original Vite project configuration.
- Browser integration with separate API and polling-worker processes plus MongoDB. It exercised login, authenticated inbox/dashboard, the public challenge, four signed fixture replies, immediate cancellation, duplicate delivery, all four classifications, separated real-fixture/simulated counts, refresh persistence, session expiry, safe rendering, and desktop/mobile layouts at 1440px and 390px widths.
- Docker Compose YAML/service dependencies, raw environment options, health-check structure and build-context paths inspected and parsed.

Important limits:

- Browser send results used a mocked provider in a disposable fixture database. No Nylas account was contacted and no actual emails were sent by those tests.
- No Docker executable/daemon is available on the development host, so Docker images and runtime networking were **not built/run here**. Validate using the included `config --quiet`, `up --build` and `ps` commands on the target machine.
- A real Nylas OAuth/send/reply through the user's public HTTPS tunnel and subsequent follow-up cancellation must be verified on the configured account. Use `DEMO_CHECKLIST.md` to record that evidence.
