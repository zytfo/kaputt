# admin/ — agent instructions

The admin developer owns government monitoring and department coordination in `admin/` and also owns `../chain/` in phase 2. Read the [shared spec](../SPEC.md) (§§8–10 and 12), [API contract](../api/openapi.yaml) (admin operations) and [client handoff](../client/FIELD.md#team-boundaries) before editing.

## Oversight and field work

- **Operator** monitors city-wide activity, overdue reports and escalations. **Department** staff manage routing, follow-up contacts and official responses. Preserve the existing department status controls and the reasons for rejections.
- **Worker and reporter** screens belong to [the mobile client](../client/AGENTS.md). Keep individual claims, repair capture, proof submission and reporter decisions there. Never share the admin token with either mobile role.
- Treat `in_progress` as a department update unless the backend also identifies an assignee. A worker skipping a job has no effect on its status. A department rejecting a report requires a reason.
- Treat `resolved` as awaiting verification. Reserve **Done** for `verified`. In the current live flow the citizen supplies an after-photo and the backend evaluates it. An admin marking a report resolved does not verify it.
- The device demo lets a worker send proof and the reporter confirm or return it. These actions stay on the device. When backend support lands, reflect the resulting events in the console, including returns to `in_progress` on the same report. Never infer proof from status alone.

## Commands
```bash
npm i
npm run mock     # Prism mock of the contract on :8000 (use until the backend is up)
npm run dev      # http://localhost:5174/admin/, proxies /api and /uploads to :8000
npm run types    # regenerate src/api/schema.ts after the contract changes
npm run build    # production build into dist/ (served by the backend at /admin)
```

## Rules
- The app lives under `/admin` (Vite `base` and router `basename`). Keep routes relative to it.
- Call the API only through `api()` / `subscribeEvents()` in `src/api/client.ts`; it adds
  `X-Admin-Token` and sends you to `/admin/login` on 401. Never hard-code a host.
- Tabs: Department (`/department`: queue, detail with the German letter, status buttons,
  follow-up phone number) and Operator (`/operator`: map, live feed via SSE, stats,
  "+7 days" via `POST /api/admin/clock/advance`, provider switch via `PATCH /api/admin/providers`).
- Initial feed: `GET /api/admin/events`, then live updates from `subscribeEvents({})`.
- Do not edit `src/api/schema.ts` by hand, files outside `admin/` and `chain/`, or the contract.
