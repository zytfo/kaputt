# Kaputt — Project Spec

> An AI agent that takes a city issue (broken bin, pothole, dead street light)
> from a citizen's photo or phone call all the way to a verified fix.
>
> Pitch line: *"Sag's Wien takes complaints. Kaputt gets them fixed."*

Built for a one-day AI agent hackathon (build window 12:00–18:00, team of 3).
Free credits on-site for Grok models, Grok Build, Grok Bot and Mazed. We also have Claude credits, so **Claude is the default LLM** and Grok is a ready switch.

---

## 1. Goals and non-goals

### Goals
- **Zero-effort reporting.** The citizen sends a photo (or calls) and does nothing else: no category picker, no department picker, no form.
- **The agent owns the full loop:** classify → route → dedupe → draft → submit → follow up → verify.
- **Two intake channels, one pipeline:** the mobile web app (PWA) and a voice call both go through the same `create_report()`.
- **Transparency:** every agent action is an event in a timeline that the citizen, the department and the operator all see.
- **Optional crypto layer:** a tamper-proof public record of reports and resolution times, plus citizen rewards (see §9).

### Non-goals (for the hackathon)
- No integration with real city systems. The "department" is a mock admin UI, and the demo must say so.
- No user accounts beyond a device-local anonymous ID (plus an optional phone number for SMS).
- No native mobile app. A PWA is enough.
- No use of the City of Vienna's name, logo or visual identity. We must not look like an official city service.

