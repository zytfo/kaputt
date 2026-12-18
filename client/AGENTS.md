# Kaputt client instructions

Own both mobile experiences in `client/` — reporter and worker. The separate government monitoring and department console belongs to `admin/`. Keep client changes in this folder.

## Read before editing

1. Read the [repo instructions](../AGENTS.md), [shared spec](../SPEC.md) (especially §§2, 8, 10–12) and [API contract](../api/openapi.yaml) (citizen and shared operations).
2. Read [FIELD.md](FIELD.md) for the intended interaction design, routes, demo and integration boundaries.
3. The shared spec describes the existing citizen verification flow. The live worker flow uses the worker and review operations in the shared contract. Follow OpenAPI for live calls. Never treat a proposed endpoint in FIELD.md as deployed.

## Preserve the interaction design

- Start with a fullscreen camera or photo. Keep the issue, place and recipient legible over the image. Tap the title to edit. Avoid redundant controls, permanent instructions and mandatory category or department forms.
- Reuse `field/Camera.tsx`, `field/UI.tsx` and `field/style.css`. Use monochrome icons, large touch targets, accessible labels, keyboard and tap alternatives, and reduced motion.
- On a draft, left cycles suggestions when available, right sends, down retakes and up opens the album. Drag the opaque photo with the finger. Keep the caption anchored. Only a canceled drag should spring back. Preserve the draft on failure.
- After sending, show the returned report fullscreen with a large centered status icon. Horizontal swipes now browse reports. Up opens the album and down returns to capture. Keep timestamps, tight square-corner tiles and six items per phone page or eight on wider screens.
- In the worker app, left skips locally and right takes an open job. On the proof draft, left retakes and right sends. In reporter review, left requests another attempt and right confirms. Keep navigation separate from decisions. A drag starting on the comparison handle must never submit anything.

## Respect data and role boundaries

| Role | Responsibility |
|---|---|
| Reporter | File and track reports. Compare the latest pending worker proof, then confirm or return it. For department resolutions without worker proof, retain the citizen after-photo and AI verification flow. |
| Worker | Claim an eligible job, perform the repair and send an after-photo. Skipping a job leaves it available. |
| Government staff | Use the [admin console](../admin/AGENTS.md) to monitor, route, escalate and record department responses. Require explicit assignment and proof records before showing who took a job or submitted evidence. |

Keep the distinction visible in both mobile experiences. Show `resolved` as awaiting verification and reserve **Done** for `verified`. A returned repair stays on the same report in `in_progress`. Only a department can decline a report with a reason.

- `/`, `/reports`, `/reports/:id` and `/reports/:id/confirm` are the live reporter routes. Use `getCitizenId()` from `src/citizen.ts` as `citizen_id`. Show `SubmitResult.message` verbatim until dismissed or navigation and prioritize `emergency`. Open the returned ID on both creation and merge.
- Check the optional `report_preview` capability before sending a preview. Use the generated Preview type and cycle through the ranked choices locally. Never simulate preview with a real submission. Keep GPS separate and preserve the manual fallback.
- Read gallery EXIF before resizing. Prefer photo GPS over a saved pin, offer manual correction and never request current location automatically for library uploads. Keep the photo time separate from filing time. Send only re-encoded image bytes for preview.
- Keep rear-camera capture via `<input type="file" accept="image/*" capture="environment">`, library selection, and a fallback for unavailable live video. Use `navigator.geolocation` with a standard first fix, precision refinement and manual pin correction. Reusing a confirmed pin is opt-in and limited to the localhost tab. Keep the map sized to the open sheet. Use HTTPS on phones.
- `/worker` uses the worker queue with a stable device-local `X-Worker-Id` separate from the citizen ID. Use the same attempt UUID for retries of one photo. Keep `/worker/reports` read-only using the public map, detail and event stream. Never use an admin token, admin routes or citizen verification to perform worker actions. Public visibility alone does not authorize work.
- Preserve `?demo=1` across demo navigation. Use `src/api/demo.ts` and IndexedDB for staged jobs. Keep demo records, claims, proof and review decisions off the live API. Keep the current live citizen photo verification flow intact.
- Call the backend through `api()` or `subscribeEvents()` in `src/api/client.ts`. Use relative URLs and generated types from `src/api/schema.ts`. Keep proposed types separate. Never hand-edit generated files, change the shared contract from this folder or hard-code a deployment host.
- Coordinate additive contract changes with the team. Regenerate types once agreed, then connect the corresponding live actions. Keep UI copy and code in English.

## Run and check

Run from `client/`.

```sh
npm ci
npm run dev       # Vite on :5173. Set BACKEND_URL in the shell for the shared backend.
npm run mock      # Optional Prism server on :8000 for contract examples
npm run types     # After an agreed OpenAPI update
npm run lint
npm run build     # FastAPI serves client/dist at /
```

For interaction changes run the [browser checks](FIELD.md#checks). Verify the public report browser makes only public reads and the demo completes a return, retry and confirmation with no backend calls. Run write tests against isolated data.
