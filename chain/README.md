# chain/

`KaputtRegistry.sol`: the public report registry (SPEC §9 P1). Only the agent wallet writes.

- `ReportFiled(id, contentHash, category, department, geohash, timestamp)` once per report
- `StatusChanged(id, status, timestamp)` on filing and on every status change

No photos, text, names or exact locations on-chain: a keccak256 content hash and a
6-character geohash (about 1 km). The backend re-computes the hash to show that a
report was not altered after anchoring (`GET /api/reports/{id}/chain`).

```bash
cd backend
uv run python ../chain/build.py    # compile -> KaputtRegistry.json (committed)
uv run python ../chain/deploy.py   # deploy with FUJI_PRIVATE_KEY, prints FUJI_REGISTRY_ADDRESS
```

Then set `FUJI_REGISTRY_ADDRESS` and `CHAIN=fuji` in `.env` (or switch `chain` to `fuji` in
the admin providers panel). Reports anchored on the test ledger are sent to Fuji again.
Compiled with py-solc-x (solc 0.8.24) instead of Foundry, so no extra toolchain is needed;
tests run the contract on an in-memory EVM (eth-tester).