### Prize tracks we target
| Track | How we qualify |
|---|---|
| **Main prize** (best overall agent) | The agent runs a real-world process end to end, autonomously |
| **Mazed** (voice/video call agent) | Inbound voice reporting + the agent phones the department to chase a stale report |
| **Crypto** (Crypto Club Vienna / Team1) | On-chain report registry + rewards on Avalanche Fuji (Team1 is Avalanche's builder community) |

Check with the organisers before 12:00 whether a single project can win more than one prize.

---

## 2. Actors

| Actor | Role |
|---|---|
| **Citizen** | Reports a problem via app or phone; later confirms the fix with an "after" photo |
| **Agent** | Classifies, routes, dedupes, drafts, submits, follows up, verifies |
| **Department** | Receives reports, marks them in progress / resolved / rejected (mock admin) |
| **Operator** | City-wide view: map, live agent feed, stats |

Vienna departments used for routing (static lookup table):

| Category | Department |
|---|---|
| `waste` — bins, litter, street cleaning | MA 48 |
| `road` — potholes, pavement, signs | MA 28 |
| `lighting` — street lights | MA 33 |
| `park` — benches, playgrounds, trees in parks | MA 42 |
| `other` | Operator queue (manual) |

---

## 3. Architecture

```
┌──────────────────┐  ┌──────────────┐  ┌──────────────────────┐
│ client/          │  │ Phone call   │  │ admin/               │
│ Citizen PWA      │  │ (Mazed)      │  │ Department + Operator│
│ photo + geo      │  │              │  │                      │
└────────┬─────────┘  └──────┬───────┘  └──────────┬───────────┘
         │ REST              │ webhooks            │ REST + SSE
         ▼                   ▼                     ▼
┌──────────────────────────────────────────────────────────────┐
│                backend/  (Python, FastAPI)                   │
│  /api/reports   /api/voice/*   /api/admin/*   /api/events    │
│                                                              │
│  Agent pipeline (Claude / Grok + tools)                      │
│  classify → route → dedupe → draft → submit                  │
│  follow_up (scheduler / +7 days) → verify                    │
└──────┬───────────────┬────────────────┬───────────────┬──────┘
       ▼               ▼                ▼               ▼
  PostgreSQL       File storage     Mazed API      Avalanche Fuji
  + PostGIS        (photos)         (calls)        (registry, §9)
```

### Stack
| Layer | Choice | Why |
|---|---|---|
| Backend | **Python 3.12, FastAPI, uvicorn** | Async, Pydantic validation, auto-generated OpenAPI that the frontends consume |
| DB access | **psycopg 3** (async) with raw SQL, or SQLAlchemy 2 if the backend dev prefers | Raw SQL keeps PostGIS queries simple; no ORM learning curve under time pressure |
| DB | **PostgreSQL 16 + PostGIS** | Geo queries for dedupe. Local: Docker. Hosted: Neon or Railway (both support PostGIS) |
| Migrations | A single `backend/schema.sql`, applied on startup | Alembic is overkill for one day |
| LLM | **Multi-provider** (§6.1): **Claude by default**, Grok / OpenAI / fake as drop-in switches, chosen per step (vision vs text) | We have Claude credits now; Grok credits arrive on-site, and switching is one env var or one click in the admin |
| Voice | **Mazed, after the base works** (§6.2). Until then `FakeVoice` | Prize track, but its integration is still unclear; it must not block the core |
| Chain | **web3.py** + a Solidity contract (Foundry) on Avalanche Fuji | Crypto track |
| Photos | Saved to `backend/uploads/` and served by FastAPI under `/uploads`, behind a `Storage` adapter | Zero setup; swap for S3/R2 later if needed |
| Client | **Vite + React + TypeScript**, PWA plugin, react-leaflet | Fast setup, camera + GPS via browser APIs |
| Admin | **Vite + React + TypeScript**, react-leaflet | Same stack as the client, so the two can share snippets |
| API contract | **`api/openapi.yaml`** is the source of truth; `openapi-typescript` generates TS types; **Prism** mocks it | Frontends work from minute one without waiting for the backend |
| Python tooling | **uv** | Fast installs, one lockfile |
| Demo hosting | **Run on a laptop, expose with ngrok** (§4.2). A server deploy (Railway, or Render + Neon) is optional | No deploy work on the day; one public HTTPS URL |

### Key design decisions
1. **Fixed pipeline, not a free-roaming agent.** Every step is a function; the LLM is called *inside* the steps that need judgment. This is predictable on stage and easy to debug.
2. **The event log is the backbone.** Every action writes a row to `report_events`. The citizen timeline, the operator's live feed and the audit trail all read from it.
3. **Live updates via Server-Sent Events.** `GET /api/events/stream` pushes every new `report_events` row (Postgres `LISTEN/NOTIFY` → SSE). Polling every 2 s is an acceptable fallback if SSE gets in the way.
4. **Adapters for everything external** (LLM, voice, chain, storage). Each has a fake implementation, so nobody blocks on a third-party API, and the active provider can be switched at runtime from the admin (`PATCH /api/admin/providers`).
5. **Contract first.** `api/openapi.yaml` was agreed before the build. The frontends mock it with Prism from 12:00; the backend implements it with Pydantic models that mirror its schemas. Changes: additive is fine, renames/removals need agreement of all three.
6. **Simulated time.** Follow-ups depend on "N days passed". The admin has a **"+7 days"** button that advances a virtual clock and runs the scheduler. Say so openly in the demo.
7. **One origin.** In the demo the backend also serves the built client (`/`) and admin (`/admin`), so one ngrok tunnel covers the citizen's phone, the admin screen and Mazed's tool calls, with no CORS.

---

## 4. Repository layout

```
kaputt/
├── SPEC.md
├── api/
│   └── openapi.yaml            # THE contract between backend, client and admin
├── docker-compose.yml          # postgres + postgis for local dev
├── .env.example                # see §4.3
│
├── backend/                    # owner: backend dev
│   ├── pyproject.toml          # uv
│   ├── schema.sql
│   ├── seed.py                 # 20–30 Vienna reports for the demo map
│   └── app/
│       ├── main.py             # FastAPI app, CORS, routers, /uploads, serves client/dist at / and admin/dist at /admin
│       ├── config.py           # pydantic-settings
│       ├── db.py               # psycopg pool, LISTEN/NOTIFY helper
│       ├── models.py           # Pydantic schemas shared by all routes
│       ├── clock.py            # virtual clock (now() + offset_days)
│       ├── routes/
│       │   ├── reports.py
│       │   ├── voice.py
│       │   ├── admin.py
│       │   └── events.py       # SSE stream
│       ├── agent/
│       │   ├── pipeline.py     # create_report(), on_status_change(), run_follow_ups()
│       │   ├── classify.py
│       │   ├── route.py
│       │   ├── dedupe.py
│       │   ├── draft.py
│       │   ├── follow_up.py
│       │   ├── verify.py
│       │   └── prompts.py
│       └── adapters/
│           ├── llm/            # base.py, openai_compat.py (Grok/OpenAI), anthropic.py (Claude), fake.py
│           ├── voice.py        # MazedVoice, FakeVoice
│           ├── chain.py        # FujiChain, FakeChain
│           └── storage.py      # LocalStorage
│
├── client/                     # owner: client dev
│   ├── package.json
│   └── src/
│       ├── api/                # generated types + fetch wrappers
│       ├── pages/Report.tsx
│       ├── pages/MyReports.tsx
│       └── pages/ConfirmFix.tsx
│
├── admin/                      # owner: admin dev
│   ├── package.json
│   └── src/
│       ├── api/
│       ├── pages/Department.tsx
│       └── pages/Operator.tsx  # map, live feed, stats, +7 days
│
└── chain/                      # Solidity, owner: admin dev (see §11)
    ├── foundry.toml
    ├── src/KaputtRegistry.sol
    └── script/Deploy.s.sol
```

### 4.1 Local dev
```bash
docker compose up -d db                       # postgres+postgis on :5432
cd backend && uv sync && uv run uvicorn app.main:app --reload --port 8000
cd client  && npm i && npm run dev            # :5173, proxies /api and /uploads to :8000
cd admin   && npm i && npm run dev            # :5174, same proxy

# frontends, before the backend exists: mock the contract on :8000 instead
npx @stoplight/prism-cli mock api/openapi.yaml --port 8000

# types (in client/ and admin/), re-run when api/openapi.yaml changes
npx openapi-typescript ../api/openapi.yaml -o src/api/schema.ts
```
Both Vite configs proxy `/api` and `/uploads` to `http://localhost:8000`, so the frontends always call relative URLs (`fetch("/api/reports")`). The same code then works behind ngrok with zero config.

### 4.2 Demo setup with ngrok
```bash
cd client && npm run build                     # → client/dist, served by FastAPI at /
cd admin  && npm run build                     # → admin/dist, served at /admin (Vite base: "/admin/")
cd backend && uv run uvicorn app.main:app --port 8000
ngrok http 8000 --url=<your-static-domain>.ngrok-free.app
```
- **One tunnel, one URL**: phone → `https://…/`, admin screen → `https://…/admin`, Mazed tools → `https://…/api/voice/tools/*`.
- **Why HTTPS matters**: browsers only allow geolocation (and camera APIs) on secure origins, so the phone must use the ngrok URL, not a LAN IP.
- **Claim a free static ngrok domain early.** Otherwise the URL changes on every restart and you have to reconfigure Mazed.
- The free plan shows an interstitial "You are about to visit…" page to browsers once; click through on the demo phone during rehearsal. API calls from non-browser clients (Mazed) are not affected; if they are, send the `ngrok-skip-browser-warning: 1` header.
- Keep a mobile hotspot as a backup for the venue Wi-Fi.

### 4.3 Environment (`.env.example`)
```bash
DATABASE_URL=postgresql://kaputt:kaputt@localhost:5432/kaputt
PUBLIC_BASE_URL=https://<your-static-domain>.ngrok-free.app   # used in SMS links and photo URLs for LLMs

# providers (switchable at runtime from the admin, §6.1)
LLM_VISION=anthropic       # anthropic | grok | openai | fake
LLM_TEXT=anthropic
LLM_FALLBACK=anthropic,grok
VOICE=fake                 # mazed | fake
CHAIN=fake                 # fuji | fake

ANTHROPIC_API_KEY=
ANTHROPIC_VISION_MODEL=claude-opus-5-5
ANTHROPIC_TEXT_MODEL=claude-opus-5-5     # claude-sonnet-5-5 or claude-haiku-5-5 if latency matters more

XAI_API_KEY=               # on-site credits
XAI_VISION_MODEL=          # pick from GET https://api.x.ai/v1/models on-site
XAI_TEXT_MODEL=
OPENAI_API_KEY=
OPENAI_MODEL=

VOICE_TOOL_SECRET=change-me   # Mazed sends it as X-Kaputt-Secret
MAZED_API_KEY=                # only if Mazed exposes an outbound-call API
MAZED_AGENT_ID=

FUJI_RPC_URL=https://api.avax-test.network/ext/bc/C/rpc
FUJI_CHAIN_ID=43113
FUJI_PRIVATE_KEY=             # agent wallet, testnet only, never commit
REGISTRY_ADDRESS=
EXPLORER_TX_URL=https://testnet.snowtrace.io/tx/
```

`docker-compose.yml`:
```yaml
services:
  db:
    image: postgis/postgis:16-3.4
    environment:
      POSTGRES_USER: kaputt
      POSTGRES_PASSWORD: kaputt
      POSTGRES_DB: kaputt
    ports: ["5432:5432"]
```

---

## 5. Data model (`backend/schema.sql`)

```sql
create extension if not exists postgis;

-- status: new | routed | in_progress | resolved | verified | rejected
create table if not exists reports (
  id               bigserial primary key,
  created_at       timestamptz not null default now(),
  status           text not null default 'new',
  category         text,            -- waste | road | lighting | park | other
  department       text,            -- MA48 | MA28 | MA33 | MA42 | OPERATOR
  severity         text,            -- low | medium | high | urgent
  location         geography(point) not null,
  address          text,
  description_raw  text,            -- what the citizen said/wrote
  description_ai   text,            -- agent's summary of the photo
  letter_de        text,            -- formal German letter sent to the department
  photo_before_url text,
  photo_after_url  text,
  reporter_count   int not null default 1,
  priority         int not null default 0,
  source           text not null,   -- app | voice
  title            text,            -- short agent-written title, e.g. "Broken bin"
  rejection_reason text,
  updated_at       timestamptz not null default now(),
  due_at           timestamptz,     -- next follow-up check (virtual time)
  reminders_sent   int not null default 0,
  chain_tx_hash    text             -- §9
);

create table if not exists departments (
  code  text primary key,           -- MA48 | MA28 | MA33 | MA42 | OPERATOR
  name  text not null,
  phone text                        -- number the agent calls for follow-ups (a judge's phone on stage)
);
insert into departments (code, name) values
  ('MA48', 'Waste management & street cleaning'),
  ('MA28', 'Roads'),
  ('MA33', 'Street lighting'),
  ('MA42', 'Parks'),
  ('OPERATOR', 'Manual queue')
on conflict do nothing;

create table if not exists report_subscribers (  -- everyone who reported the same issue
  report_id  bigint references reports(id),
  citizen_id text not null,         -- anonymous device ID
  phone      text,
  wallet     text,                  -- optional, §9
  primary key (report_id, citizen_id)
);

-- type: created | classified | routed | duplicate_merged | submitted |
--       status_changed | reminder_sent | call_started | call_finished |
--       verify_requested | verified | verify_failed | rejected | chain_anchored
create table if not exists report_events (
  id         bigserial primary key,
  report_id  bigint references reports(id),
  type       text not null,
  actor      text not null,         -- agent | citizen | department | operator
  message    text not null,         -- human-readable line for the feeds
  payload    jsonb,
  created_at timestamptz not null default now()
);

create table if not exists calls (
  id         bigserial primary key,
  report_id  bigint references reports(id),
  direction  text not null,         -- inbound | outbound
  transcript text,
  summary    text,
  outcome    text,                  -- e.g. "fix promised by Thursday"
  promised_date date,
  external_call_id text,            -- the voice platform's call id
  created_at timestamptz not null default now()
);

create table if not exists app_clock (  -- simulated time for the demo
  id          int primary key default 1,
  offset_days int not null default 0
);
insert into app_clock (id, offset_days) values (1, 0) on conflict do nothing;

-- Note: the backend always writes created_at/updated_at explicitly from clock.now()
-- (virtual time), so timelines jump forward after "+7 days". The defaults are a fallback.

-- push every new event to the SSE stream
create or replace function notify_event() returns trigger as $$
begin
  perform pg_notify('report_events', row_to_json(new)::text);
  return new;
end $$ language plpgsql;

drop trigger if exists report_events_notify on report_events;
create trigger report_events_notify after insert on report_events
  for each row execute function notify_event();
```

---

## 6. Agent pipeline (backend)

| Step | Input → output | LLM? |
|---|---|---|
| `classify` | photo + text → `Classification{category, severity, description_ai, is_valid_issue, is_dangerous}` (structured output) | Yes (vision) |
| `route` | category → department | No (lookup table) |
| `dedupe` | same category within 30 m in the last 30 days → existing report id or `None` | PostGIS; LLM compares photos only if there are several candidates |
| `draft` | report → formal German letter (`letter_de`) | Yes |
| `submit` | report → visible in the department queue, status `routed` | No |
| `follow_up` | stale report → reminder, then outbound call via Mazed | Yes + Mazed |
| `verify` | before + after photo → `VerifyResult{fixed, reason}` | Yes (vision) |

Follow-up SLAs (virtual days before the first reminder): `urgent` 1, `road` 2, `lighting` 3, everything else 7. If the reminder gets no reaction within 2 more days, the agent calls.

### Entry points
```python
# app/agent/pipeline.py
async def create_report(intake: ReportIntake) -> Report:
    """Shared by the app (POST /api/reports) and voice (POST /api/voice/tools/create-report)."""

async def on_status_change(report_id: int, status: str, reason: str | None) -> None:
    """Called when the department clicks in the admin; notifies citizens, asks for an 'after' photo."""

async def run_follow_ups() -> None:
    """Finds reports whose due_at < clock.now(); sends reminders or starts calls.
    Runs every minute (asyncio background task) and on POST /api/admin/clock/advance."""

async def verify_fix(report_id: int, after_photo_url: str) -> VerifyResult: ...
```

### Dedupe query
```sql
select id from reports
where category = %(category)s
  and status not in ('verified', 'rejected')
  and created_at > %(now)s - interval '30 days'
  and ST_DWithin(location, ST_MakePoint(%(lng)s, %(lat)s)::geography, 30)
order by created_at
limit 5;
```

### 6.1 LLM: multi-provider
Every LLM call goes through one interface. Two slots, configured separately, because the best vision model and the best text model may come from different providers:

| Slot | Used by | Default |
|---|---|---|
| `llm_vision` | `classify`, `verify`, photo comparison in `dedupe` | `anthropic` |
| `llm_text` | `draft`, call summaries, citizen messages, `outbound-context` | `anthropic` |

```python
# app/adapters/llm/base.py
class LlmProvider(Protocol):
    name: str
    async def complete_json(self, *, system: str, user: str, images: list[str],
                            schema: type[BaseModel]) -> BaseModel: ...
    async def complete_text(self, *, system: str, user: str) -> str: ...
```

Implementations:
| Name | Class | How |
|---|---|---|
| `anthropic` (default) | `AnthropicProvider` | `anthropic` SDK; structured output by forcing a single tool whose `input_schema` is the Pydantic JSON schema |
| `grok` | `OpenAICompatProvider(base_url="https://api.x.ai/v1", key=XAI_API_KEY)` | `openai` SDK; structured output via `response_format={"type": "json_schema", ...}` from the Pydantic model |
| `openai` | `OpenAICompatProvider(base_url=None, key=OPENAI_API_KEY)` | Same class, different base URL |
| `fake` | `FakeProvider` | Canned, deterministic answers keyed by keywords in the text (e.g. "bin" → waste). Zero latency, zero cost; also the fallback in tests |

Rules that make switching painless:
- **Prompts are provider-neutral** and live in `agent/prompts.py`. Steps never import a provider; they call `llm.vision()` / `llm.text()`.
- **Images are passed as base64 data URLs**, not as our own URLs, so it works behind ngrok and localhost.
- **Every step validates the result with Pydantic.** On a validation error or a provider error: retry once, then fall back to the next provider in `LLM_FALLBACK=anthropic,grok`, and write an `error` event so it shows in the live feed.
- **Model IDs come from env, never from code.** Grok model IDs change often; pick them on-site from `GET https://api.x.ai/v1/models`.
- The admin shows the active providers (`GET /api/admin/providers`) and can switch them live (`PATCH`), for example if one provider is slow or out of credits mid-demo.
- **Switch drill before 14:30:** once Grok keys work, run the same 5 test photos through both providers (`LLM_VISION=grok`), compare quality and latency, and keep whichever is better as default. A provider is only "ready" once it passed this drill.
- Pitch angle for the main prize: the agent is model-agnostic and the admin can hot-swap the brain live.

### 6.2 Voice: Mazed (phase 2, after the base)
**Status: deferred.** We build the core (UC1, UC2, UC4 with `FakeVoice`, UC5) first and start Mazed only after the 14:30 checkpoint, once its integration is clear. The contract's `voice` endpoints stay as they are; the backend implements them in phase 2. If Mazed does not work out, we still compete for the main and crypto prizes with no changes to the rest.

What we know: Mazed is a **no-code platform**. You design the agent visually, connect it to tools/actions and knowledge, deploy it to **phone, web or video**, and can plug in your own LLM. Public API docs are still under construction, so the details are confirmed on-site.

Integration model (platform-neutral on purpose):
- **The conversation runs on Mazed.** We configure the Mazed agent's persona and prompt in their UI.
- **The Mazed agent calls our HTTP tools** (contract §7, tag `voice`), authenticated with the `X-Kaputt-Secret` header:
  - `create-report`: the citizen called in; file the report, get back a sentence to say.
  - `report-status`: the citizen asks about an existing report.
  - `outbound-context`: at the start of a follow-up call, fetch the facts and the goal.
  - `log-call-outcome`: at the end of a follow-up call, record what the department said.
- **Outbound calls** (UC4) need a way to make Mazed dial a number. In order of preference:
  1. Mazed's outbound-call API, if it exists → `MazedVoice.start_outbound_call(to, report_id)`.
  2. Otherwise, a Mazed **web/video call link**: the admin's Department tab shows "Kaputt agent wants to talk about report 1042" with a join button (the judge clicks it on stage). Nearly as good on stage.
  3. Last resort: the judge phones the agent's number and the agent asks "which report is this about?", then continues as an outbound call.
- `FakeVoice` logs a fake call with a canned transcript, so UC4 works end to end before Mazed is set up.
- Language: start in **English** for the demo (judges); German is a nice extra if Mazed supports it.

### 6.3 Chain
```python
class Chain(Protocol):  # §9
    async def anchor_report(self, report: Report) -> str: ...          # tx hash
    async def anchor_status(self, report_id: int, status: str) -> str: ...
    async def reward(self, wallet: str, amount: int) -> str: ...
```
`FakeChain` returns a fake tx hash. `FujiChain` uses web3.py with the settings from §4.3.

---

## 7. API

**The contract is [`api/openapi.yaml`](api/openapi.yaml).** It has every endpoint, schema, enum, error and an example for the main responses. Do not duplicate it here; read it there.

Overview:
```
# citizen (client/)
POST /api/reports                         submit photo + location → SubmitResult {outcome: created|merged|not_an_issue}
GET  /api/reports?citizen_id=             my reports
GET  /api/reports/{id}                    detail + timeline + calls (also used by admin)
POST /api/reports/{id}/verify             "after" photo → VerifyResult (+ reward)
GET  /api/map/reports?bbox=&status=       light map points (client and admin)

# admin/
GET  /api/admin/reports?department=&status=   queue
POST /api/admin/reports/{id}/status       in_progress | resolved | rejected(+reason)
POST /api/admin/reports/{id}/route        manual routing of `other`
GET  /api/admin/departments               + PATCH /{code} to set the follow-up phone number
GET  /api/admin/events?limit=             initial load of the live feed
GET  /api/admin/stats
GET  /api/admin/clock                     + POST /api/admin/clock/advance {days} ("+7 days")
GET  /api/admin/providers                 + PATCH to switch LLM/voice/chain live
POST /api/admin/reset                     wipe + reseed, for rehearsals

# voice (called by the Mazed agent, header X-Kaputt-Secret)
POST /api/voice/tools/create-report
POST /api/voice/tools/report-status
POST /api/voice/tools/outbound-context
POST /api/voice/tools/log-call-outcome
POST /api/voice/webhook                   raw platform events, stored as-is

# shared
GET  /api/events/stream?report_id=&citizen_id=   SSE: `report_event` messages
GET  /api/health
GET  /uploads/{file}
```

Workflow:
- Validate after every change: `npx @redocly/cli lint api/openapi.yaml`.
- The backend mirrors the schemas as Pydantic models in `app/models.py`. Before the demo, diff the two: `curl localhost:8000/openapi.json` vs `api/openapi.yaml`.

---

## 8. Use cases

### Report lifecycle
```
new → routed → in_progress → resolved → verified
        │           │
        │           └─ (no reaction within the SLA) → follow_up → back to in_progress
        └─ rejected (the agent explains the reason to the citizen)
```

### UC1: report via the app (main flow)
1. The citizen opens the PWA, taps **Report**, takes a photo. GPS is filled in automatically; a comment is optional.
2. Taps **Send**. Nothing else is asked of them.
3. The agent: `classify` (e.g. "broken bin, litter around it, medium") → reverse-geocodes the address → `route` (waste → MA 48) → `dedupe` (UC2) → `draft` the German letter → `submit`.
4. The citizen sees a card: "Sent to MA 48" with the timeline of every step.

Result: the report is `routed` and appears in the MA 48 queue.

### UC2: duplicate
1. A second citizen photographs the same bin.
2. `dedupe` finds an open report of the same category within 30 m.
3. Instead of a new report: the citizen is added to `report_subscribers`, `reporter_count` and `priority` go up, and the event `duplicate_merged` is written.
4. The citizen sees: "3 people already reported this, we added your voice. In progress since 12 Dec."

### UC3: report by phone (Mazed)
For people without a smartphone, older residents and tourists.
1. The citizen calls the Kaputt number.
2. The agent asks what is wrong, then asks for the missing details (exact address, which side of the street, what exactly is broken).
3. The agent reads it back ("Street light out, Praterstraße 12, house side. Correct?") and the citizen confirms.
4. The same `create_report()` runs with `source = voice` and no photo; the address is geocoded to coordinates; the transcript is stored in `calls`.
5. Optional: an SMS with a link to the report card.

### UC4: the department is silent → the agent chases
1. The report stays `routed` past its SLA (on stage: press **+7 days**).
2. The agent sends a polite reminder (an event, plus an email if time allows).
3. Still nothing → the agent **calls** the department's number (on stage: a judge's phone):
   > "Good afternoon, I'm calling about report 1042: a broken bin at Praterstraße 12, filed on 12 December, reported by five residents. Could you tell me the status and an expected date?"
