# LeadGPT Outreach

A single-operator outreach app with Nylas mailbox OAuth, CSV prospects, personalized sequences, a MongoDB-backed polling worker, signed reply webhooks, automatic cancellation, reply classification and an inbox/dashboard.

## Run locally

Requires Node.js 24+, npm, MongoDB 8 and a Nylas application in the selected region. This project uses React/TypeScript/Vite in `frontend` and Express/TypeScript/Mongoose in `backend`. Keep the Vite-generated package files and TypeScript configs in `frontend` when applying an incremental update.

1. Start Mongo with your existing Compose file. For a fresh clone without existing data: `docker compose -f compose.mongo.example.yaml up -d mongo`.
2. In `backend`, run `npm ci`, copy `.env.example` to `.env`, then `npm run setup:auth`. Save the generated password privately. Existing installations keep their `.env` and login.
3. Set `MONGODB_URI`, `FRONTEND_URL`, Nylas client ID/key/region and redirect URL in `.env`. US uses `https://api.us.nylas.com`. Register `http://localhost:4000/api/mailboxes/nylas/callback` as a Web OAuth callback in Nylas for the local setup. The callback and frontend must share a hostname.
4. Run `npm run setup:worker`, `npm run build`, then `npm run dev` in the first backend terminal. Run `npm run worker` in another. Dry run is the default.
5. In `frontend`, run `npm ci` and `npm run dev`. Open http://localhost:5173, sign in, connect a mailbox, create a sequence, import controlled recipients, preview, and start a dry run.
6. Expose the API through a public HTTPS tunnel and run `npm run setup:webhooks` from `backend`. Restart API and worker after setup.
7. To test real delivery, explicitly enable live mode with `npm run setup:worker -- --live`, restart API/worker, and create a new campaign. A signed webhook secret must be configured before live activation. An installed secret alone does not prove end-to-end delivery: reply to a real email and inspect the inbox.

See `INSTALL_UPDATE.md` for exact Windows commands, tunnel setup, existing-project installation and Docker instructions. See `DEMO_CHECKLIST.md` for the acceptance demo.

## Data and process boundaries

| Component | Responsibility |
| --- | --- |
| React frontend | Operator login, mailbox connection, editable drafts, CSV results, previews, activation, job history, inbox and totals |
| Express API | Session/origin checks, OAuth callback, campaign validation, activation and signed webhook intake |
| Polling worker | Atomic Mongo job claims, quota reservation, Nylas sends, retries, follow-up scheduling, inbound enrichment/classification and repair |
| MongoDB | Sessions, OAuth states, mailboxes, campaigns, prospects, SendJobs, sender quotas/leases, worker heartbeat and durable inbound replies |
| Nylas | Provider OAuth, email dispatch, message lookup and signed notifications |

Only the worker dispatches email. The API queues work in MongoDB. No Redis or in-memory queue is required. Refreshing the browser or restarting a process does not erase jobs or reply records. Indexes are initialized during startup. The Compose sample uses standalone Mongo; correctness does not rely on multi-document transactions.

## Authentication and OAuth

The operator password is stored as a bcrypt hash. A JWT is delivered in an HttpOnly, SameSite=Lax cookie and checked against a revocable Mongo session. Login attempts are limited. Unsafe browser requests require the configured frontend origin; protected responses disable caching. Production HTTPS deployments use `NODE_ENV=production` for secure cookies. Localhost development uses `development`.

OAuth uses a random, hashed, single-use state tied to the operator session and a separate cookie. The server exchanges the code and verifies the grant before saving the mailbox. Grant/API credentials stay on the backend. Refresh/disconnect use revision checks. The draft's selected mailbox can be repaired without reimporting contacts or losing local sequence edits.

## Campaigns and imports

A saved draft has ordered steps with subject, plain-text body and delay minutes. The first step is immediate; a subsequent step becomes due after the previous successful send plus its delay. Activation fixes the saved sequence, sender and sending mode. A stopped campaign does not resume; create a new campaign for another run.

