# backend/ — agent instructions

Owner: backend dev. Read `../SPEC.md` (§3–§9) and `../api/openapi.yaml` first.

## Commands
```bash
uv sync                                              # install (Python 3.12)
uv run uvicorn app.main:app --reload --port 8000     # run (needs `docker compose up -d db`)
uv run pytest -q                                     # tests (use database kaputt_test, created automatically)
```

## Rules
- Implement `../api/openapi.yaml` exactly: paths, field names, enums, status codes, and the
  error shape `{"detail": str, "code": str}` (raise `app.errors.ApiError`).
- Pydantic models in `app/models.py` mirror the contract's schemas, with the same names.
- SQL is raw psycopg 3; the schema is `schema.sql`, applied on startup (`create ... if not exists`).
- Every timestamp written comes from the virtual clock (`app/clock.py`), never `now()` in SQL.
- Every agent action writes a `report_events` row (`app/events.py`); feeds and SSE read from it.
- LLM calls go through `app/adapters/llm` only; never import a provider SDK from agent code.
  Model IDs come from env.
- Tests run on fake providers (see `tests/conftest.py`); they must never call a paid API.
- Write a failing test before the code that makes it pass.
- Never import from `client/`, `admin/` or the frontends' build output in backend code or tests.

## Where things are
- `app/agent/pipeline.py`: intake → classify → address → dedupe (30 m, 30 days, advisory lock
  per category) → merge or file (route, SLA, German letter, events).
- `app/agent/follow_up.py`: the scheduler. Reminder, then a department call; releases worker
  claims idle for 2 days. `app/agent/verify.py`: resident after-photo check (never approves
  without a model). `app/agent/worker.py`: claim, proof with an advisory AI check, reporter review.
- `app/agent/merge.py`: operator merge. `app/agent/status.py`: the only way to change a status.
- `app/voice/`: Mazed Percept-1 over LiveKit. `citizen.py` (show and tell: `file_report`,
  `check_my_reports`, `end_call`), `department.py` (`record_outcome`, `end_call`), `host.py`
  (joins the room, ends on hang-up, the person leaving or 15 minutes).
- `app/agent/anchor.py` + `app/adapters/chain.py`: a DB trigger fills `chain_jobs`; the anchor
  loop sends them to Fuji in order with backoff. Reads from the public RPC are paced and retried
  on 429 (100 blocks per `eth_getLogs`). `app/agent/chain_stats.py` computes department stats
  from chain events only.
- `app/adapters/llm/`: providers tried in order, one retry each, 30 s timeout; `LlmUnavailable`
  when all fail. The fake provider is used only when named explicitly.

## Deploy
- `Dockerfile` builds from the repo root (it needs `chain/KaputtRegistry.json`); one container,
  because the scheduler and the anchor run inside the app process.
- `../deploy/compose.yml` runs `db` (PostGIS) and `backend`; `compose.proxy.yml` joins nginx's
  network as `kaputt-backend`. See `../deploy/README.md`.
- `/api/health` reports `version` (the built commit); the deploy waits for it.