4. The outcome ("crew comes on Thursday") goes into `calls` and the timeline; `due_at` is set to that date.
5. All subscribers are notified: "The department promises a fix by Thursday."

### UC5: resolved → verified
1. The department clicks **Resolved** in the admin.
2. The agent asks the subscribers for an "after" photo.
3. `verify` compares before and after:
   - fixed → `verified`, everyone gets "Erledigt ✓", the chain is updated and rewards are paid (§9);
   - not fixed → back to `in_progress` with the note "citizen reports the issue persists", and the department is notified again.

### UC6: rejected
The department rejects ("private property, not our area"). The agent explains it to the citizen in plain words and suggests the next step (for example, a letter template for the building management).

### UC7: operator view
- A map of all reports (colour = status), with clusters and a heatmap.
- A **live agent feed** from `/api/events/stream`. This is the main screen during the demo.
- Stats: average time to resolve per department, dupes merged, calls made by the agent.

### Edge cases
- **Not an issue** (a selfie, a random photo): `is_valid_issue = false`, ask for a new photo, send nothing.
- **Dangerous** (a downed cable, an open manhole): show the emergency number immediately and mark the report `urgent`.
- **Department unknown** (`other`): goes to the operator queue for manual routing.
- **Bad GPS:** ask the citizen to drag the pin.