CSV headers: `firstName,lastName,email,company,title`. The parser supports quoted CSV, validates required names/addresses and rejects placeholder/example addresses. Empty optional fields are allowed. Imports are limited to 256 KB and 500 rows, deduplicated by campaign and normalized full email address, with row-level results. Reimports preserve existing contact details and progress. Plus aliases remain distinct CSV recipients. Personalization only accepts the five declared fields; previews display text and outbound HTML is escaped.

## Durable sending and recovery

A unique `(campaignId, prospectId, stepNumber)` key prevents duplicate jobs. Jobs move through `queued`, `claimed`, `sending` and terminal `sent`, `simulated`, `failed`, `unknown` or `cancelled` states. Atomic claims have expiring leases, random tokens and incrementing claim versions. A mailbox lease normally serializes dispatch. Mongo quota reservations are keyed by sender, UTC day and mode, with claim-version fencing so a stale worker cannot release a newer reservation.

The default limit is 20 per sender per UTC day, with separate simulated/live counters. Limits are shared across campaigns. The worker stores successful provider message ID, thread ID, RFC Message-ID when returned, response timestamp and request ID. It writes the send result before applying prospect progress or creating the next job; reconciliation repairs partial writes. Next-step scheduling is idempotent.

Provider payload and `Idempotency-Key` are persisted before dispatch. Retries use capped exponential backoff and the configured maximum attempts (default 3). A confirmed JSON 429 rejection can use a new key after its delay. Ambiguous network/server outcomes reuse the original key; automatic replay stops conservatively before Nylas's one-hour idempotency window expires. Unknown outcomes retain quota and require review; the app does not invent a fresh key to retry them. Exactly-once delivery across MongoDB and an external provider is not claimed.

Immediately before a new live call the worker rechecks campaign, recipient, connection, reply state, previous progress, claim and quota/day. Calls already accepted by the provider cannot be retracted. A late success is saved even if the recipient replied or the campaign stopped during that call; remaining work stays cancelled.

## Reply intake, matching and cancellation

`GET /api/webhooks/nylas?challenge=...` returns the challenge exactly. The POST route reads bounded raw bytes before JSON/origin middleware, verifies the `X-Nylas-Signature` HMAC-SHA256 with constant-time comparison, then parses the notification. Gzip delivery is verified before bounded decompression. Missing configuration returns 503; invalid signatures return 401. Persistence failures return 503 so the provider can retry. The route is public and authenticated by signature rather than browser cookies.

The durable inbound record is unique by **grant plus provider message ID**, so duplicate notifications and created/updated deliveries of one message do not duplicate the inbox or increment reply totals. Matched records are retained; unrelated ignored records expire after seven days.

Matching is scoped to a sending grant. It prefers explicit provider parent ID, RFC `In-Reply-To`, then closest `References`; it falls back to known thread plus expected sender. Gmail base/plus/dot canonicalization supports aliases when the reply comes from the base address. Subject or sender alone never establishes a match. Outgoing echoes and unrelated mail do not mark recipients replied. Self-address tests require explicit parent headers. More than one possible campaign association is kept for review.

As soon as a match is known, the API durably binds it, sets the prospect to `replied` and cancels queued/claimed follow-ups. These updates are idempotent. A worker repair pass finishes partial writes; the outbound guard also checks the durable match, protecting the gap before a prospect update is repaired. Any matched reply, including an automated reply, stops the recipient's sequence. Cancellation does not depend on classification success.

The worker retrieves full message headers/body when needed, strips quoted history, and applies deterministic rules: `INTERESTED`, `NOT_INTERESTED`, `OOO_AUTOMATED`, or `OTHER`. Automated markers take priority, followed by negative then positive phrases. Unexpected classification failures fall back to `OTHER` after cancellation. Rule-based classification keeps the demo independent of an LLM provider; it has no confidence score or semantic guarantee.

Unresolved messages temporarily pause new live dispatch for the affected grant until enrichment/review finishes. Same-key recovery of an uncertain outbound send remains possible so its provider identifiers can be recovered. Repeated lookup failures and ambiguous associations appear in the inbox attention list. The operator can retry or explicitly mark an unmatched notification unrelated; a matched reply cannot be dismissed into resuming that recipient.

