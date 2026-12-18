# Kaputt · Reporter and worker apps

**Both experiences belong to client/.** The government monitoring UI lives in admin/ and remains separate. Worker clients never use an admin token or call admin endpoints.

## Try it now

Run `npm ci && npm run dev` from client. For a live backend set BACKEND_URL in the shell before starting Vite. Use localhost or HTTPS on phones.

| Entry | Behavior |
|---|---|
| `/?demo=1` | On-device walkthrough with nine staged photo pairs. Six start in the album and three are available for new reports. No backend required. |
| `/worker?demo=1` | Worker queue and completion flow for the same local dataset. Use a second tab in the same browser profile and origin, or switch roles on one screen. |
| `/` | Reporter connected to the existing Kaputt API. Real photos go to the server on submission. The model classifies at submission unless preview support is enabled. |
| `/worker` | Live read-only reports, status filters, directions and before/after comparison when both photos exist. No credentials or worker write endpoints required. |

### Live browsing

Start Vite with the team's BACKEND_URL from the repository's .env.example or serve the built client on the same origin as FastAPI. Open `/worker`. The client reads `GET /api/map/reports`, requests public details for visible reports and listens to `GET /api/events/stream`. Visibility changes and a 30-second fallback refresh keep the list current if streaming is interrupted. Tiles without photos show category icons. Tap Worker · Live to filter or enter the device demo. There are no claims, uploads or decisions in this view. The public list describes city reports, not a list of jobs approved for volunteers.

### Device walkthrough

1. Open `/?demo=1`, tap the shutter, swipe left to cycle suggested titles, tap a title to edit, then swipe right to send. Down retakes. The sent photo stays open.
2. Tap Worker on that report. Swipe right to take the job. Left skips other open jobs locally. Up opens the queue. Tap a location for directions.
3. Choose After photo. Hold the original inset to match the angle. Take a photo and move the divider. Swipe left to retake or right to send proof.
4. Choose Review as reporter. Swipe left on the photo to return the job with a note, repeat the proof step, then swipe right to confirm. Dragging the divider never decides a case.
5. On a submitted report tap the caption for history. Swipe horizontally between reports, down to capture, up to the album. The album shows six tiles on phones or eight on wide screens. Swipe up for the camera.

Demo photos and status changes persist in IndexedDB for the current origin only. Use staged data. A fresh browser profile starts a new walkthrough. Real reports and the local demo are isolated. In live mode the current backend supports citizen after-photo verification through /verify. Staged guesses, local job claims and proof decisions never change live reports.

## Ownership and integration

**Client team** owns capture, proposed guesses, submission, album, worker queue, claim, after-photo capture, proof and comparison. Shared controls are in field/. Routes are in src/pages/. The reporter and demo screens refresh every 2.5 seconds.

**Polina · Government monitoring** owns admin/. No worker screens, credentials or job actions need to be added to the monitoring UI for this branch. Existing statuses remain meaningful. Resolved awaits verification, verified is final, and an unsuccessful review returns to in_progress.

**Artur · Backend** owns authorization, routing, assignment and persistence. The following additions are proposals. Keep the existing contract and citizen /verify behavior. Coordinate the worker principal and scoped session before connecting any worker mutations. Proposed shapes are isolated in src/api/field.ts until the contract lands. Regenerate types once agreed.

| Operation | Suggested behavior |
|---|---|
| GET /api/worker/reports | Only authorized available or assigned jobs. Return a redacted report list with optional proof_id, photo_after_url and review_note. Optional department filter and limit. Exclude reporter identity and contact information. |
| POST /api/worker/reports/{id}/claim | Atomically claim a routed job for the authenticated worker. Return updated job or 409. |
| POST /api/worker/reports/{id}/proof | Multipart photo and attempt UUID. Require current assignment. Persist a unique proof, set resolved, return updated job. Make retries safe. |
| POST /api/reports/{id}/review | JSON citizen_id, proof_id, decision confirm or reopen, optional note. Check subscription and pending proof under lock. Confirm moves to verified, reopen to in_progress with review_note. Reject stale decisions. |
| POST /api/reports/preview | Optional future photo analysis before submission. Multipart citizen_id, photo and optional text. Return dangerous and choices with title, department and opaque selection. Bind each selection to the citizen and photo, expire it, and accept optional selection and title on POST /api/reports. No writes on preview. |

Keep VITE_FIELD_PREVIEW unset until preview exists. With the current backend, the client uses the standard multipart submission, editable note, optional manual map pin, server-provided title and routing, emergency messages, duplicate handling, and citizen verification. The local demo uses neither feature flag. A public volunteer feed requires explicit task eligibility and restricted location access.

## Checks

Run `npm run build` and `npm run lint`. With Vite running, install Playwright locally and run the two-tab smoke test from client. It uses a fresh browser context and fails on unexpected API calls.

~~~sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
KAPUTT_URL=http://localhost:5173 node tests/field.cjs
~~~

Run `KAPUTT_URL=http://localhost:5173 node tests/browse.cjs` separately against a backend with reports. This browser test rejects API calls outside the public GET allowlist.

Set CHANNEL=chrome to use installed Chrome. SHOTS is an optional screenshot directory.