### What the agent does vs. what only people do
| Agent | People only |
|---|---|
| Classifies, routes, dedupes | Fix the issue (department) |
| Drafts and submits letters | Mark it resolved or rejected (department) |
| Sends reminders and makes calls | Take the "after" photo (citizen) |
| Verifies the fix from photos | |

---

## 9. Crypto layer (Avalanche Fuji)

Goal: **public, tamper-proof accountability.** Nobody can quietly delete a report or fake a resolution date, and anyone can compute "MA 28 takes 9 days on average" from chain data alone.

Ordered by priority; build P1 only if the core (UC1–UC5) works by about 16:00.

### P1: on-chain report registry (about 1 h)
- Contract `KaputtRegistry` (Foundry, in `chain/`): the backend wallet (the agent) is the only writer.
- Events:
  ```solidity
  event ReportFiled(uint256 indexed id, bytes32 contentHash, bytes32 category,
                    bytes32 department, bytes6 geohash, uint64 timestamp);
  event StatusChanged(uint256 indexed id, bytes32 status, uint64 timestamp);
  ```
- The backend calls it via web3.py from `adapters/chain.py` after `submit` and on every status change, then writes `chain_tx_hash` and a `chain_anchored` event.
- **Privacy:** no photos, names, phone numbers or exact coordinates on-chain. Only a hash of the report content (to prove it was not altered) and a coarse geohash (about a 1 km cell). Explain this in the pitch, because GDPR matters in the EU.
- The client and admin show a "Verified on-chain" badge with a link to the Fuji explorer.

