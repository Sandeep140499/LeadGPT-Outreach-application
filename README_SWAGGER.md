# LeadGPT backend Swagger update

This update adds a local Swagger UI, a typed OpenAPI 3.0.3 contract for all 32 implemented backend operations, a downloadable JSON copy, a guided start-to-finish workflow, and first-operator registration for a fresh installation.

Your current project already has an operator. Its login, private backend/.env, sending mode, mailbox connection and Mongo data remain in place. Use your current login in Swagger. Registration returns 409 when an operator already exists.

## Install into your existing Windows project

Project root: C:\Users\sanjeev\Downloads\interview-task

1. Stop only the backend API and worker with Ctrl+C. Leave the frontend and your current Cloudflare tunnel open.
2. Extract this ZIP to a separate folder. Open PowerShell in the extracted folder.
3. Run the installer:

    powershell -NoProfile -ExecutionPolicy Bypass -File .\APPLY-SWAGGER-UPDATE.ps1

For another project path, add -ProjectRoot "C:\your\interview-task". The installer checks that the existing sending/reply backend is present, backs up replaced files and copies only this update. It does not copy or reset private .env files, frontend files, Mongo Compose files or data.

4. In the backend terminal:

    cd C:\Users\sanjeev\Downloads\interview-task\backend
    npm install
    npm run build
    npm run docs:check
    npm test
    npm run test:integration
    npm run dev

Mongo must be running for the integration tests. They create/drop their own random test databases.

5. Restart the worker in its own terminal:

    cd C:\Users\sanjeev\Downloads\interview-task\backend
    npm run worker

6. Open http://localhost:4000/api/docs/ in your browser.

The root /api-docs alias redirects there. The complete walkthrough is http://localhost:4000/api/docs/workflow and the downloadable contract is http://localhost:4000/api/openapi.json.

## Your current installation: log in first

1. Expand "02 Session".
2. Expand POST /api/auth/login.
3. Click Try it out, replace the example email/password with your saved credentials, then Execute.
4. A 200 means the browser received its HttpOnly session cookie.
5. Execute GET /api/auth/me. It should return your operator email.

Do not paste a JWT or a cookie into Authorize. Your existing app uses a browser-managed session cookie, not a bearer-token API. The Swagger page and API use the same origin, with an explicitly trusted local API origin for browser writes. The frontend's existing origin checks remain enforced.

The same session can also be used by the frontend at localhost:5173 because cookies are not scoped by port. Keep the hostname consistent: localhost and 127.0.0.1 are different cookie hosts.

## Fresh setup only: register the first operator

The assignment is a single-operator app. This update adds initial registration, not independent public accounts sharing the same campaign data.

On a fresh backend configuration, run:

    npm run setup:registration

The command creates .env from .env.example if needed, sets AUTH_MODE=database, generates a private registration token and JWT signing secret if missing, and leaves other settings intact. If an environment operator already exists, it exits without changing it.

Start/restart the API, then:
1. Execute GET /api/auth/registration. registrationEnabled must be true.
2. Click Swagger Authorize and enter the private setup token in OperatorSetupToken.
3. Execute POST /api/auth/register with your chosen email and password.
4. Password: at least 12 characters, no more than 72 UTF-8 bytes.
5. A 201 creates the single bcrypt-hashed Mongo operator. Then execute Login.

Concurrent registration attempts can only create one operator because its Mongo ID is fixed. Once configured, Register returns 409. Existing environment-based credentials remain supported in AUTH_MODE=environment. The frontend's normal login also works with the newly registered database operator.

There is no separate React registration form in this update; registration is available through the documented API/Swagger.

## Start-to-finish API order

| Phase | Operations / result |
| --- | --- |
| Initialize | GET /api/auth/registration; fresh setup only: POST /api/auth/register |
| Session | POST /api/auth/login; GET /api/auth/me |
| Mailbox | GET /api/mailboxes; POST /api/mailboxes/nylas/connect; complete real browser OAuth; refresh/list |
| Draft | GET /api/campaigns/templates; POST /api/campaigns; GET/PATCH /api/campaigns/{id} |
| Audience | POST /api/campaigns/{id}/prospects/import; GET .../{id}/prospects |
| Preview | GET /api/campaigns/{id}/preview using prospectId and stepNumber |
| Capability | GET /api/sending/config |
| Activate | POST /api/campaigns/{id}/activate with current revision and selected mode |
| Monitor | GET /api/campaigns/{id}/sending; inspect status, quota and lastError |
| Reply | Receive a real signed Nylas event; GET /api/inbox and /api/inbox/status |
| Outcome | GET prospects/sending/dashboard; verify replied, classification and cancelled future jobs |
| Finish | POST /api/campaigns/{id}/stop where appropriate; POST /api/auth/logout |

