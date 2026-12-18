# Kaputt · Reporter and worker apps

**One photo to report a problem. One photo to show what changed.** The reporter spots an issue, a worker fixes it, and the reporter gets the final say. AI handles classification, routing, duplicate detection and follow-up. It can help assess a repair before a person reviews it.

This is the product direction. The complete handoff works in the **device demo**. The live client follows the [current API contract](../api/openapi.yaml) and [shared specification](../SPEC.md). Proposed operations below are for team discussion.

## What works today

| Entry | Available now |
|---|---|
| `/` | Live camera, saved photo, GPS or manual pin, optional note and submission. The server classifies on send. |
| `/reports` and `/reports/:id` | Personal album, fullscreen report, current status and event history. |
| `/reports/:id/confirm` | Live citizen after-photo upload and AI verification for a resolved report. Completed photo pairs can be compared. |
| `/worker` | Read-only browsing of public reports, status filters, directions and comparisons when both photos exist. |
| `/?demo=1` and `/worker?demo=1` | Staged suggestions, job claims, proof, reporter approval, returns and retries. Both roles share local data in the same browser profile and origin. |

Run `npm ci` and `npm run dev` from `client/`. Vite proxies to localhost:8000 by default. For the shared backend, set `BACKEND_URL` in the shell using the team's [.env.example](../.env.example). For a deployed demo, rebuild `client/dist` on the host and verify both `/` and `/worker` over HTTPS. A successful HTML response alone does not confirm the route renders.

## Rehearse the handoff

1. Open `/?demo=1`. A fresh profile has six reports and three unused scenes. Swipe left before capture to switch scenes. Take a photo. Swipe left to try another guess for that same photo, or tap the title to edit it. Swipe right to send.
2. The report stays fullscreen. Tap **Worker** to open that job, or find it in a second tab at `/worker?demo=1`. Swipe right to claim. Left skips an available job locally. Up opens the queue.
3. Choose **After photo**. Hold the original inset to match the angle where safe. Take the new shot. Drag the divider to inspect the pair. Swipe left to retake or right to send proof.
4. Choose **Review as reporter**. Swipe left on the photo to return the job with an optional note. The same report returns to processing. Open it as the worker, read the note and send a replacement photo.
5. Swipe right as the reporter to confirm. Reopen the completed report and compare the transformation. Both roles should see **Done** after reloading.

Use staged data. IndexedDB persists on this device only. A fresh browser profile starts a new rehearsal. A second phone needs the proposed backend handoff. State clearly that departments are simulated. The device demo does not contact an agency or update the monitoring console.

## Interaction rules

| Screen | Horizontal swipe | Vertical swipe or tap |
|---|---|---|
| Capture | Left changes the sample scene in demo mode | Shutter captures. Up opens reports. |
| Draft | Left tries another guess when available. Right submits. | Down retakes. Up opens the album. Tap the title to edit or the location to correct GPS. |
| Sent report | Left and right turn pages between reports | Up returns to the album page. Down opens the camera. Tap the caption for history. Open review explicitly. |
| Album | Left and right page through photos | Up opens the camera. Tap a tile for detail. |
| Live worker | Browse pages or individual reports | Tap a tile for detail. Up returns to the grid. The Worker menu filters by status or enters the demo. |
| Worker demo | Left skips an open job. Right claims it or starts capture on a working job. | Up opens the queue. Tap the location for directions. |
| Proof and review | Left retakes or requests another attempt. Right sends proof or confirms the repair. | The divider owns its drag until release. A tap alternative exists for each decision. |

Keep photography edge to edge, captions readable and status icons monochrome. Use tight square-corner album tiles with time and place, six per phone page or eight on wider screens. Show a category symbol when the public report lacks a photo. Never substitute an unrelated sample.

Keep text anchored as the opaque draft photo moves. Preview the action during the gesture. Commit once on release. A completed send should feel final. Open the returned report, including an existing report when the server merges duplicates. Preserve a failed draft for retry and surface emergency guidance immediately.

## Proposed shared lifecycle

