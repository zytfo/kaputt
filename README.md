# Kaputt

Residents of Vienna report a city problem (a pothole, an overflowing bin, a dead street
light) with a photo or a video call. An AI agent works out which department is in charge,
files a formal letter, follows up with reminders and phone calls until the problem is fixed,
checks the repair photo, and records every step on a public blockchain.

- Product spec: [`SPEC.md`](SPEC.md) · Demo script: [`DEMO.md`](DEMO.md)
- API contract (source of truth): [`api/openapi.yaml`](api/openapi.yaml)
- Deploying the backend: [`deploy/README.md`](deploy/README.md)

## Live

| What | URL |
|---|---|
| Resident app (report, track, confirm fixes, video call) | https://kaputt-client.vercel.app · https://kaputt.wildpost.win |
| Worker app (take a job, send the repair photo) | https://kaputt-client.vercel.app/worker |
| Public repair times per department (from the chain) | https://kaputt-client.vercel.app/city |
| Department and operator console (admin token required) | https://kaputt-admin.vercel.app/admin/ · https://kaputt-admin.wildpost.win |
| Backend API | https://kaputt-api.wildpost.win/api/health |
| Department phone for testing calls | https://kaputt-api.wildpost.win/voice-test |
| Contract on Avalanche Fuji | [0x876a…5744 on Snowtrace](https://testnet.snowtrace.io/address/0x876a756B2C6c2e207631e6fC26B9b629392D5744) |

Some venue networks cannot resolve `wildpost.win`; the `vercel.app` addresses work everywhere.
The admin token is shared privately, never in the repo.

## What it does

1. **Report.** A photo (or a video call with the voice agent) goes in. The model checks it is
   a real city problem, names it, rates its severity and flags danger (then: call 112).
2. **Route.** Waste → MA 48, roads → MA 28, street lighting → MA 33, parks → MA 42,
   anything unclear → a human operator. A German letter is drafted and a response deadline set.
3. **Dedupe.** The same problem within 30 m in the last 30 days merges into one report; each
   extra resident raises its priority. An operator can also merge two reports by hand.
4. **Follow up.** No reaction by the deadline: a reminder, then a phone call to the department.
   The voice agent asks when it will be fixed and records the promised date.
5. **Fix and verify.** A worker takes the job and sends an after-photo; the AI gives an
   opinion and the reporter confirms or returns it. Without a worker, a resident's after-photo
   is checked by the AI. A fix is never approved without a check.
6. **Public record.** Every report and status change is written to the `KaputtRegistry`
   contract on Avalanche Fuji: only a fingerprint and a ~1 km area, never photos, names or
   exact locations. Repair-time stats per department are computed from those events alone.

The department side is simulated for the demo, and the operator can fast-forward time
(**+7 days**) to show reminders and calls.

## Layout and owners

| Folder | What | Owner |
|---|---|---|
| `backend/` | FastAPI, Postgres + PostGIS, agent pipeline, LLM and voice adapters, chain anchoring | backend dev |
| `client/` | Resident and worker PWA (Vite + React + TS) | client dev |
| `admin/` | Department and operator console (Vite + React + TS) | admin dev |
| `chain/` | `KaputtRegistry.sol`, its compiled artifact, build and deploy scripts | backend dev |
| `deploy/` | Docker Compose for the backend server, nginx site config | backend dev |
| `api/` | The contract shared by everyone | all, additive changes only |

## Stack

- **AI:** Claude for photo classification, letters and repair checks; Grok as an automatic
  fallback. Providers are tried in order and can be switched at runtime from the admin.
- **Voice:** Mazed Percept-1 over LiveKit (English): residents report by video call,
  departments are called for a fix date.
- **Chain:** Solidity contract on Avalanche Fuji; the backend writes through a transactional
  outbox (`chain_jobs`), so nothing is lost if the RPC is down.
- **Hosting:** frontends on Vercel (deployed by GitHub Actions); backend and Postgres in
  Docker Compose on the team server behind nginx and Cloudflare.

## Run locally

```bash
cp .env.example .env                     # fill in API keys; change DB_PORT if 5432 is taken
docker compose up -d db                  # Postgres 16 + PostGIS

cd backend && uv sync && uv run uvicorn app.main:app --reload --port 8000
cd backend && uv run pytest -q           # fake providers only, never paid APIs

cd client && npm i && npm run dev        # http://localhost:5173
cd admin  && npm i && npm run dev        # http://localhost:5174/admin/
```

Without keys, set `LLM_VISION=fake`, `LLM_TEXT=fake`, `VOICE=fake`, `CHAIN=fake` in `.env`.
To work on a frontend against the live backend: `BACKEND_URL=https://kaputt-api.wildpost.win npm run dev`.
No backend at all? `npm run mock` serves the contract with Prism on :8000.

After any change to `api/openapi.yaml`, regenerate the types in `client/` and `admin/`:

```bash
npm run types
npx @redocly/cli lint ../api/openapi.yaml
```

## CI/CD

| Workflow | Runs on | Does |
|---|---|---|
| `.github/workflows/backend.yml` | push to `main` touching `backend/`, `chain/`, `deploy/` | tests with PostGIS, then SSH to the server: `git pull`, rebuild, recreate the container, wait until `/api/health` reports the new commit |
| `.github/workflows/deploy.yml` | push to `main` touching `client/`, `admin/`, the contract | `vercel build` and `vercel deploy --prebuilt --prod` for both apps |

Both can be started by hand from the Actions tab. Each frontend's `middleware.ts` forwards
`/api/*` and `/uploads/*` to `BACKEND_URL` (default `https://kaputt-api.wildpost.win`), so
the apps use relative paths.
