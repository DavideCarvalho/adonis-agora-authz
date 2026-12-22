---
"@adonis-agora/authz": patch
---

Add an opt-in cross-request store cache (`cache: true | { ttl?: number; maxEntries?: number }` in `AuthzServiceOptions` / `config/authz.ts`, default off). It caches only `getRolesForSubject` / `getPermissionsForSubject` reads keyed by subject+tenant with TTL, LRU eviction and promise dedupe, cutting repeated authorization checks from 2 SQL queries per request to 0 in steady state (400 → 2 queries across 200 requests in the benchmark). Context/token roles and `resolveRoles` stay per-request; provisioning clears the cache after every mapped action and `AuthzService.clearCache()` clears it manually. Also adds `bench/authz.mjs` and `bench/results-1x.md`.