The contract also covers public health, OAuth callback, mailbox refresh/disconnect, draft mailbox repair, inbound retry/dismiss and an authenticated diagnostic.

Copy actual mailbox/campaign/prospect IDs and the latest draft revision from responses. Example IDs are illustrative. Swagger examples do not automatically share state between operations.

## CSV and live-email behavior

CSV import accepts JSON containing csv and controlledAddressesConfirmed=true, not multipart/form-data or raw text/csv. The browser frontend reads a selected file and sends its contents in that JSON field.

Headers: firstName,lastName,email,company,title. Up to 500 rows / 256 KB UTF-8. firstName/email required; other cells may be blank. Reimports skip duplicates per campaign. A 200 response can contain invalid rows; inspect the report.

Example addresses deliberately use example.com and are rejected by the validator. Replace every sample with a real recipient address you control before importing. Do not send to third parties.

Dry run does not send actual mail. To send live:
1. Keep the API and current public HTTPS tunnel running.
2. Configure the current tunnel with npm run setup:webhooks if needed.
3. Stop API/worker, run npm run setup:worker -- --live, then restart both.
4. Check sending config: liveEnabled and workers.liveOnline should be true.
5. Use a fresh/unactivated draft with at least two saved steps and five unique controlled recipients.
6. Preview, then deliberately select the liveSending activation example.
7. Inspect the Sending report and the actual receiving inbox.

An already activated dry-run campaign cannot switch mode. Live and simulated quotas are separate; default is 20 per sender per UTC day. A real inbound reply stops future jobs before classification. An external send already in progress cannot be retracted.

## OAuth and provider webhook testing

Execute Connect, then open authorizationUrl in the same logged-in browser for actual Nylas consent. Do not fabricate the callback's code/state. The callback requires the session and single-use binding cookie.

The GET webhook challenge echoes its value exactly. POST requires a per-body X-Nylas-Signature, not the webhook secret itself. Signature input is the exact raw wire bytes; reformatting JSON can invalidate it. Prefer a real reply to a delivered email for end-to-end verification. The guided page explains tunnel startup and current URL registration.

## Files and maintenance

| File | Responsibility |
| --- | --- |
| backend/src/docs/openapi.ts | Typed source of the OpenAPI contract |
| backend/openapi/leadgpt.openapi.json | Exported portable contract |
| backend/src/docs/routes.ts | Local UI/spec/assets, docs CSP and enable/disable gate |
| backend/src/docs/ui.ts | Branded Swagger shell, styling, workflow and cookie-aware initialization |
| backend/src/operator-store.ts | Single persistent operator and atomic first registration |
| backend/src/auth.ts | Registration status/register plus existing cookie sessions |
| backend/src/config.ts | Authentication mode and explicit documentation/API-origin settings |
| backend/scripts/setup-registration.mjs | Fresh registration configuration; existing operator is preserved |
| backend/test/docs.test.ts | Contract validation, route coverage, asset loading and disable behavior |
| backend/test/registration* | Registration validation, compatibility, setup preservation and Mongo persistence |

After changing an endpoint, update its contract source and run:

    npm run docs:export
    npm run docs:check
    npm test

Route coverage tests detect implemented business endpoints missing from the contract. No live emails are sent by the automated tests.

## Documentation settings and Docker

Local defaults: docs enabled and API_ORIGIN=http://localhost:4000. To override a different browser-visible backend origin, set API_ORIGIN explicitly in backend/.env and restart the API.

Production defaults: docs disabled unless API_DOCS_ENABLED=true is explicitly configured. If you deliberately enable production docs, API_ORIGIN must use the actual HTTPS API origin. Do not disable origin checks to make a different host work.

For your existing Docker stack, rebuild the backend image after this update. After any private .env change, run npm run docker:env and recreate API/worker using the same original Mongo base Compose file plus compose.app.yaml. See the existing INSTALL_UPDATE.md for those Docker commands. Swagger assets are a runtime dependency and are included in the backend image; there is no external CDN dependency.

## Security and implementation details

- Password hashes and tokens never appear in API response schemas or public account status.
- Registration is closed once the one operator exists and requires a local private setup token before that.
- Legacy login is retained; adding Swagger does not replace your account.
- HttpOnly cookies remain browser-managed; no token storage is added to localStorage.
- Additional trusted API Origin is explicit and enabled with documentation; unrelated browser origins remain blocked.
- Swagger assets and validators stay local. Provider webhook verification remains before JSON/origin middleware.
- The docs-only CSP supports Swagger rendering without relaxing the rest of the API.
- No bearer-auth endpoint, multi-user ownership model, LLM classifier or undocumented send endpoint is invented.

Verification details are in VERIFICATION_SWAGGER.md.

