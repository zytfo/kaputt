# Agent instructions (whole repo)

- Read `SPEC.md` and `api/openapi.yaml` before changing anything.
- Each person owns one folder (see README). Edit only the folder you were asked to work in.
- `api/openapi.yaml` is the contract between backend, client and admin. Changes must be
  additive (new optional fields, new endpoints). Renames and removals need agreement from
  all three people. Validate with `npx @redocly/cli lint api/openapi.yaml`.
- Every file in this repo, including comments, docs, commit messages and UI copy, is in English.
- Never commit `.env` or private keys.

## Hackathon workflow

1. Sync with `origin/main` before editing. Keep commits small and stage only your changes.
2. Run the fastest checks that cover the change. For client and admin code, run
   `npm run build`, `npm run lint` and the relevant browser checks. For backend code,
   run focused `uv run pytest -q` tests with fake providers. For docs alone, review the
   diff and run `git diff --check`.
3. Once those checks pass, push directly to `main` without a PR. If another push
   lands first, integrate it, recheck affected code and retry. Never force-push.
4. After pushing, run the full relevant suite while deployment proceeds. Use isolated
   data for writes. Report failures promptly and follow up with a small fix.
5. For each affected Vercel app, automatically check the deployment against the pushed
   commit and smoke-test the live [client](https://kaputt-client.vercel.app/),
   [worker](https://kaputt-client.vercel.app/worker) or
   [admin](https://kaputt-admin.vercel.app/admin/). For the backend, the `Backend` workflow
   must be green and `https://kaputt-api.wildpost.win/api/health` must report the pushed
   commit in `version`. Verify the changed behavior or build version. A successful push or
   HTTP 200 alone cannot confirm the release.
   Report the commit, test results and deployment status separately. If verification
   is blocked, say what could not be checked.

For optional backend features, agree on an additive capability flag in the API
contract. Advertise it only when the endpoint is ready. Clients should discover it
at runtime and keep the existing flow when absent, so the backend can enable a
feature without a coordinated frontend redeploy.

## Live system

| What | Where |
|---|---|
| Resident app | https://kaputt-client.vercel.app (`/`, `/reports`, `/city`) |
| Worker app | https://kaputt-client.vercel.app/worker |
| Admin console | https://kaputt-admin.vercel.app/admin/ (needs the admin token) |
| Backend | https://kaputt-api.wildpost.win (`/api/health`, `/voice-test`) |
| Chain | `KaputtRegistry` on Avalanche Fuji, `0x876a756B2C6c2e207631e6fC26B9b629392D5744` |

- Deploys are automatic on push to `main`: `deploy.yml` for client and admin (Vercel),
  `backend.yml` for the backend (tests, then SSH to the server, Docker Compose). Do not deploy
  by hand with the Vercel CLI or on the server unless the workflow is broken.
- The frontends reach the backend through their `middleware.ts` (`BACKEND_URL`, default
  `https://kaputt-api.wildpost.win`). Use relative `/api` and `/uploads` paths in app code.
- Only one backend may run against the Fuji wallet at a time. Never start a second one
  (a laptop, a test container) with `CHAIN=fuji` and the real `FUJI_PRIVATE_KEY`: both would
  send the same transactions. Local work uses `CHAIN=fake`.
- Report ids are permanent on-chain. Demo resets keep the id sequence moving forward; never
  restart it (`truncate ... restart identity`, `setval` to a lower value).
- Server secrets live in `deploy/backend.env` and `deploy/db.env` on the server only. GitHub
  holds `VERCEL_TOKEN` and the deploy SSH key as secrets. None of them go in the repo or a chat.
- The demo has a virtual clock (`+7 days` in the admin). Times shown to users and written by
  the agent come from it, so do not compare them with the wall clock.
- Capability flags already in use: `report_preview` (`/api/health`), `show_and_tell` and
  `live_department_calls` (`/api/voice/status`). The voice agent speaks English only.
