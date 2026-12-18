# Kaputt · Reporter and worker apps

**One photo to report a problem. One photo to show what changed.** The reporter spots an issue, a worker fixes it, and the reporter gets the final say. AI handles classification, routing, duplicate detection and follow-up. It can help assess a repair before a person reviews it.

This is the product direction. The complete handoff works across devices on the live API and locally in the **device demo**. The live client follows the [current API contract](../api/openapi.yaml) and [shared specification](../SPEC.md). The worker and preview operations below use the shared contract.

## What works today

| Entry | Available now |
|---|---|
| `/` | Live camera or saved photo, automatic preview when available, GPS or manual pin, optional edit and explicit submission. |
| `/reports` and `/reports/:id` | Personal album, fullscreen report, current status, event history and blockchain verification. |
| `/city` | Public Vienna repair times from the registry. No sign-in or wallet required. |
| `/reports/:id/confirm` | Compare worker proof and confirm or return it. For department resolutions, upload a citizen photo for AI verification. Completed photo pairs can be compared. |
| `/worker` | Open, My jobs and Done. Tap a job to claim it, photograph a repair or compare the result. |
| `/worker/reports` | Read-only browsing of public reports, status filters, directions and comparisons when both photos exist. |
| `/?demo=1` and `/worker?demo=1` | Staged suggestions, job claims, proof, reporter approval, returns and retries. Both roles share local data in the same browser profile and origin. |

Run `npm ci` and `npm run dev` from `client/`. Vite proxies to localhost:8000 by default. For the shared backend, set `BACKEND_URL` in the shell using the team's [.env.example](../.env.example). For a deployed demo, rebuild `client/dist` on the host and verify both `/` and `/worker` over HTTPS. A successful HTML response alone does not confirm the route renders.

## Public record

Open **Kaputt → Vienna repair times** or share `/city`. The client reads `GET /api/chain/departments` without a citizen ID. It sorts by average days to fix, slowest first. Departments without fixes appear last. A resolution counts toward repair time even while awaiting resident confirmation. Reopened reports count as open.

In **My reports**, the shield links to the filing transaction when the API supplies an explorer URL. It indicates that a filing was recorded. Only the central status icon shows whether the repair is complete. Tap the location on a fullscreen report and expand **Check on the blockchain** to read `GET /api/reports/{id}/chain`. While open, the trail listens for `chain_anchored` events for this report. Each transaction links to Snowtrace when available. Offline test data has no explorer links. The device demo stays local.

## Hide the mobile address bar

Open the Kaputt or Worker menu and choose **Enter fullscreen** when available. It requires a tap. Switch roles through the menu to stay in the same document. If browser fullscreen is unavailable, **Hide address bar** explains how to open Kaputt from the Home Screen. In Safari on iPhone, use Share → Add to Home Screen and enable Open as Web App. In Chrome on Android, install Kaputt from the menu. Installed launches use standalone mode and still require a network connection for live operations.

## Rehearse the handoff

1. Open `/?demo=1`. A fresh profile has six reports and three unused scenes. Swipe left before capture to switch scenes. Take a photo. Swipe left to try another guess for that same photo, or tap the title to edit it. Swipe right to send.
2. The report stays fullscreen. Tap **Worker** to open that job, or find it in a second tab at `/worker?demo=1`. Swipe right to claim. Left skips an available job locally. Up opens the queue.
3. Choose **After photo**. Hold the original inset to match the angle where safe. Take the new shot. Drag the divider to inspect the pair. Swipe left to retake or right to send proof.
4. Choose **Review as reporter**. Swipe left on the photo to return the job with an optional note. The same report returns to processing. Open it as the worker, read the note and send a replacement photo.
5. Swipe right as the reporter to confirm. Reopen the completed report and compare the transformation. Both roles should see **Done** after reloading.

