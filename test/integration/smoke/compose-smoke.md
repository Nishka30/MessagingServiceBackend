# Compose smoke (manual / CI with Docker)

Not run by `npx vitest run`. Requires Docker.

```
docker compose up -d --build
node scripts/smoke.mjs http://localhost:3000   # exits non-zero if /health or /ready is not 200
docker compose logs messaging-service          # expect migrations applied, then "listening"
docker compose down            # add -v to drop the Postgres volume
```

Expected: both endpoints return 200 on the fake Guided Boost (default `GUIDED_BOOST_MODE=fake`).
Note: this was authored without Docker available locally; first run in CI/dev machine is the verification.