**Built (P1).** `chain/KaputtRegistry.sol`, compiled with py-solc-x. A database trigger queues
every filing and status change in `chain_jobs` in the same transaction, whatever code path
made it. The anchor worker (`backend/app/agent/anchor.py`) sends them in order every few
seconds, retries with backoff and writes `chain_anchored` events. `GET /api/reports/{id}/chain`
returns the trail and `matches` (the database still agrees with the anchored hash). Wallet
and deploy: see `chain/README.md`.

### P2: citizen rewards (about 1 h)
- An ERC-20 token (working name `GRAETZL`), minted only by the agent wallet.
- Rewards: the first reporter of a verified issue gets 10, every duplicate reporter 2, and whoever sends the "after" photo that verifies the fix 5.
- Rewards are paid only on `verified`, which blocks farming with fake reports.
- A wallet is optional: the citizen pastes an address in the app. Without one, points are held off-chain and claimed later.
- Pitch only (do not build): points redeemable at local partners (cafés, museums, public transport).

### P3: crowdfunded improvements (stretch, pitch-only if no time)
- "We want a bench at this bus stop": citizens deposit testnet USDC/AVAX into an escrow contract per proposal.
- Funds are released to the contractor only when the agent (acting as the oracle) marks it `verified`; otherwise they are refunded after a deadline.
- Be honest about the trust assumption: the agent is a centralised oracle. Future work: multi-sig or community confirmation.

