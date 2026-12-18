# Kaputt · Reporter handoff

This branch changes only client/. It targets main at 463071f and keeps the team's BACKEND_URL proxy, OpenAPI file and generated types. The submitted photo and GPS go through the existing multipart endpoint. There are no new environment requirements.

## Try it

Run `npm ci` in client, then `BACKEND_URL=https://your-backend.example npm run dev` with the team's actual backend URL, or `npm run dev` for localhost:8000. Use an HTTPS frontend on phones. Only send staged photos to the shared demo. Submitted reports really enter the mock department queue.

- Open `/?demo=1` for sample scenes or choose **Kaputt → Try sample photos**. Swipe left before capture to switch scenes. Tap the shutter, swipe left for another staged guess, tap the title to edit, swipe right to send. Down retakes. Open `/?demo=0` for your own camera.
- Real photos use the camera or library, optional note and GPS or a map pin. Main classifies on submission. No preview requests go to main by default. Sample guesses and coordinates are local fixtures. The server owns the final category, title and department.
- On the returned report, left and right browse reports. Up opens the album. Down returns to capture. Tap the caption for history. Swipe horizontally through the album and up for the camera.
- With main, staff set a job to resolved. The citizen takes the after-photo, compares the pair, and sends to the existing verify endpoint. A worker-supplied photo with a proof ID enables the alternative confirm or return flow below.

## Artur · Backend coordination

The client already works with citizen intake, detail, list and verify. It refreshes visible screens every 2.5 seconds. Please coordinate these additive extensions before enabling the full worker-proof walkthrough. No existing contracts need to change meaning.

1. Optional preview. POST /api/reports/preview multipart citizen_id, photo, optional text and sample index. Return `{dangerous, choices:[{title,department,selection}]}`. Bind each opaque selection to the citizen and photo, expire it and accept optional selection and title on POST /api/reports. No writes on preview. Preserve safety and deduplication. Build client with VITE_FIELD_PREVIEW=true only when supported. Optional GET /api/samples follows client/field/samples.json.
2. Worker proof. POST /api/admin/reports/{id}/proof multipart photo and attempt UUID. Require in_progress. Save the unique attempt, set photo_after_url and proof_id, transition to resolved and notify subscribers. Retry of the same attempt should be safe.
3. Citizen review. POST /api/reports/{id}/review JSON citizen_id, proof_id, decision confirm or reopen, optional note. Check subscription and current proof under a row lock. Confirm moves to verified. Reopen moves to in_progress with review_note. Reject a stale decision with 409. Preserve old attempts. The optional shape is isolated in src/api/field.ts until the contract lands.

## Polina · Department UI integration

Keep admin login and the operator dashboard. Use the existing department queue and status routes. Swipe right to take, left to skip locally, up to see the queue. Show active and returned jobs first. Keep rejection separate with a reason. Until proof upload lands, use the existing resolved action to request a citizen photo.

Reusable pieces live in client/field. Camera supports live, library, native file input, matching sample index, and holding the original as a reference. Deck handles directional gestures and keyboard controls. Pair owns the divider. Actions and Tile provide the same tap targets and photo layout as the reporter. For a direct cross-app import, install both apps, dedupe React in Vite, allow ../client/field, and include that directory in admin's app tsconfig. Scope the field stylesheet to crew screens if the dashboard has its own theme.

## Validation

Run `npm run build` and `npm run lint`. Test with a separate staff session. Confirm a duplicate opens the existing report, a retake never files, a swipe on the divider never submits, and a completed job persists after reload.

The optional client/tests/field.cjs walkthrough is for the proposed two-sided integration only. It needs the crew screens, the above extensions, VITE_FIELD_PREVIEW=true, demo samples, a clean disposable database, Playwright and Chromium. Run with KAPUTT_TEST_DEMO=yes, ADMIN_TOKEN and KAPUTT_URL set to that isolated instance. Never target the team's shared backend with this test.
