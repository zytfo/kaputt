# Deploying the backend with Docker Compose

`deploy/compose.yml` runs two containers: `db` (Postgres 16 with PostGIS, not published)
and `backend` (published on `127.0.0.1:8000` for nginx on the host).

## 1. Start

```bash
git clone https://github.com/zytfo/kaputt && cd kaputt
cp deploy/db.env.example deploy/db.env             # set POSTGRES_PASSWORD
cp deploy/backend.env.example deploy/backend.env   # the same password in DATABASE_URL, plus the keys
docker compose -f deploy/compose.yml up -d --build
docker compose -f deploy/compose.yml logs -f backend
curl localhost:8000/api/health
```

The backend creates its tables at start. Run one backend container only: the follow-up
scheduler and the chain anchor run inside it.

## 2. Move the current data (optional)

Keeps the same reports and report ids as on the Fuji chain. Without it the backend starts
empty and moves its report ids past the ones already on the chain.

```bash
# laptop
docker exec kaputt-db-1 pg_dump -U kaputt -Fc --no-owner kaputt > kaputt.dump
tar czf uploads.tgz -C backend uploads
scp kaputt.dump uploads.tgz server:kaputt/

# server, in kaputt/
docker compose -f deploy/compose.yml stop backend
docker compose -f deploy/compose.yml cp kaputt.dump db:/tmp/kaputt.dump
docker compose -f deploy/compose.yml exec db pg_restore -U kaputt -d kaputt --clean --if-exists --no-owner /tmp/kaputt.dump
tar xzf uploads.tgz && docker compose -f deploy/compose.yml cp uploads/. backend:/data/uploads/
docker compose -f deploy/compose.yml start backend
```

Errors about the `postgis` extension or `spatial_ref_sys` during `pg_restore` are harmless.

## 3. nginx, DNS, frontends

- nginx in Docker: start the backend on nginx's network with
  `PROXY_NETWORK=<net> docker compose -f deploy/compose.yml -f deploy/compose.proxy.yml up -d`,
  copy `deploy/nginx.conf` next to the other site configs, `nginx -t`, `nginx -s reload`.
- Cloudflare: `A` record `kaputt-api` → server IP, proxied (orange cloud); TLS ends at
  Cloudflare, nginx listens on 80 (SSL mode Flexible for this host).
- Vercel, both projects: `BACKEND_URL=https://kaputt-api.wildpost.win`, then redeploy.
- Stop any other backend using the same chain wallet first.

## Updating

```bash
git pull && docker compose -f deploy/compose.yml up -d --build backend
```

## CI/CD

Every push to `main` that touches the backend is tested and deployed automatically
(`.github/workflows/backend.yml`):

1. **Test.** GitHub starts a throwaway Postgres and runs the whole test suite. If any test
   fails, nothing is deployed.
2. **Deploy.** GitHub connects to the server over SSH, runs `git pull`, builds a new image
   and recreates the backend container. The database and photos live in their own volumes
   and are not touched.
3. **Check.** GitHub waits until `https://kaputt-api.wildpost.win/api/health` reports the new
   commit in `version`. If it does not within 2.5 minutes, the run fails.

To deploy by hand: Actions → Backend → Run workflow.