## Inbox, dashboard and HTTP interface

The inbox lists matched replies with campaign, sender, date, subject, safe plain-text body and classification. It polls for new results, shows signed-webhook configuration and the last actual notification time, and exposes retry/review actions. Dashboard totals are prospects, confirmed real sends, matched reply messages, interested reply messages, failed real sends and active campaigns. Simulations and unknown sends are shown separately. Multiple distinct reply messages from one prospect count separately; duplicate deliveries of the same message do not.

Authenticated API groups include `/api/auth`, `/api/mailboxes`, `/api/campaigns`, `/api/sending`, `/api/inbox` and `/api/dashboard`. Sending controls are campaign-specific routes under `/api/campaigns/:id`. CSV uploads use raw `text/csv`; other browser writes use JSON and the configured Origin. All private data requires an operator session; the OAuth callback and signed webhook have their own verification.

## Docker

`backend/Dockerfile` builds TypeScript and runs either the API or worker from the same runtime image as a non-root user. `frontend/Dockerfile` builds the existing Vite app and serves it using Nginx. The frontend forwards `/api` to `api:4000`. The Docker overlay adds API, worker and frontend alongside an existing healthy Mongo service, with an optional Cloudflare tunnel profile.

Generate `backend/.env.docker` with `npm run docker:env`. Compose 2.30+ raw env-file mode preserves bcrypt dollar signs exactly. Recreate API/worker after changing environment values. Never commit either private env file. `MONGODB_HOST_OVERRIDE=mongo` adapts only a loopback Mongo host while keeping the existing database name. External Mongo addresses are left intact.

For a fresh clone: after configuring the backend environment and generating `.env.docker`, run:

```sh
docker compose -f compose.mongo.example.yaml -f compose.app.yaml config --quiet
docker compose -f compose.mongo.example.yaml -f compose.app.yaml up -d --build
```

For an existing installation, use its original Mongo Compose file as the first `-f` argument to preserve its volume. Local ports are frontend 5173, API 4000 and Mongo 27017. The supplied Compose configuration targets localhost demonstration; a public deployment also needs a public frontend, HTTPS, matching cookie/origin/OAuth configuration and durable operational hosting.

## Validation and remaining manual evidence

In `backend`: `npm run build`, `npm test`, `npm run test:integration`. The integration tests use `TEST_MONGODB_URI` or `mongodb://127.0.0.1:27017`, create random test database names and drop only those databases. In `frontend`: `npm run build` and `npm run lint -- src vite.config.ts`.

See `VERIFICATION.md` for the actual test environment and results. Provider behavior is mocked in automated tests; no real account credentials are included. A real Nylas outbound/reply through the public HTTPS endpoint, plus a Docker image build on the target machine, remain explicit acceptance checks. Do not present simulated or fixture results as real delivery evidence.

## Tradeoffs and next steps

A polling Mongo worker is adequate for this assignment and avoids another infrastructure dependency. The mailbox lease favors simple quota/concurrency behavior over throughput. The narrow rule classifier is predictable but can miss meaning; it can be replaced behind its function without weakening cancellation. Signed intake has a short fast-match path; remote enrichment happens in the worker. Heavy incoming traffic can delay dispatch by design until reply safety is resolved. A larger production system would add per-tenant accounts and authorization, secret management/encryption, audit/retention controls, alerting, a durable deployment and provider delivery/bounce monitoring.

## Primary references

- Nylas webhook verification: https://developer.nylas.com/docs/v3/notifications/notification-webhooks/
- Nylas message API: https://developer.nylas.com/docs/reference/api/messages/get-messages-id/
- Nylas webhooks API: https://developer.nylas.com/docs/reference/api/webhooks/
- Cloudflare temporary tunnels: https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
- Docker Desktop host connectivity: https://docs.docker.com/desktop/features/networking/networking-how-tos/
- Docker Compose env-file format: https://docs.docker.com/reference/compose-file/services/#env_file