### Crypto demo moment
After UC5: the report shows "Erledigt ✓", the explorer opens with the `StatusChanged(verified)` transaction, and the reporter's wallet receives `GRAETZL` live.

---

## 10. Frontend screens

### `client/` — citizen PWA (mobile-first)
1. *Report:* camera button (`<input type="file" accept="image/*" capture="environment">`), auto GPS via `navigator.geolocation` (draggable pin), optional comment, Send. A loading state that streams agent steps ("Analysing photo… Sent to MA 48") looks great on stage.
2. *My reports:* cards with status and timeline (and the on-chain badge if P1 is built). `citizen_id` is a UUID kept in `localStorage`.
3. *Confirm fix:* upload the "after" photo, see the verify result.
4. Optional fields in settings: phone (for SMS), wallet address (for rewards).

#### `client/` — what is still to build (backend ready, see `api/openapi.yaml`)

Already in the client: preview, worker jobs, claim, proof, reporter review, Show & tell.
Each item below is additive; keep the current flow when its data is absent.

1. **On-chain badge in My reports and report detail.** When the report has `chain`, show
   **Verified on-chain** linking to `chain.explorer_url` (Snowtrace). Until then, nothing.
2. **"Check on the blockchain" in report detail.** `GET /api/reports/{id}/chain`:
   - a timeline: the filing and each status change, with its time (`anchored_at`) and a
     link per transaction (`explorer_url`; null on the test ledger, then show no link);
   - `matches: true` → "This record has not been changed since it was filed";
     `false` → a red warning; `null` → "Being recorded…" (also while `pending > 0`);
   - a one-line privacy note: only a fingerprint (hash) and a ~1 km area are public,
     never the photo, text, name or exact location.
   - Live: refresh when a `chain_anchored` event for this report arrives on the stream.
