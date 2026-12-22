# AuthZ perf sweep — 1.x (`perf/1x-2026-12`)

Script: `bench/authz.mjs` (committed, runs against a real Postgres via Lucid).
Baseline: `/tmp/opencode/perf-baseline-authz` (`origin/master` `e0d718d`). Branch: this worktree.

```sh
# Deterministic SQL counts (Lucid/Knex `query` event) + interleaved wall clock
PG_HOST=127.0.0.1 PG_PORT=32943 PG_USER=postgres PG_PASSWORD=postgres PG_DATABASE=authz_bench \
  node bench/authz.mjs --compare <baseline> <branch> --rounds 7 --requests 100
```

## Deterministic SQL statements

| Scenario | Baseline default | Branch default | Branch opt-in cache |
| --- | ---: | ---: | ---: |
| In-request: 200 requests × 10 `can()` | 400 (2/req) | 400 (2/req) | **2 (0.01/req)** |
| Outside request: 3 `can()` (cold service) | 6 | 6 | **2** |
| Outside request: 30 `can()` (warm) | 60 | 60 | **0** |
| `canMany`: 10 checks (cold / warm) | 2 / 2 | 2 / 2 | **2 / 0** |
| Outside request: 30 `hasRole()` (warm) | 30 | 30 | **0** |

`Branch opt-in cache` = `new AuthzService({ store, cache: { ttl: 30000, maxEntries: 10000 } })`
(equivalently `cache: true` in `config/authz.ts`). Default behavior is unchanged (2 queries/request
inside a request, store read per call outside).

## Interleaved wall clock (7 rounds, 100 requests × 5 `can()` per round)

Median [min–max] on the same Postgres, rotating the order each round.

| Config | Requests/sec | µs/request | SQL/request |
| --- | ---: | ---: | ---: |
| Baseline default | 268.99 [158.09–458.19] | 3717.64 [2182.52–6325.53] | 2 |
| Branch default | 252.15 [51.97–341.80] | 3965.95 [2925.70–19243.35] | 2 |
| Branch opt-in cache | **30736.11 [24013.03–111729.35]** | **32.54 [8.95–41.64]** | **0** |

The shared VPS was noisy during wall-clock rounds (branch default has identical deterministic
counts to baseline; the apparent slowdown there is noise). Deterministic SQL counts are primary.

## What changed

- New opt-in cross-request store cache (`cache` option on `AuthzServiceOptions` / `config/authz.ts`):
  caches only the hot STORE reads (`getRolesForSubject`, `getPermissionsForSubject`) keyed by
  `(type, id, tenantId)`, with TTL (default 30 s), LRU `maxEntries` (default 10 000), promise dedupe,
  rejected-read eviction, and no caching of context/token roles or `resolveRoles` (those stay
  per-request via `PermissionCache`).
- `AuthzService.clearCache()` and automatic invalidation from `defineAuthzProvisioning` after every
  mapped action (success or failure); reload rebuilds the cache; invalid `ttl`/`maxEntries` throw.
- Default remains off: zero breaking changes to behavior or APIs.
