# client/ — agent instructions

Owner: client dev. Citizen PWA, mobile-first. Read `../SPEC.md` (§8 use cases, §10 screens)
and `../api/openapi.yaml` (tag `citizen`) first.

## Commands
```bash
npm i
npm run mock     # Prism mock of the contract on :8000 (use until the backend is up)
npm run dev      # http://localhost:5173, proxies /api and /uploads to :8000
npm run types    # regenerate src/api/schema.ts after the contract changes
npm run build    # production build into dist/ (served by the backend at /)
```

## Rules
- Call the API only through `api()` / `subscribeEvents()` in `src/api/client.ts`, with types
  from `src/api/schema.ts`. Never hard-code a host: always relative URLs (`/api/...`).
- `getCitizenId()` in `src/citizen.ts` is the citizen's identity; send it as `citizen_id`.
- Screens: Report (`/`), My reports (`/reports`), Confirm fix (`/reports/:id/confirm`).
- Camera: `<input type="file" accept="image/*" capture="environment">`. GPS:
  `navigator.geolocation` (needs HTTPS on phones; use the ngrok URL there).
- Show `SubmitResult.message` as-is; show `emergency` prominently when present.
- Do not edit `src/api/schema.ts` by hand, files outside `client/`, or the contract.
