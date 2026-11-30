# Acceptance recording and submission

Use actual controlled accounts and redact credentials. Follow `INSTALL_UPDATE.md` before recording. The public tunnel must remain running throughout the live reply test.

## Demo sequence

1. Show operator login and a connected Nylas mailbox. Do not show `.env`, API keys, passwords or webhook secrets.
2. Create a new draft with at least two ordered personalized steps. Show the subject/body and five-minute follow-up delay. Save before previewing.
3. Import at least five distinct addresses you control; show row results and reimport to demonstrate duplicates are skipped. Preview an email with a recipient's real first name/company substituted.
4. Show the separate polling worker process/container. Dry-run simulations demonstrate scheduling but do not prove real email delivery.
5. With signed webhooks configured and live mode explicitly enabled, activate a new live campaign. Show confirmed send count, durable job identifiers/status and the delivered first email in the receiving mailbox.
6. Reply using the received email's Reply button. Show the inbound message in LeadGPT, its classification and the prospect's Replied state. Show its next queued job became Cancelled and no follow-up reaches that recipient after the due time.
7. Show another unanswered recipient still receives its due follow-up. The delay starts from its previous successful send. Keep the default daily limit in mind when choosing the demo size.
8. Show dashboard real sent/replies/interested/failed/active totals and separate simulations. Refresh to demonstrate persistence.
9. Show `npm test` and `npm run test:integration` passing, plus `docker compose ... ps` with frontend/API/worker/Mongo healthy/running after a local image build.

## Classification examples

| Reply | Expected label |
| --- | --- |
| Sounds good — can we do a quick call Thursday? | INTERESTED |
| Not interested, please remove me from your list. | NOT_INTERESTED |
| I am out of office until April 5th with limited access to email. | OOO_AUTOMATED |
| Who is this and how did you get my email? | OTHER |

All four stop future sends for the matched recipient. An actual automatic-reply header is also recognized; typing the OOO sentence tests the text rule.

## Repository and evidence

- Include the full current `frontend` (including original Vite package files/configs), `backend`, Compose files, sanitized sample assets and README.
- Exclude `.env`, `.env.docker`, local backups, `node_modules`, `dist`, logs, database exports and CSVs containing private recipient addresses. The original demo CSV may contain addresses you edited locally; keep that edited file private and provide a clearly sanitized example instead.
- Add your GitHub repository URL and demo/recording URL to the submission message after they actually exist. No repository has been created or published by this update.
- Document whether you used a tunnel or deployment and its availability. Temporary tunnel addresses change and are not a permanent deployment.
- State automated test results separately from manual real-send evidence. Note any target-environment Docker build or provider setup problem honestly.
- Be ready to explain atomic claims, claim fencing, sender quota reservations, retry keys, ambiguous send outcomes, signed raw-body verification, message/thread matching and why cancellation precedes classification.
