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
   commit and smoke-test the live [client](https://kaputt-client.vercel.app/) or
   [admin](https://kaputt-admin.vercel.app/admin/). Verify the changed behavior or
   build version. A successful push or HTTP 200 alone cannot confirm the release.
   Report the commit, test results and deployment status separately. If verification
   is blocked, say what could not be checked.

For optional backend features, agree on an additive capability flag in the API
contract. Advertise it only when the endpoint is ready. Clients should discover it
at runtime and keep the existing flow when absent, so the backend can enable a
feature without a coordinated frontend redeploy.
