# Apply this update to your current Windows project

Project root: `C:\Users\sanjeev\Downloads\interview-task`

This update adds signed Nylas reply webhooks, classification, automatic cancellation, a reply inbox, dashboard counts, Docker files, and the mailbox-selection correction. Your existing dry-run campaign remains a dry run. It cannot be converted into a live campaign.

## 1. Install

Stop the API, worker and frontend terminals with Ctrl+C. Keep MongoDB running.

Extract the ZIP to a **separate folder**, open that folder in PowerShell and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\APPLY-UPDATE.ps1
```

The script uses your project path above. For a different path, add `-ProjectRoot "C:\your\interview-task"`. It backs up the files it replaces, keeps your private `.env`, keeps the original task assets, and leaves your existing Mongo Compose file and volume in place. It adds private-file rules to your root `.gitignore`.

Then install and check the backend:

```powershell
Set-Location "C:\Users\sanjeev\Downloads\interview-task\backend"
npm install
npm run build
npm test
npm run test:integration
npm run dev
```

The integration tests create and delete their own randomly named test databases. They do not clear your application database. MongoDB must be running.

New terminal, start the worker:

```powershell
Set-Location "C:\Users\sanjeev\Downloads\interview-task\backend"
npm run worker
```

New terminal, build and run the frontend:

```powershell
Set-Location "C:\Users\sanjeev\Downloads\interview-task\frontend"
npm run build
npm run dev
```

Open **http://localhost:5173** and sign in with your existing credentials. You should see **Outreach overview** and **Replies**. Until you complete the next section, the reply connection says it is awaiting setup. Your existing simulations and imported prospects should still be present.

## 2. Connect the public reply webhook

Leave the API running. Docker Desktop is already installed on your machine, so open another terminal and run:

```powershell
docker run --rm cloudflare/cloudflared:latest tunnel --no-autoupdate --url http://host.docker.internal:4000
```

Wait for the log line containing a public address such as `https://some-generated-name.trycloudflare.com`. **Keep this terminal running.** This temporary tunnel exposes your local API through HTTPS; closing/restarting it may change the address. The example hostname is not an address you should reuse.

Open another terminal:

```powershell
Set-Location "C:\Users\sanjeev\Downloads\interview-task\backend"
npm run setup:webhooks
```

At `Public HTTPS API URL:`, paste **your actual tunnel address**, then Enter. The script checks the public challenge, registers/reactivates the Nylas webhook for `message.created` and `message.updated`, and saves its secret privately in `.env`. It preserves your authentication and Nylas account settings. Do not paste the secret into chat.

If setup fails, keep the API and tunnel running, open `https://YOUR-ACTUAL-TUNNEL/api/webhooks/nylas?challenge=hello` in your browser and confirm it displays exactly `hello`. Then rerun setup. The Nylas key must belong to the same US-region application as your mailbox. The webhook URL is separate from your OAuth callback; keep the existing localhost OAuth callback registered.

Restart **both API and worker** with Ctrl+C, then `npm run dev` and `npm run worker` in their existing terminals. The UI should now say **Signed reply webhook configured**. This means the secret is installed; a real notification is verified separately in the next section.

When a temporary tunnel address changes, rerun `npm run setup:webhooks` with the new address and restart the API and worker. The script updates the existing destination and keeps its saved secret. Use `npm run setup:webhooks -- --rotate` only when you intentionally want to replace the secret; then restart both processes immediately.

## 3. Verify a real send and reply

Dry runs cannot receive campaign replies because no email was sent. For the live acceptance test:

1. Stop an old dry-run campaign if you do not want its remaining simulations to continue.
2. Stop the API and worker, then run `npm run setup:worker -- --live` from `backend`. Restart them with `npm run dev` and `npm run worker`. Keep the HTTPS tunnel running.
3. Create a **new campaign**, choose your connected sending mailbox, and save at least two personalized steps. Use five-minute follow-up delays for the demo. Replace `[Your Name]` with your name in every step.
4. Import at least five unique addresses **you control**. Gmail plus aliases are supported and count as distinct imported addresses. Prefer receiving in a different owned account from the sender, so replying is unambiguous. Preview the saved emails.
5. Select **Live send**, confirm you control the recipients, and activate. This sends real email. Check that **Sent** increases and the worker records provider message/thread IDs. The actual delivery check is the message in the recipient inbox.
6. Open a received first-step email in one of your controlled recipient inboxes and click **Reply**. Send `Sounds good — can we do a quick call Thursday?` before its follow-up becomes due.
7. In LeadGPT, verify the reply appears with **Interested**, the prospect changes to **Replied**, its queued follow-up becomes **Cancelled**, and dashboard **Replies** and **Interested replies** increase. The inbox also shows the last notification time.
8. Reply from other controlled recipients using the examples in `DEMO_CHECKLIST.md` to check the remaining classifications. Wait past a follow-up due time and confirm no follow-up is sent to a replied prospect.

Daily limits apply to all campaigns using the same sender and mode. The default is 20 per UTC day. Eight prospects with three steps need 24 simulations; after 20, the last four wait until the next UTC day (05:30 IST). Real sends have a separate daily counter from simulations.

A call already handed to Nylas cannot be retracted by a later reply. The worker rechecks reply state immediately before dispatch and cancels future queued work.

To return to dry run, stop the API/worker, run `npm run setup:worker`, then restart them. Existing campaign modes stay fixed; create a new campaign when you want a different mode.

## 4. Optional: run the whole application in Docker

Complete the local setup first. Docker images have not been built in the implementation environment; run the validation/build commands below on your Docker Desktop installation.

Stop the local API, worker and frontend, since Docker uses the same ports. Leave your existing Mongo service and volume in place. Docker Compose **2.30+** is required for raw environment files.

```powershell
Set-Location "C:\Users\sanjeev\Downloads\interview-task\backend"
npm run docker:env
Set-Location "C:\Users\sanjeev\Downloads\interview-task"
docker compose version
$baseCompose = @("compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $baseCompose) { throw "Cannot find your original Mongo Compose file. Keep it and its volume; do not replace it with the fresh-checkout example." }
docker compose -f $baseCompose -f .\compose.app.yaml config --quiet
docker compose -f $baseCompose -f .\compose.app.yaml up -d --build api worker frontend
docker compose -f $baseCompose -f .\compose.app.yaml ps
```

Open http://localhost:5173. The frontend image serves React with Nginx and forwards `/api` to the API container. The worker is a separate container. The overlay changes only the loopback Mongo host to the service name `mongo`, preserving your database name and the original Mongo volume.

`npm run docker:env` generates private `.env.docker` from `.env`. This keeps bcrypt hash dollar signs intact without adding literal quotes. Run it after every `.env` change and then recreate API/worker:

```powershell
Set-Location "C:\Users\sanjeev\Downloads\interview-task\backend"
npm run docker:env
Set-Location "C:\Users\sanjeev\Downloads\interview-task"
docker compose -f $baseCompose -f .\compose.app.yaml up -d --force-recreate api worker
```

If using the previous external tunnel, it can continue forwarding to the API's published host port 4000. Alternatively, stop it and start the optional container tunnel:

```powershell
docker compose -f $baseCompose -f .\compose.app.yaml --profile tunnel up -d tunnel
docker compose -f $baseCompose -f .\compose.app.yaml logs --tail 40 tunnel
```

Copy the new public URL and run `npm run setup:webhooks` locally from `backend` while the container API stays running. Then regenerate `docker:env` and recreate API/worker as above.

For a fresh checkout without any saved data, use `compose.mongo.example.yaml` as the base file. For the current project, use the original base file. Do not run `down -v` while you need the saved database.
