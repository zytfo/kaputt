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
