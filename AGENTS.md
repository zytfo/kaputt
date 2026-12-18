# Agent instructions (whole repo)

- Read `SPEC.md` and `api/openapi.yaml` before changing anything.
- Each person owns one folder (see README). Edit only the folder you were asked to work in.
- `api/openapi.yaml` is the contract between backend, client and admin. Changes must be
  additive (new optional fields, new endpoints). Renames and removals need agreement from
  all three people. Validate with `npx @redocly/cli lint api/openapi.yaml`.
- Every file in this repo, including comments, docs, commit messages and UI copy, is in English.
- Never commit `.env` or private keys.
