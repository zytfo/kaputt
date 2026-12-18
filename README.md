# Kaputt

An AI agent that takes a city issue (broken bin, pothole, dead street light) from a
citizen's photo or phone call all the way to a verified fix.

- Product spec: [`SPEC.md`](SPEC.md)
- API contract (source of truth): [`api/openapi.yaml`](api/openapi.yaml)

## Layout and owners

| Folder | What | Owner |
|---|---|---|
| `backend/` | FastAPI, Postgres, LLM providers, agent pipeline | backend dev |
| `client/` | Citizen PWA (Vite + React + TS) | client dev |
| `admin/` | Department + operator UI (Vite + React + TS) | admin dev |
| `chain/` | Solidity contracts for Avalanche Fuji (phase 2) | admin dev |
| `api/` | The contract shared by everyone | all three, additive changes only |

## Run locally

```bash
cp .env.example .env                     # fill in API keys; change DB_PORT if 5432 is taken
docker compose up -d db                  # Postgres 16 + PostGIS

cd backend && uv sync && uv run uvicorn app.main:app --reload --port 8000
cd backend && uv run pytest -q

cd client && npm i && npm run dev        # http://localhost:5173
cd admin  && npm i && npm run dev        # http://localhost:5174/admin/
```

No backend yet? Mock it from the contract (same port, same paths):

```bash
cd client && npm run mock                # Prism on :8000
```

After any change to `api/openapi.yaml`, regenerate types in `client/` and `admin/`:

```bash
npm run types
npx @redocly/cli lint ../api/openapi.yaml
```

## Demo behind ngrok

```bash
(cd client && npm run build) && (cd admin && npm run build)
cd backend && uv run uvicorn app.main:app --port 8000   # serves client at / and admin at /admin
ngrok http 8000 --url=<your-static-domain>.ngrok-free.app
```

## Deploy the frontends to Vercel

Two Vercel projects from this repo, one per app:

| Project | Root Directory | URL paths |
|---|---|---|
| client | `client` | `/` (reporter), `/worker` |
| admin | `admin` | `/admin/` (`/` redirects there) |

Framework preset Vite; `vercel.json` in each folder sets the build and the SPA routes.
`middleware.ts` in each folder forwards `/api/*` and `/uploads/*` to the backend, so the apps
keep using relative paths. Set `BACKEND_URL` in each project (defaults to
`https://kaputt-api.wildpost.win`). The backend runs on the team server with Docker Compose,
see `deploy/README.md`.

```bash
cd client && vercel --prod   # first run: link a new project, Root Directory = client
cd admin  && vercel --prod   # Root Directory = admin
```