Use staged data. IndexedDB persists on this device only. A fresh browser profile starts a new rehearsal. For a cross-device walkthrough, use the live routes without `?demo=1` on an isolated test server. State clearly that departments are simulated. The device demo does not contact an agency or update the monitoring console.

## Interaction rules

| Screen | Horizontal swipe | Vertical swipe or tap |
|---|---|---|
| Capture | Left changes the sample scene in demo mode | Shutter captures. Up opens reports. |
| Draft | Left tries another guess when available. Right submits. | Down retakes. Up opens the album. Tap the title to edit or the location to correct GPS. |
| Sent report | Left and right turn pages between reports | Up returns to the album page. Down opens the camera. Tap the caption for history. Open review explicitly. |
| Album | Left and right page through photos | Up opens the camera. Tap a tile for detail. |
| Public report browser | Browse pages or individual reports | Tap a tile for detail. Up returns to the grid. The Worker menu filters by status or enters the demo. |
| Live and demo worker | Left skips an open job. Right claims it or starts capture on a working job. | Up opens the queue. Tap the location for directions. |
| Proof and review | Left retakes or requests another attempt. Right sends proof or confirms the repair. | The divider owns its drag until release. A tap alternative exists for each decision. |

Keep photography edge to edge, captions readable and status icons monochrome. Use tight square-corner album tiles with time and place, six per phone page or eight on wider screens. Show a category symbol when the public report lacks a photo. Never substitute an unrelated sample.

Keep text anchored as the opaque draft photo moves. Preview the action during the gesture. Commit once on release. A completed send should feel final. Open the returned report, including an existing report when the server merges duplicates. Preserve a failed draft for retry and surface emergency guidance immediately. Show the receipt verbatim through loading and polling until dismissed or the user moves on.

## Shared lifecycle

Use the existing status names. The key distinction is between a worker submitting evidence and a reporter accepting the result.

| Event | Status | What people see |
|---|---|---|
| Filed and routed | `new` → `routed` | Submitted. The appropriate team receives the report. |
| Worker claims | `in_progress` | Processing. One assignee owns the job. |
| Worker sends proof | `resolved` | Awaiting review. The reporter can compare both photos. |
| Reporter returns proof | `in_progress` | The worker sees the note and can retry on the same job. |
| Reporter confirms | `verified` | Done. The completed job leaves the active queue and the pair is available in report history. |
| Department declines | `rejected` | The reporter sees a reason. Skipping and requesting a retry never reject a report. |

For a worker submission, AI can return mismatched or unclear images to the worker before reporter review. Any subscribed reporter can review the latest pending proof, including after a merge. The first decision wins. The backend releases claims without proof after two days and allows citizen verification after two days of unanswered review. Keep the existing citizen-upload and AI verification path for cases without worker proof.

Longer term, credit both the reporter and worker once per verified outcome. Volunteer work needs explicit eligibility, appropriate location visibility and a return path to the responsible organization. Keep hazardous and restricted repairs with qualified staff.

In a read-only comparison, drag anywhere on the photo or scroll horizontally to move the divider. Swipe up to go back. When reviewing or sending proof, drag the handle to compare and swipe elsewhere to make a decision.

## Team boundaries

- **Client team** owns both mobile roles, shared camera and gestures in `field/`, and screens in `src/pages/`. Reporters and the device demo refresh visible screens every 2.5 seconds.
- **Polina** owns `admin/` for government monitoring, department oversight, routing and escalation. The dashboard can follow the same status events. Worker capture and proof belong in `client/`. Keep admin credentials out of both mobile roles.
- **Artur** owns backend identity, authorization, routing, assignment, storage and event history. The team coordinates additive changes to OpenAPI before enabling writes.

The read-only public report browser reads `GET /api/map/reports`, requests public details for visible reports and listens to `GET /api/events/stream`. Visibility changes and a 30-second fallback refresh keep the list current if streaming is interrupted. Public reports are not automatically jobs available to volunteers. Do not use the admin status operation or citizen `/verify` to simulate a worker claim or proof.

