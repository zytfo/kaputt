# Deploying the backend with Docker Compose

The server needs Docker and a Postgres **with PostGIS** (the schema runs
`create extension postgis`; `postgis/postgis:16-3.4` works). The backend creates its tables at start.

## 1. Database

```sql
create user kaputt with password '...';
create database kaputt owner kaputt;
\c kaputt
create extension postgis;   -- needs a superuser once
```

Move the current data so report ids stay the same as on the Fuji chain (from a laptop
with the local database):

```bash
docker exec kaputt-db-1 pg_dump -U kaputt -Fc --no-owner kaputt > kaputt.dump
scp kaputt.dump server:
ssh server 'pg_restore --no-owner -d postgresql://kaputt:...@localhost:5432/kaputt kaputt.dump'
```

Without a copy, a fresh database also works: the anchor reads the chain at start and
moves the report id sequence past every id already filed.

## 2. Backend

```bash
git clone https://github.com/zytfo/kaputt && cd kaputt
cp deploy/backend.env.example deploy/backend.env   # fill in the secrets
docker compose -f deploy/compose.yml up -d --build
docker compose -f deploy/compose.yml logs -f backend
```

- Postgres on the host: `DATABASE_URL=...@host.docker.internal:5432/kaputt`, and allow
  connections from the Docker network in `pg_hba.conf` / `listen_addresses`.
- Postgres in another compose project: uncomment `networks` in `compose.yml` and use its
  service name as the host.
- Photos live in the `uploads` volume. To keep the old ones:
  `docker compose cp backend/uploads/. backend:/data/uploads/`.

## 3. DNS and the frontends

- nginx on the host: copy `deploy/nginx.conf` to `sites-available`, enable it, then
  `certbot --nginx -d kaputt-api.wildpost.win`. It keeps the live feed (SSE) unbuffered and
  allows 15 MB photos.
- Cloudflare: an `A` record `kaputt-api` → the server IP, **DNS only** (grey cloud), so
  certbot can get its certificate.
- Vercel, both projects: `BACKEND_URL=https://kaputt-api.wildpost.win`, then redeploy
  (Actions → Deploy to Vercel → Run workflow).
- Stop the laptop backend first: two backends on the same chain wallet would send the
  same transactions twice.

## Updating

```bash
git pull && docker compose -f deploy/compose.yml up -d --build
```

Run one backend container only: the follow-up scheduler and the chain anchor run inside it.
