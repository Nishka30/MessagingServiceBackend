#!/usr/bin/env node
// Smoke check: GET /health and /ready must return 200. Exits non-zero on failure.
// Usage: node scripts/smoke.mjs [baseUrl]   (default $SMOKE_BASE_URL or http://localhost:3000)
// Retries for up to SMOKE_TIMEOUT_MS (default 60000) to allow the service to boot.
// Not part of `npx vitest run`; intended for CI against the built image.
const base = (process.argv[2] ?? process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const deadline = Date.now() + Number(process.env.SMOKE_TIMEOUT_MS ?? 60000);

async function check(path) {
  let last = 'no attempt';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(base + path);
      if (res.status === 200) { console.log(`OK   ${path} -> 200`); return true; }
      last = `status ${res.status}`;
    } catch (e) { last = e.message; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.error(`FAIL ${path}: ${last}`);
  return false;
}

const results = [await check('/health'), await check('/ready')];
process.exit(results.every(Boolean) ? 0 : 1);