## Resident landing page and agent calls

At `/`, **Take photo** opens the rear viewfinder with native capture as a fallback. **Choose photo** opens the library. The reporter checks `GET /api/voice/status`. With `show_and_tell: true`, **Talk to agent** opens the same call from the landing page or a photo draft. The local demo never calls the voice API.

Check or correct the pin and tap **Start call**. This tap requests the microphone first, then the rear camera for live video. A saved photo needs only the microphone. If either required device fails, stop any open tracks, identify the device and let the resident retry before opening a session. The client sends `citizen_id`, `lat` and `lng` to `POST /api/voice/sessions`. In LiveKit, Percept-1 receives speech and either rear camera video or the selected photo as a repeating video frame. A library photo uses its EXIF pin when present. Its capture time stays local because the voice endpoint has no timestamp field.

Percept speaks English and can file the report directly during the conversation. The backend captures a frame and routes it through the shared pipeline. When the room advertises `receipt_available`, poll `GET /api/voice/sessions/{room}/receipt?citizen_id=…` during the call and for up to 20 seconds after either side hangs up. Each filing attempt shows its outcome and any report number, recipient message and emergency guidance. A merge links to the original report even if it was already in the album. An ended call with no attempts means no report was filed. Show an unconfirmed state on interruption or lookup failure. The single-process backend keeps receipts in memory for 15 minutes after hang-up. A backend restart clears them. Older servers only support checking the album. Kaputt never contacts emergency services. Ending the call stops local media and leaves the room. A failed connection leaves the photo draft available.

## Photo recognition and location

The reporter checks `GET /api/health` on entry. With `report_preview: true`, the camera discloses the upload and each selected or captured photo immediately starts a cancellable preview. GPS runs independently. No GPS coordinates are included in preview. For gallery uploads, read the original EXIF locally while creating the resized JPEG. Photo coordinates take precedence over a previously saved pin. Without GPS, offer a pin or an explicit **Use my location** action, honoring an opted-in localhost pin. Show the camera timestamp in the draft and in the full report. Preserve the recorded offset, or use GPS time in UTC if the camera time is missing. Never infer capture time from a file modification date. Intake has no capture-time field, so the timestamp travels as a line in the confirmed report note (`text`, returned as `description_raw`). A merge keeps the original report. Album order, event history and filing time still use `created_at`.

Live and native camera shots request device location. Tap the location to correct it, retry location access, or tap the map to set a pin while GPS is still trying. Allow up to 30 seconds for a standard location fix, then refine estimates wider than 100 metres. Confirm any remaining low accuracy fix on the map. On localhost, select **Reuse this pin in this tab** before confirming a location to skip GPS on subsequent drafts. Tap the saved pin, clear the checkbox and confirm to resume automatic location on the next draft. Use HTTPS on phones.

The [FastAPI preview route](../backend/app/routes/preview.py) supports `POST /api/reports/preview`. The multipart request contains `photo`, `citizen_id` and optional `text`. Return `{"dangerous":false,"choices":[{"title":"Broken bench","department":"MA42"}]}` with zero to three ranked suggestions in one response. Swiping cycles through the returned choices without a network request. Keep this operation free of report writes and notifications. Only an explicit send uses existing intake with the chosen or edited title as `text`. Leave `VITE_FIELD_PREVIEW` unset for discovery. Set it to false to disable previews. A 429 leaves the photo available for editing and manual submission.

Without preview support, the app checks images locally against the 27 pairs in the Kaputt test archive. `field/testPhotos.json` contains 16×16 grayscale signatures and staged suggestions. Only a near match to a before photo qualifies. This is sample matching, not general image classification. For other photos, users can add a note and the backend classifies at submission. The device demo never sends previews.

## Worker integration

