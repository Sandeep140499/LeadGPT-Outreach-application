# Swagger update verification

## Completed checks

- Production TypeScript build and strict source/test type-check.
- OpenAPI 3.0.3 validation: 32 unique operations across 29 paths, with 53 schemas.
- Exported JSON matches the typed source contract.
- Every implemented business API route is represented in the contract.
- 115 unit/HTTP tests passed. These include the prior authentication, mailbox, campaign, worker and reply tests, plus registration validation/concurrency/legacy compatibility, exact origin checks, public documentation/assets, production-disable behavior, contract coverage and setup-file preservation.
- 23 real-Mongo integration tests passed: the prior 21 sending/reply cases plus two registration/persistent-session cases.
- Real browser testing against separate API/worker processes and a disposable Mongo database:
  - Swagger bundles, schemas, all operations and onboarding status render.
  - Authorize with a private fixture setup token, Register, Login, Me.
  - HttpOnly session cookie, no token persistence in localStorage.
  - List a seeded fixture mailbox, create a draft, import five controlled-test-domain recipients, preview personalization.
  - Activate dry run, observe five separate-worker simulations and five queued follow-ups, read report/dashboard, stop and verify cancellation.
  - Reload retains the browser session; Logout revokes it and Me returns 401.
  - Guided walkthrough and API reference checked at desktop and 390-pixel mobile sizes.
- package-lock.json matches the runtime and development dependencies.

Expected 401 responses during anonymous session detection and after Logout were part of the browser checks, not uncaught application errors.

## What these tests do not claim

The browser fixture seeded a connected mailbox and used DRY_RUN. It did not perform real Nylas OAuth, deliver email, contact a recipient or verify a new public tunnel. Existing provider/send/reply behavior is preserved and covered with the prior mocked/integration cases; the user's earlier live-mail test is separate evidence.

Integration tests ran on disposable MongoDB 7.0.14 because the development host could not start MongoDB 8 under its CPU restrictions. Run npm run test:integration against the target MongoDB 8 installation as well; tests create/drop only their own randomly named databases.

Docker image builds and Windows PowerShell execution are not available on this development host. The installer and Docker dependency paths were reviewed, and Swagger assets are installed as a runtime dependency. Validate those operations on the target machine using the included instructions.

## New API behavior

- AUTH_MODE=environment remains the default and uses the existing saved operator.
- AUTH_MODE=database supports one stored operator initialized by private-token registration.
- A configured operator closes registration (409) and cannot be replaced by this route.
- The existing frontend login and cookie-based API remain compatible.
- There is no separate frontend registration screen or multi-user/tenant authorization model in this update.