Use the existing status names. The key distinction is between a worker submitting evidence and a reporter accepting the result.

| Event | Status | What people see |
|---|---|---|
| Filed and routed | `new` → `routed` | Submitted. The appropriate team receives the report. |
| Worker claims | `in_progress` | Processing. One assignee owns the job. |
| Worker sends proof | `resolved` | Awaiting review. The reporter can compare both photos. |
| Reporter returns proof | `in_progress` | The worker sees the note and can retry on the same job. |
| Reporter confirms | `verified` | Done. Both roles retain the completed pair. |
| Department declines | `rejected` | The reporter sees a reason. Skipping and requesting a retry never reject a report. |

For a worker submission, AI can flag mismatches or unclear images. The original reporter decides whether to close the job. Agree on a fallback for unreachable reporters and on review rights after duplicate merges before launch. Keep the existing citizen-upload and AI verification path for cases without worker proof.

Longer term, let people browse their completed improvements and credit both the reporter and worker once per verified outcome. Volunteer work needs explicit eligibility, appropriate location visibility and a return path to the responsible organization. Keep hazardous and restricted repairs with qualified staff.

## Team boundaries

- **Client team** owns both mobile roles, shared camera and gestures in `field/`, and screens in `src/pages/`. Reporters and the device demo refresh visible screens every 2.5 seconds.
- **Polina** owns `admin/` for government monitoring, department oversight, routing and escalation. The dashboard can follow the same status events. Worker capture and proof belong in `client/`. Keep admin credentials out of both mobile roles.
- **Artur** owns backend identity, authorization, routing, assignment, storage and event history. The team coordinates additive changes to OpenAPI before enabling writes.

The live worker reads `GET /api/map/reports`, requests public details for visible reports and listens to `GET /api/events/stream`. Visibility changes and a 30-second fallback refresh keep the list current if streaming is interrupted. Public reports are not automatically jobs available to volunteers. Do not use the admin status operation or citizen `/verify` to simulate a worker claim or proof.

## Proposed API additions

These are suggested interfaces. Keep `VITE_FIELD_PREVIEW` unset until preview is supported. Preserve all existing citizen operations. Keep draft types isolated in `src/api/field.ts` and regenerate client types from the agreed contract.

| Operation | Suggested behavior |
|---|---|
| `POST /api/reports/preview` | Analyze a photo and optional text before filing. Return danger guidance and ordered choices with title, department and expiring selection. Bind each choice to the citizen and photo. Accept optional selection and edited title on submission. No report, merge or letter until send. Disclose the preview upload. |
| `GET /api/worker/reports` | Return only available or assigned work for the authorized worker. Exclude reporter identity and contact details. Support department filtering and include current proof and review state. |
| `POST /api/worker/reports/{id}/claim` | Claim a routed job atomically. Return the updated job or 409 if another worker took it. |
| `POST /api/worker/reports/{id}/proof` | Accept a multipart photo and attempt UUID from the assignee. Save a distinct proof, set `photo_after_url` and `proof_id`, move to `resolved` and notify the reporter. Make retries safe. |
| `POST /api/reports/{id}/review` | Accept `citizen_id`, `proof_id`, decision `confirm` or `reopen`, and an optional note. Check review rights and the current pending attempt. Reject stale decisions with 409. Preserve earlier evidence and expose the return note to the assignee. |

## Checks

From `client/`, run `npm run lint` and `npm run build`. With Vite running, use Playwright for the two-tab walkthrough and the live browser check.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
KAPUTT_URL=http://localhost:5173 node tests/field.cjs
KAPUTT_URL=http://localhost:5173 node tests/browse.cjs
```

The first test uses a fresh browser context and fails on unexpected API calls. The second requires a backend with reports and permits only public reads. Set `CHANNEL=chrome` for installed Chrome and `SHOTS` for an optional screenshot directory.

Before enabling cross-device work, test simultaneous claims, upload retries, stale decisions, return and resubmission, and final confirmation on two independent devices. Keep live worker browsing read-only until those operations and worker authorization are agreed and tested.