3. **Public "How fast does Vienna fix things?" page** (no login, e.g. `/city`).
   `GET /api/chain/departments`: per department `avg_days_to_fix`, `median_days_to_fix`,
   `fixed`, `open`, `oldest_open_days`, sorted slowest first; caption "Computed only from
   the public blockchain record" with a link to `contract_url`. This is the §9 demo
   moment: "MA 28 takes 9 days on average", and anyone can check it.
4. **Merged reports.** A report with `merged_into` set: show "Merged into report #N"
   with a link, instead of the rejection text.
5. **Proof ids are integers** (`Proof.id`, `ReviewIn.proof_id`); `src/api/field.ts` and
   the demo data still type them as strings.

### `admin/` — two tabs
- *Department:* a queue per department (dropdown MA 48 / MA 28 / MA 33 / MA 42), report detail with photo, AI description and the German letter, buttons **In progress / Resolved / Reject (reason)**, and a phone number field the agent calls.
- *Operator:* map of all reports, live agent feed (SSE), stats, the **+7 days** button and the current virtual date.

#### `admin/` — what is still to build (backend ready, see `api/openapi.yaml`)

All calls send `X-Admin-Token`. Every item below is additive: hide it when its endpoint
or flag says it is off, and keep the current flow.

1. **Department phone (live calls, Mazed).** Show it when `GET /api/voice/status` has
   `live_department_calls: true`.
   - On load, `GET /api/admin/voice/calls` lists calls waiting for the department (a page
     opened or reloaded after the call started). Live, the SSE event `call_started` carries
     `payload.room` and `payload.call_id`.
   - Show an **Incoming call** banner: report title, department, how long it has rung.
     **Answer** → `POST /api/admin/voice/rooms/{room}/token` → join with `livekit-client`
     (microphone only, see the `voice` tag in the contract for the snippet). Percept-1
     briefs the department in English and asks when they will fix it.
   - Show live captions from the `lk.transcription` text stream and a **Hang up** button.
   - The result arrives as `call_finished` (outcome, promised date) and on the report's
     `calls`. Unanswered for 2 minutes: `call_finished` "No answer", retried in 6 h.
2. **Merge duplicates.** In report detail, **Merge into…**: pick another open report
   (e.g. nearby on the map, or by id) → `POST /api/admin/reports/{id}/merge` with
   `{into_report_id}`. The response is the kept report; open it. A merged report shows
   "Merged into #N" (field `merged_into`) and is closed. Errors: 409 `not_mergeable`
   (a report is closed, or a worker holds the duplicate), 400 when it is the same report.
3. **Worker progress.** In report detail, show `assignee: "worker"` as "A worker took
   this job", the `proofs` gallery (photo, AI check, review state and note) and the
   events `claimed`, `proof_submitted`, `review_returned`.
4. **On-chain record (§9 P1).** Show **Verified on-chain** when the report has `chain`
   (link to `chain.explorer_url`). In report detail, `GET /api/reports/{id}/chain` gives
   the full trail: the filing transaction, one transaction per status change, the content
   hash and `matches` (the database still agrees with what was anchored). Show a red
   "Record changed after anchoring" if `matches` is false. New anchors arrive live as
   `chain_anchored` events. On the Operator tab, a department table from
   `GET /api/chain/departments` ("from the blockchain record").
5. **Providers.** The existing providers panel now includes `voice: mazed` and
   `chain: fuji` when they are configured.

---

## 11. Team of 3: who does what