**Open** starts in department priority order. Tap **Near me** to sort available jobs by straight-line distance. The worker location stays in memory on this screen and goes to neither storage nor the API. Tap **Nearest first** to clear it. If access fails, the original queue remains usable. Swipe between pages of six jobs on phones or eight on larger screens.

**My jobs** puts returns first, followed by active repairs and proofs in review. **Done** shows personal contributions, newest confirmations first. A confirmation while the queue is open lets the worker jump to the finished repair. On the job itself, the original photo gives way to the result. **Compare** keeps the slider available.

The live API removes completed jobs from the queue. For assigned jobs seen here, keep a local proof receipt (report ID, proof ID, proof time and department) under the worker ID. Check it against the latest proof from `GET /api/reports/{id}` when the job leaves the queue. Only a matching confirmed proof on a verified report counts. History is limited to this browser and origin. Clearing site data removes it, and older completions without receipts cannot be reconstructed.

The work queue refreshes every 2.5 seconds while visible and pauses during photo capture and proof submission. Use a separate device-local UUID v4 in `X-Worker-Id`. This is a hackathon identity, so use the same origin and browser profile to continue a claim. Keep the existing citizen verification flow for cases without worker proof.

| Operation | Intended behavior |
|---|---|
| `GET /api/worker/reports` | Return only available or assigned work for the authorized worker. Exclude reporter identity and contact details. Support department filtering and include current proof and review state. |
| `POST /api/worker/reports/{id}/claim` | Claim a routed job atomically. Return the updated job or 409 if another worker took it. |
| `POST /api/worker/reports/{id}/proof` | Accept a multipart photo and attempt UUID from the assignee. Save a distinct proof. When the model rejects the photo, keep the same worker in `in_progress` and show the reason with **Retake photo**. Otherwise return `photo_after_url` and `proof.id`, move to `resolved` and notify the reporter. Make retries safe. |
| `POST /api/reports/{id}/review` | Accept `citizen_id`, `proof_id`, decision `confirm` or `reopen`, and an optional note. Check review rights and the current pending attempt. Reject stale decisions with 409. Preserve earlier evidence and expose the return note to the assignee. |

## Checks

From `client/`, run `npm run lint` and `npm run build`. With Vite running, use Playwright for the two-tab walkthrough and the live browser check.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
KAPUTT_URL=http://localhost:5173 node tests/field.cjs
KAPUTT_URL=http://localhost:5173 node tests/browse.cjs
KAPUTT_URL=http://localhost:5173 node tests/preview.cjs
KAPUTT_URL=http://localhost:5173 node tests/fullscreen.cjs
KAPUTT_URL=http://localhost:5173 node tests/voice.cjs
KAPUTT_URL=http://localhost:5173 node tests/camera.cjs
KAPUTT_URL=http://localhost:5173 node tests/chain.cjs
KAPUTT_URL=http://localhost:5173 node tests/compare.cjs
KAPUTT_URL=http://localhost:5173 node tests/worker-queue.cjs
```

The worker queue check covers distance sorting, permission denial, paging and reporter confirmation using the device demo and an intercepted queue. The chain check intercepts registry and stream traffic and also runs with `CHANNEL=firefox`. The first test uses a fresh browser context and fails on unexpected API calls. The second requires a backend with reports and permits only public reads. The third intercepts API calls and tests preview, location recovery, manual pins and explicit submission. The voice check uses the Vite dev server, simulated media, an intercepted session API and simulated LiveKit transport. Run it with `CHANNEL=firefox` after installing Playwright Firefox to cover both permission failures in Firefox. Set `CHANNEL=chrome` for installed Chrome and `SHOTS` for an optional screenshot directory.

Run `KAPUTT_ISOLATED_URL=http://127.0.0.1:8000 node tests/jobs.cjs` only against a disposable local FastAPI database with fake providers serving the built client. It writes reports, races two workers for a claim, retries a lost reply and tests returns, resubmission, stale decisions and confirmation across independent browser profiles. Never point it at a shared proxy.
