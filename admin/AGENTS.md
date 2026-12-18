# admin/ — agent instructions

Owner: admin dev (also owns `../chain/` in phase 2). Read `../SPEC.md` (§8 use cases,
§9 crypto, §10 screens, §12 demo script) and `../api/openapi.yaml` (tag `admin`) first.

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