| Person | Owns | Also |
|---|---|---|
| **Client dev** | `client/`: all three screens, camera, GPS, map pin, timeline, PWA manifest | Inbound demo flow on the phone; the "after" photo flow |
| **Admin dev** | `admin/`: department queue, operator map, live feed, stats, +7 days, provider switch | `chain/` and the crypto UI badges (§9), seed data, demo script, backup video |
| **Backend dev** | `backend/`: FastAPI, Postgres, LLM providers + prompts, agent pipeline, web3.py adapter; Mazed tools in phase 2 | ngrok setup, serving the built frontends |

The backend dev is the bottleneck. To protect them:
- **From 12:00:** the frontends run Prism on `api/openapi.yaml` and never wait for the backend. The backend dev switches them to the real server as endpoints land (same port, same paths).
- The admin dev writes and deploys the contract; the backend dev only wires the `Chain` adapter (ABI + address).
- Mazed is phase 2. Whoever has a free moment (usually the admin dev) explores the Mazed platform on the side and writes down how tools and calls work, so the backend dev can wire it quickly after 14:30.
- Every folder has an `AGENTS.md` with its owner and rules (read SPEC.md and api/openapi.yaml first, edit only your folder, contract changes are additive and announced). Coding agents pick it up automatically.

### Timeline
| Time | Backend | Client | Admin |
|---|---|---|---|
| 12:00–12:30 | docker-compose, schema, FastAPI skeleton, models, fake providers, ngrok | Vite scaffold, proxy, types, Prism | Vite scaffold, proxy, types, Prism |
| 12:30–14:30 | classify, route, draft, submit (Claude, fallback chain, Grok switch drill) | Report screen end to end | Department queue + status buttons; explore Mazed on the side |
| **14:30** | **Checkpoint: photo → classify → route → visible in admin, end to end** | | |
| 14:30–15:30 | dedupe, SSE, follow_up with `FakeVoice`, clock, verify | My reports + timeline | Operator map + live feed |
| **15:30** | **Base complete: UC1, UC2, UC4 (fake call), UC5 work end to end** | | |
| 15:30–17:00 | **Phase 2:** Mazed tools + outbound call; chain adapter | Confirm-fix screen, inbound call demo flow, polish | +7 days, stats, provider switch, contract deploy, on-chain badges |
| 17:00–18:00 | **Code freeze.** Build frontends, run everything behind ngrok, seed 20–30 Vienna reports, rehearse the demo 3×, record a backup video | | |

---

## 12. Demo script (about 3 min)

The current, detailed script with roles, a checklist and fallbacks is in [`DEMO.md`](DEMO.md).
The outline below is the original plan.

1. Take a photo of a "broken bin" (bring a prop). The live feed shows: classified → MA 48 → letter drafted → submitted.
2. A teammate photographs the same bin → "duplicate merged, priority raised".
3. Call from the stage: report a dead street light by voice → a pin appears on the map.
4. Press **+7 days** → a judge's phone rings → the agent asks for the status → the judge says "tomorrow" → it appears in the timeline.
5. The department marks it resolved → upload the "after" photo → verified → the on-chain tx and the reward show up live.

Closing line: *"Sag's Wien takes complaints. Kaputt gets them fixed."*

Say openly that the department is simulated and that time was fast-forwarded.

---

## 13. Decisions and open questions

### Decided
| Question | Answer |
|---|---|
| LLM provider | Multi-provider (§6.1). **Claude by default** (we have credits), Grok ready as a switch once on-site credits arrive, OpenAI/fake as extra fallbacks |
| Grok model IDs | Not hard-coded. On-site: `curl -H "Authorization: Bearer $XAI_API_KEY" https://api.x.ai/v1/models`, pick a vision-capable model for `XAI_VISION_MODEL` and a fast one for `XAI_TEXT_MODEL` |
| Mazed | **Phase 2, after the base.** Planned model: Mazed hosts the conversation and calls our HTTP tools (§6.2), with 3 fallbacks for outbound calls |
| Demo language | English for judges; letters to departments in German |
| Chain | Avalanche Fuji C-Chain: chain ID `43113`, RPC `https://api.avax-test.network/ext/bc/C/rpc`, explorer `https://testnet.snowtrace.io` (alt. `https://explorer-test.avax.network/c-chain`). Team1 is Avalanche's builder community, so Avalanche is the safe choice |
| Testnet AVAX | Core testnet faucet (core.app → Tools → Testnet Faucet) or faucet.quicknode.com/avalanche/fuji. Get it **before 12:00**; faucets can require a mainnet balance or a captcha |
| Hosting | Laptop + ngrok, one tunnel (§4.2). Server deploy only if time allows |
| Photo storage | Local disk (`backend/uploads/`), served by FastAPI |
| Auth | None for citizens (anonymous `citizen_id`); admin unprotected (demo); voice tools protected by `X-Kaputt-Secret` |
| API contract | `api/openapi.yaml`, mocked with Prism, validated with Redocly |

### Still open (ask on-site before 12:00)
- [ ] **Mazed (for phase 2):** how to attach HTTP tools to an agent; is there an outbound-call API or only inbound numbers / web / video links; how phone numbers are provisioned; German support.
- [ ] **Grok credits:** rate limits and per-team budget; is image input included.
- [ ] **Prizes:** can one project win several (main + Mazed + crypto)?
- [ ] **Crypto prize:** any required chain or tech, or is Avalanche fine?
- [ ] **Venue network:** does ngrok work on the venue Wi-Fi (some block tunnels)? Test at 10:00, keep a hotspot ready.
