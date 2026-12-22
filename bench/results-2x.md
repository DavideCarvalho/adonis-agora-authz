# AuthZ perf sweep — 2.x (`perf/next-major`)

Script: `bench/authz.mjs` (committed, real Postgres via Lucid).
Baseline: `perf/1x-2026-12` worktree (`a9dbc8b` + auto-invalidation backport). Branch: this worktree.

```sh
PG_HOST=127.0.0.1 PG_PORT=32943 PG_USER=postgres PG_PASSWORD=postgres PG_DATABASE=authz_bench \
  node bench/authz.mjs --compare <1x-worktree> <2x-worktree> --rounds 7 --requests 100
```

## Breaking changes (migration)

- **Cross-request store cache is ON by default**: `cache` unset/`true` = 30 s TTL, 10 000 entries
  (LRU); `cache: false` restores per-request store reads. Caches only `getRolesForSubject` /
  `getPermissionsForSubject` keyed by `(type, id, tenantId)`. Context/token roles and
  `resolveRoles` remain per-request (never cached across requests).
- **Built-in stores auto-invalidate**: every mutation on `MemoryPermissionStore` and
  `LucidPermissionStore` clears the cache for every service reading that store; Lucid
  `withClient` views share the parent's invalidation scope, and `defineAuthzProvisioning` still
  clears after every mapped action.
- **Custom `PermissionStore` implementations**: the library cannot see their writes. Call
  `authz.clearCache()` after direct writes or rely on the TTL (up to 30 s staleness). Direct SQL
  writes bypassing the Lucid store have the same TTL bound.
- `cache: { ttl, maxEntries }` tuning is unchanged; invalid values still throw.

## Deterministic SQL statements (Lucid/Knex `query` event)

| Scenario | 1.x default (off) | 2.x default (on) | Delta |
| --- | ---: | ---: | ---: |
| In-request: 200 requests × 10 `can()` | 400 (2/req) | **2 (0.01/req)** | **-99.5%** |
| Outside request: 3 `can()` (cold service) | 6 | **2** | **-67%** |
| Outside request: 30 `can()` (warm) | 60 | **0** | **-100%** |
| `canMany`: 10 checks (cold / warm) | 2 / 2 | **2 / 0** | warm **-100%** |
| Outside request: 30 `hasRole()` (warm) | 30 | **0** | **-100%** |
| After `givePermissionToRole` mutation: `can()` sees new grant | true / 2 q | **true / 2 q** | no stale read |

## Interleaved wall clock (7 rounds × 100 requests × 5 `can()`, median [min–max])

| Config | Requests/sec | µs/request | SQL/request |
| --- | ---: | ---: | ---: |
| 1.x default (cache off) | 541.99 [412.45–859.54] | 1845.06 [1163.41–2424.53] | 2 |
| 2.x default (cache on) | **102284.52 [10252.83–128041.63]** | **9.78 [7.81–97.53]** | **0** |
| 2.x explicit `cache:{ttl,maxEntries}` | 78704.90 [29449.30–134809.59] | 12.71 [7.42–33.96] | 0 |

Shared-VPS spread is high; deterministic SQL counts are the primary evidence. The 1.x opt-in
cache is identical in mechanism; 2.x makes it the default and adds automatic store invalidation.
