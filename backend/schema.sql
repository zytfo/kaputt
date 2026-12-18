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

-- Worker app: a device-local worker claims a job, sends proof, the reporter reviews it.
alter table reports add column if not exists assignee_worker_id text;
alter table reports add column if not exists claimed_at timestamptz;

create table if not exists proofs (
  id          bigserial primary key,
  report_id   bigint not null references reports(id),
  worker_id   text not null,
  attempt_id  uuid not null unique,     -- makes upload retries safe
  photo_url   text not null,
  ai_fixed    boolean,                  -- advisory check by the vision model; null if unavailable
  ai_reason   text,
  review      text not null default 'pending',   -- pending | returned | confirmed
  review_note text,
  created_at  timestamptz not null
);
create index if not exists proofs_report_idx on proofs (report_id, id);

alter table reports add column if not exists merged_into_id bigint references reports(id);
