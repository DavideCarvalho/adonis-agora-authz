# @adonis-agora/authz

## 1.1.1

### Patch Changes

- [#327](https://github.com/DavideCarvalho/adonis-agora-authz/pull/327) [`fe2b1d1`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/fe2b1d1ce59414f723641243218234e3a12da034) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Add an opt-in cross-request store cache (`cache: true | { ttl?: number; maxEntries?: number }` in `AuthzServiceOptions` / `config/authz.ts`, default off). It caches only `getRolesForSubject` / `getPermissionsForSubject` reads keyed by subject+tenant with TTL, LRU eviction and promise dedupe, cutting repeated authorization checks from 2 SQL queries per request to 0 in steady state (400 → 2 queries across 200 requests in the benchmark). Context/token roles and `resolveRoles` stay per-request; built-in Memory/Lucid store mutations (including through `withClient` views) and provisioning clear the cache automatically, and `AuthzService.clearCache()` clears it manually for custom stores. Also adds `bench/authz.mjs` and `bench/results-1x.md`.

## 1.1.0

### Minor Changes

- [#319](https://github.com/DavideCarvalho/adonis-agora-authz/pull/319) [`dcbcb49`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/dcbcb49fb7c87ee8a7b85f155cd4697ecc91a212) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Support `configProvider` resolution and live config reload on the main singleton (`reload(nextConfig?)`), with validation, atomic swap, rollback to the previous config on failure, and boot-only field guards.

## 1.0.1

### Patch Changes

- [#309](https://github.com/DavideCarvalho/adonis-agora-authz/pull/309) [`726e2b9`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/726e2b9f87e9a5b0f32702c19e587d54737ae0a6) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - chore(deps): refresh dependency versions within patch/minor ranges.

## 1.0.0

### Major Changes

- [#208](https://github.com/DavideCarvalho/adonis-agora-authz/pull/208) [`fc5ab14`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/fc5ab141dc59e268fefd918e4ef8ac1a5cd69c1f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - 1.0.0.
  
  **Security:** the effective roles of a subject no longer include the current request caller's global (token) roles. Before, `effectiveRoles`, `effectivePermissions`, `can`, `hasRole`, `hasAnyRole`, query scopes and `superAdminRoles` added the caller's token roles to ANY subject they were asked about, so a request made by an admin reported other users as holding ADMIN. A host whose token-minting hook (authkit `resolveTokenRoles`) reads `authz.effectiveRoles(...)` could put ADMIN into another user's token when an admin's request triggered the minting (impersonation, token exchange). The context's roles now apply only to the subject the context names (`userRef`, same type and id).
  
  Breaking changes:
  
  - `@adonis-agora/authz` no longer renames the pre-0.15 subject pivots (`authz_user_role`, `authz_user_permission`, and `user_type` / `user_id` columns) to `authz_subject_*` / `subject_*` when the store creates its schema. Rename them with a migration before upgrading; see the "Migrating to 1.0" docs page.
  - `requireRole` and `authorizeByRoles` get the user from the `@adonisjs/auth` guard (`ctx.auth.user`) and no longer call `ctx.auth.getUser()`. When no auth middleware ran on the route (for example the dashboards' own routes), they call `ctx.auth.check()` first, so a global `silentAuth` is not needed for authz.
  - Node.js 24 or newer is required.
  - `@adonis-agora/authz-react` now accepts `@adonis-agora/authz` up to `<2.0.0` (1.0 release candidates included), and `@adonis-agora/authz` accepts `@adonis-agora/diagnostics` up to `<2.0.0`.
  - The caller's context roles only count for the caller (see Security above). A custom setup that writes `globalRoles` into the Agora context without a `userRef` no longer grants those roles to anyone.
  - `@adonis-agora/authz-react` accepts `react` and `react-dom` `^19.0.0`.
  - New: `resolveAuthUser(ctx.auth)` (from `@adonis-agora/authz`) returns the signed-in user and authenticates on demand; use it in the Inertia share: `buildAuthzShare(authz, await resolveAuthUser(ctx.auth))`.

### Minor Changes

- [#215](https://github.com/DavideCarvalho/adonis-agora-authz/pull/215) [`673b6e3`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/673b6e345883272e5bb5ecbb1272ecb98a75d2d5) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `node ace agora:doctor` (the shared Agora health check) and `node ace authz:doctor`, with authz checks `authz.config`, `authz.super-admin`, `authz.tenancy`, `authz.store-reachable` (deep) and `authz.catalog-sync` (deep: catalog roles, permissions or grants missing from the store). New `@adonis-agora/authz/doctor` entry for `--no-boot`.

- [#237](https://github.com/DavideCarvalho/adonis-agora-authz/pull/237) [`d2f6d12`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/d2f6d12a9c3cc088c6850d6058ac9a5714fbe6a2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `requireRole` checks an app calling this one (`ctx.agora.caller`) with no option: its token carries what the Hub granted it, so a route only names the permission, and an app without the grant gets `403`. The `appCallers` option is gone.

- [#235](https://github.com/DavideCarvalho/adonis-agora-authz/pull/235) [`9da422b`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/9da422b38165c84278dbc1ed224b46565feaa568) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Apps calling this app are subjects. `ctx.agora.caller` (an authkit service token) is checked as `{ type: 'app', id: <name> }`: its token's capabilities count as permissions (Agora capability rule, `media:*`), alongside its roles and permissions in authz, `resolveRoles`, `roleGrants`, the `superAdmin` hook and the decision provider. New: `permitAuthz()` (the `permit` for the libs' `authorizeAppCaller` seams), `requireRole({ appCallers: true })`, `appSubjectRef`, `appCallerOf`, `capabilityAllows`, `APP_SUBJECT_TYPE`.

- [#221](https://github.com/DavideCarvalho/adonis-agora-authz/pull/221) [`53d3bdf`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/53d3bdf3affdfcdf8166460f3ec24a1d9457535b) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - CLI parity with the authz MCP tools. New `authz:<noun>:<verb>` ace commands: `authz:roles:list` (store, `roleGrants`, catalog and drift), `authz:roles:revoke`, `authz:permissions:list`, `authz:assignments:list`, `authz:assignments:remove`, `authz:subjects:grant`, `authz:subjects:revoke`, `authz:subjects:roles`, `authz:subjects:permissions` and `authz:subjects:explain`. Every command takes `--json`; lists page with `--page` / `--size` and print `{ data, meta }`; revocations ask first and need `--force` without a terminal. The reads share one implementation with the MCP tools (`authzQueries`, `authzDevToolsDepsOf`).
  
  BREAKING: `authz:grant` is now `authz:roles:grant`, `authz:assign` is now `authz:assignments:add` (new `--source` flag), and `authz:list` is replaced by `authz:roles:list` + `authz:permissions:list`. No aliases.

- [#217](https://github.com/DavideCarvalho/adonis-agora-authz/pull/217) [`cf09cd3`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/cf09cd3a35537e6185fab505778b171f0951d4f3) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `schema` on `stores.lucid()`: keep the RBAC tables in their own Postgres schema (MySQL: database), created on first use when `autoCreateSchema` is on. Every statement names it (`"authz".authz_roles`), including those run on the app's transaction, so nothing depends on `search_path` and it is safe behind PgBouncer in transaction mode. `createAuthzTables`/`dropAuthzTables` and `authzRolesRelation()` take `schema` too. A `schema` on SQLite fails the boot. `agora:doctor --deep` gains `authz.schema` when it is set.

- [#214](https://github.com/DavideCarvalho/adonis-agora-authz/pull/214) [`83366eb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/83366eb24d643091eb4b42ddcf09941c6d319f95) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Dev MCP tools on `@adonis-agora/agent`'s `/mcp/agora` endpoint (gated by the endpoint's `devTools.authorize`): `authz_explain_check`, `authz_list_effective_roles`, `authz_list_effective_permissions`, `authz_list_roles` (with catalog vs store drift). New `devTools` option in `config/authz.ts` (`false`, or `{ loadSubject, loadResource }`), and service methods `checkForRef`, `explainCheck`, `effectiveRoleSources`.

- [#213](https://github.com/DavideCarvalho/adonis-agora-authz/pull/213) [`066d98e`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/066d98ec32ee32304143a2e068548f46ca30fd3d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Organization as tenant: with `@adonis-agora/context` tenancy on, checks default to the active tenant's scope; new `tenancy` option (`enabled`, `kinds`, `family`, `roles` to map the caller's org role to authz roles in that tenant); `authorizeByRoles({ allTenants })` returns `tenants: '*'` for console viewers who may see every organization.

- [#238](https://github.com/DavideCarvalho/adonis-agora-authz/pull/238) [`56678d9`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/56678d9f7d154a58a8acf148841b69b22d96de0f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `authz.permissionCatalog()`: every permission the app knows (the config `catalog`, `roleGrants`, the store), sorted. authz publishes it at boot on a global slot (`readAuthzCatalog()`, `AUTHZ_CATALOG_SLOT`) so `@adonis-agora/authkit-client` can publish it to the Hub for the console's "Apps it can call" picker.

- [#244](https://github.com/DavideCarvalho/adonis-agora-authz/pull/244) [`ad01df9`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/ad01df9ca2079414cb10b9aa40daf0945541162b) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - createdAt / updatedAt: roles and permissions now have `created_at` + `updated_at`, and role grants, role assignments and direct grants get `created_at` (they are never edited). Existing tables get the missing columns at boot (`NULL`-able, no default, no backfill — older rows have no value); a role's `updatedAt` moves whenever its permission set changes. New: `store.listRoleRecords()` / `listPermissionRecords()` (optional on custom stores) return `{ name, createdAt?, updatedAt? }`; `getRoleAssignments` / `listRoleAssignments` rows gain an optional `createdAt`. `authz:roles:list`, `authz:permissions:list`, `authz:assignments:list` and the `authz_list_roles` dev tool show them (ISO 8601 or `null` in JSON). Stores take an optional `now` clock. `syncRolePermissions` now diffs instead of rewriting every grant, so kept grants keep their `created_at`. Also exports `toTimestamp` / `timestampJson`.

### Patch Changes

- [#241](https://github.com/DavideCarvalho/adonis-agora-authz/pull/241) [`35ed9c6`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/35ed9c636e93cb3e005257907c0245c9b8373800) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The `defineConfig` result now describes the active store (a Lucid store's connection, the app's default when omitted) and `CerbosDecisionProvider` describes Cerbos (`Symbol.for('@adonis-agora/stack')`), so telescope's Architecture page shows "authz: permissions → PostgreSQL" without any app code.

- [#225](https://github.com/DavideCarvalho/adonis-agora-authz/pull/225) [`fb98e62`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/fb98e62cbb08b02bce8812492179b005041ae38f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Provisioning actions now receive the authkit event itself on the real `@adonis-agora/diagnostics` bus. The bus delivers an envelope (`{ v, ts, lib, event, traceId, payload }`), and actions were getting that envelope, so `ev.accountId` and `ev.orgId` were `undefined`. Events re-emitted by authkit-client's `registerAuthkitWebhook` (authkit on another server) provision exactly like in-process ones. Docs: how to point authkit-server's `events.webhook` at each app.

## 1.0.0-rc.11

### Minor Changes

- [#244](https://github.com/DavideCarvalho/adonis-agora-authz/pull/244) [`ad01df9`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/ad01df9ca2079414cb10b9aa40daf0945541162b) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - createdAt / updatedAt: roles and permissions now have `created_at` + `updated_at`, and role grants, role assignments and direct grants get `created_at` (they are never edited). Existing tables get the missing columns at boot (`NULL`-able, no default, no backfill — older rows have no value); a role's `updatedAt` moves whenever its permission set changes. New: `store.listRoleRecords()` / `listPermissionRecords()` (optional on custom stores) return `{ name, createdAt?, updatedAt? }`; `getRoleAssignments` / `listRoleAssignments` rows gain an optional `createdAt`. `authz:roles:list`, `authz:permissions:list`, `authz:assignments:list` and the `authz_list_roles` dev tool show them (ISO 8601 or `null` in JSON). Stores take an optional `now` clock. `syncRolePermissions` now diffs instead of rewriting every grant, so kept grants keep their `created_at`. Also exports `toTimestamp` / `timestampJson`.

## 1.0.0-rc.10

### Patch Changes

- [#241](https://github.com/DavideCarvalho/adonis-agora-authz/pull/241) [`35ed9c6`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/35ed9c636e93cb3e005257907c0245c9b8373800) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The `defineConfig` result now describes the active store (a Lucid store's connection, the app's default when omitted) and `CerbosDecisionProvider` describes Cerbos (`Symbol.for('@adonis-agora/stack')`), so telescope's Architecture page shows "authz: permissions → PostgreSQL" without any app code.

## 1.0.0-rc.9

### Minor Changes

- [#238](https://github.com/DavideCarvalho/adonis-agora-authz/pull/238) [`56678d9`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/56678d9f7d154a58a8acf148841b69b22d96de0f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `authz.permissionCatalog()`: every permission the app knows (the config `catalog`, `roleGrants`, the store), sorted. authz publishes it at boot on a global slot (`readAuthzCatalog()`, `AUTHZ_CATALOG_SLOT`) so `@adonis-agora/authkit-client` can publish it to the Hub for the console's "Apps it can call" picker.

## 1.0.0-rc.8

### Minor Changes

- [#237](https://github.com/DavideCarvalho/adonis-agora-authz/pull/237) [`d2f6d12`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/d2f6d12a9c3cc088c6850d6058ac9a5714fbe6a2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `requireRole` checks an app calling this one (`ctx.agora.caller`) with no option: its token carries what the Hub granted it, so a route only names the permission, and an app without the grant gets `403`. The `appCallers` option is gone.

## 1.0.0-rc.7

### Minor Changes

- [#235](https://github.com/DavideCarvalho/adonis-agora-authz/pull/235) [`9da422b`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/9da422b38165c84278dbc1ed224b46565feaa568) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Apps calling this app are subjects. `ctx.agora.caller` (an authkit service token) is checked as `{ type: 'app', id: <name> }`: its token's capabilities count as permissions (Agora capability rule, `media:*`), alongside its roles and permissions in authz, `resolveRoles`, `roleGrants`, the `superAdmin` hook and the decision provider. New: `permitAuthz()` (the `permit` for the libs' `authorizeAppCaller` seams), `requireRole({ appCallers: true })`, `appSubjectRef`, `appCallerOf`, `capabilityAllows`, `APP_SUBJECT_TYPE`.

## 1.0.0-rc.6

### Patch Changes

- [#225](https://github.com/DavideCarvalho/adonis-agora-authz/pull/225) [`fb98e62`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/fb98e62cbb08b02bce8812492179b005041ae38f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Provisioning actions now receive the authkit event itself on the real `@adonis-agora/diagnostics` bus. The bus delivers an envelope (`{ v, ts, lib, event, traceId, payload }`), and actions were getting that envelope, so `ev.accountId` and `ev.orgId` were `undefined`. Events re-emitted by authkit-client's `registerAuthkitWebhook` (authkit on another server) provision exactly like in-process ones. Docs: how to point authkit-server's `events.webhook` at each app.

## 1.0.0-rc.5

### Minor Changes

- [#221](https://github.com/DavideCarvalho/adonis-agora-authz/pull/221) [`53d3bdf`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/53d3bdf3affdfcdf8166460f3ec24a1d9457535b) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - CLI parity with the authz MCP tools. New `authz:<noun>:<verb>` ace commands: `authz:roles:list` (store, `roleGrants`, catalog and drift), `authz:roles:revoke`, `authz:permissions:list`, `authz:assignments:list`, `authz:assignments:remove`, `authz:subjects:grant`, `authz:subjects:revoke`, `authz:subjects:roles`, `authz:subjects:permissions` and `authz:subjects:explain`. Every command takes `--json`; lists page with `--page` / `--size` and print `{ data, meta }`; revocations ask first and need `--force` without a terminal. The reads share one implementation with the MCP tools (`authzQueries`, `authzDevToolsDepsOf`).
  
  BREAKING: `authz:grant` is now `authz:roles:grant`, `authz:assign` is now `authz:assignments:add` (new `--source` flag), and `authz:list` is replaced by `authz:roles:list` + `authz:permissions:list`. No aliases.

## 1.0.0-rc.4

### Minor Changes

- [#217](https://github.com/DavideCarvalho/adonis-agora-authz/pull/217) [`cf09cd3`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/cf09cd3a35537e6185fab505778b171f0951d4f3) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `schema` on `stores.lucid()`: keep the RBAC tables in their own Postgres schema (MySQL: database), created on first use when `autoCreateSchema` is on. Every statement names it (`"authz".authz_roles`), including those run on the app's transaction, so nothing depends on `search_path` and it is safe behind PgBouncer in transaction mode. `createAuthzTables`/`dropAuthzTables` and `authzRolesRelation()` take `schema` too. A `schema` on SQLite fails the boot. `agora:doctor --deep` gains `authz.schema` when it is set.

## 1.0.0-rc.3

### Minor Changes

- [#215](https://github.com/DavideCarvalho/adonis-agora-authz/pull/215) [`673b6e3`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/673b6e345883272e5bb5ecbb1272ecb98a75d2d5) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `node ace agora:doctor` (the shared Agora health check) and `node ace authz:doctor`, with authz checks `authz.config`, `authz.super-admin`, `authz.tenancy`, `authz.store-reachable` (deep) and `authz.catalog-sync` (deep: catalog roles, permissions or grants missing from the store). New `@adonis-agora/authz/doctor` entry for `--no-boot`.

## 1.0.0-rc.2

### Minor Changes

- [#214](https://github.com/DavideCarvalho/adonis-agora-authz/pull/214) [`83366eb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/83366eb24d643091eb4b42ddcf09941c6d319f95) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Dev MCP tools on `@adonis-agora/agent`'s `/mcp/agora` endpoint (gated by the endpoint's `devTools.authorize`): `authz_explain_check`, `authz_list_effective_roles`, `authz_list_effective_permissions`, `authz_list_roles` (with catalog vs store drift). New `devTools` option in `config/authz.ts` (`false`, or `{ loadSubject, loadResource }`), and service methods `checkForRef`, `explainCheck`, `effectiveRoleSources`.

## 1.0.0-rc.1

### Minor Changes

- [#213](https://github.com/DavideCarvalho/adonis-agora-authz/pull/213) [`066d98e`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/066d98ec32ee32304143a2e068548f46ca30fd3d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Organization as tenant: with `@adonis-agora/context` tenancy on, checks default to the active tenant's scope; new `tenancy` option (`enabled`, `kinds`, `family`, `roles` to map the caller's org role to authz roles in that tenant); `authorizeByRoles({ allTenants })` returns `tenants: '*'` for console viewers who may see every organization.

## 1.0.0-rc.0

### Major Changes

- [#208](https://github.com/DavideCarvalho/adonis-agora-authz/pull/208) [`fc5ab14`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/fc5ab141dc59e268fefd918e4ef8ac1a5cd69c1f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - 1.0.0.
  
  **Security:** the effective roles of a subject no longer include the current request caller's global (token) roles. Before, `effectiveRoles`, `effectivePermissions`, `can`, `hasRole`, `hasAnyRole`, query scopes and `superAdminRoles` added the caller's token roles to ANY subject they were asked about, so a request made by an admin reported other users as holding ADMIN. A host whose token-minting hook (authkit `resolveTokenRoles`) reads `authz.effectiveRoles(...)` could put ADMIN into another user's token when an admin's request triggered the minting (impersonation, token exchange). The context's roles now apply only to the subject the context names (`userRef`, same type and id).
  
  Breaking changes:
  
  - `@adonis-agora/authz` no longer renames the pre-0.15 subject pivots (`authz_user_role`, `authz_user_permission`, and `user_type` / `user_id` columns) to `authz_subject_*` / `subject_*` when the store creates its schema. Rename them with a migration before upgrading; see the "Migrating to 1.0" docs page.
  - `requireRole` and `authorizeByRoles` get the user from the `@adonisjs/auth` guard (`ctx.auth.user`) and no longer call `ctx.auth.getUser()`. When no auth middleware ran on the route (for example the dashboards' own routes), they call `ctx.auth.check()` first, so a global `silentAuth` is not needed for authz.
  - Node.js 24 or newer is required.
  - `@adonis-agora/authz-react` now accepts `@adonis-agora/authz` up to `<2.0.0` (1.0 release candidates included), and `@adonis-agora/authz` accepts `@adonis-agora/diagnostics` up to `<2.0.0`.
  - The caller's context roles only count for the caller (see Security above). A custom setup that writes `globalRoles` into the Agora context without a `userRef` no longer grants those roles to anyone.
  - `@adonis-agora/authz-react` accepts `react` and `react-dom` `^19.0.0`.
  - New: `resolveAuthUser(ctx.auth)` (from `@adonis-agora/authz`) returns the signed-in user and authenticates on demand; use it in the Inertia share: `buildAuthzShare(authz, await resolveAuthUser(ctx.auth))`.

## 0.20.2

### Patch Changes

- [#210](https://github.com/DavideCarvalho/adonis-agora-authz/pull/210) [`93e9a9e`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/93e9a9e9ebc94c46a0c5c172755e93dacee32c59) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **Security: request caller's roles applied to other subjects (privilege escalation).** In 0.x, effective-role resolution (`effectiveRoles`, `effectivePermissions`, `can`, `hasRole`, `hasAnyRole`, query scopes, `superAdminRoles`) added the current request's global token roles to *any* subject being evaluated. Code running in an admin's request therefore treated other users as admins. In hosts that mint token roles from authz (for example authkit's `resolveTokenRoles` calling `authz.effectiveRoles`), an admin-initiated flow such as impersonation or token exchange could issue another user a token carrying the admin's roles. Fixed in 0.20.2 and 1.0.0: context roles apply only to the subject the context identifies (`userRef`, same type and id). If you write `globalRoles` into the Agora context yourself, also write `userRef`.
  
  `subjectRefFromContext()` now also reads `userRef` (the accessor method `@adonis-agora/context` publishes, then the `userRef` key authkit writes into the store), not only `subjectRef()`.

## 0.20.1

### Patch Changes

- [#186](https://github.com/DavideCarvalho/adonis-agora-authz/pull/186) [`91a115d`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/91a115d2a12e828001e3a06a5e3cfd6a0fd51b50) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - perf(lucid): `getPermissionsForSubject` reads role-derived and direct grants in one `UNION ALL` query instead of two (role-derived names still come first), and `subjectHasPermission` checks both sources in one `EXISTS … OR EXISTS …` query instead of up to two. A request's first permission check now costs 2 queries instead of 3.

## 0.20.0

### Minor Changes

- [#185](https://github.com/DavideCarvalho/adonis-agora-authz/pull/185) [`adbddc5`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/adbddc5638a4415281013d02f41a0d975538c232) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **BREAKING:** `authorizeByRoles` now returns an `AuthorizeResult` instead of a bare `boolean`, so dashboards can tell "no session" (`401`) from "signed in without the role" (`403`). Before, a signed-in user without `ADMIN` opening the telescope console got "401 — Sign in required".
  
  - has one of `roles` → `true`
  - no user → `{ allowed: false, reason: 'unauthenticated' }` (the `loginPath` redirect for page navigations is unchanged)
  - signed in without any of `roles` → `{ allowed: false, reason: 'forbidden' }`
  
  `AuthorizeDecision` and `AuthorizeResult` are exported from `@adonis-agora/authz`; the hook is typed `(ctx: unknown) => Promise<AuthorizeResult>`.
  
  **Requires the dashboard lib versions that accept `AuthorizeDecision`** (telescope ≥ 0.26.0, durable ≥ 0.56.0, media ≥ 0.28.0, payments ≥ 0.22.0, agent ≥ 0.91.0). The denial is an object, which is truthy: an older dashboard that does `if (!(await authorize(ctx)))` would let a denied request through. Those older versions type `authorize` as `(ctx) => boolean | Promise<boolean>`, so pairing them with this release fails the app's typecheck (`Type 'AuthorizeDecision' is not assignable to type 'boolean'`) — upgrade the dashboards; do not cast the error away. Hand-written hooks that call `authorizeByRoles` and treat its result as a boolean must switch to `result === true || (typeof result === 'object' && result.allowed)`.

## 0.19.1

### Patch Changes

- [#183](https://github.com/DavideCarvalho/adonis-agora-authz/pull/183) [`260691a`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/260691a3edf47689a3c4953b30ca1ec404493661) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Checks inside one request now share a single role read and permission read per user and tenant by default. Without an explicit `cache`, `can`, `check`, `canMany`, `hasRole`, `hasAnyRole`, `scope`, `effectiveRoles` and `effectivePermissions` use a cache bound to the current request (the `@adonis-agora/context` store, or `HttpContext` when `useAsyncLocalStorage` is on), so `user.can()`, the Bouncer abilities and `/authz/can` stop issuing three queries per check. The granted set (plus `roleGrants`) is compiled once per entry, so a check is a hash lookup plus a scan of the wildcard grants only. Grants changed mid-request apply from the next request; a failed read is retried rather than cached.

## 0.19.0

### Minor Changes

- [#160](https://github.com/DavideCarvalho/adonis-agora-authz/pull/160) [`1afb3a1`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/1afb3a1e84996cbe740fd955d96ef7d197b49cc0) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Drop Node.js 20 and 22: `engines.node` is now `>=24`. Node 20 reached end-of-life on 2026-04-30, and AdonisJS 7, which these packages require as a peer, needs Node 24 or later (`@adonisjs/core` declares `engines.node >=24.0.0`). The supported lines are the ones Node still maintains that AdonisJS 7 accepts: 24 and 26, both tested in CI.

## 0.18.1

### Patch Changes

- [#156](https://github.com/DavideCarvalho/adonis-agora-authz/pull/156) [`b0e159c`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/b0e159c246e9e58f37d835400bbba0d37b26f0ad) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Upgrading from 0.14 or earlier no longer loses every role. 0.15 renamed the subject pivots (`authz_user_role` / `authz_user_permission`, columns `user_type` / `user_id`) to `authz_subject_role` / `authz_subject_permission` with `subject_*` columns, but nothing renamed an existing install: booting it created new, empty pivots next to the old ones, and every subject silently lost its roles and direct permissions.
  
  `createAuthzTables` (run at boot under `autoCreateSchema`, and by the published migration) now carries an old install over before creating the pivots:
  - **still on ≤ 0.14:** the old tables are renamed, columns included;
  - **a pivot that kept its own table name:** its `user_*` columns are renamed;
  - **already booted on 0.15–0.18** (empty new tables next to the old ones): the old rows missing from the new tables are copied in, and the old tables are kept as `authz_user_role_pre_subject` / `authz_user_permission_pre_subject`, so a role revoked since is never copied back.
  
  Nothing is dropped, and a later boot finds nothing to do. With `autoCreateSchema: false`, add a migration that calls `createAuthzTables()` again.

## 0.18.0

### Minor Changes

- [#120](https://github.com/DavideCarvalho/adonis-agora-authz/pull/120) [`480cf45`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/480cf45c58325eaa58e37be3a99f40018467d908) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Admin management operations on the `PermissionStore` (Lucid and memory stores, plus the shared contract suite):
  
  - `deleteRole(name)` now returns `Promise<boolean>`: whether the role existed. It runs in one transaction on Lucid, or joins the host client when given one. It still removes grants and every assignment (all tenants, all sources) together with the role row.
  - `syncRolePermissions(role, permissionNames)` replaces a role's grants with exactly this list (spatie's `syncPermissions`), creating the role and permissions by name. It is atomic.
  - `getPermissionsForRoles(roleNames)` returns `{ [role]: sortedPermissionNames }` in one query. Every existing role is a key, with `[]` when it has no grants. Unknown roles are absent.
  - `listRoleAssignments({ tenantId?, role?, subject?, source? })` returns raw `{ subjectType, subjectId, role, source, tenantId }` rows for admin listings, ordered by `(subjectType, subjectId, role, source, tenantId)`. Leaving `tenantId` out lists every tenant, `null` lists global rows only, and a string lists **only** that tenant's scoped rows, without the global ones.
  - `removeSubject(user)` deletes every role assignment (all tenants, all sources) and every direct grant of the subject. It is atomic and meant for account deletion.
  
  New exports: the `RoleAssignmentFilter` and `SubjectRoleAssignment` types, plus the `compareSubjectRoleAssignments` and `roleFilterNames` helpers.
  
  Custom `PermissionStore` implementations must add the four new methods and return a boolean from `deleteRole`. `runPermissionStoreContract` covers all of them.

## 0.17.0

### Minor Changes

- [#114](https://github.com/DavideCarvalho/adonis-agora-authz/pull/114) [`74bfbca`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/74bfbca358d6db7ce98dbf0ab24a6f484d58b050) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - External policy engines: a new `DecisionProvider` seam (`decisionProvider` in `config/authz.ts`) and a Cerbos adapter at `@adonis-agora/authz/cerbos`.
  
  - `DecisionProvider.decide(user, permission, resource, { ref, tenant })` can **allow, deny or abstain**. It runs right after the super-admin check (`superAdmin` hook / `superAdminRoles`) and before the RBAC grants. It is also consulted for anonymous callers. Role checks (`hasRole`/`hasAnyRole`) are unchanged.
  - `authz.can(user, permission, { resource })` accepts the resource; the Bouncer `can` ability forwards its resource argument and surfaces a provider's deny message.
  - New `authz.check(...)` → `{ allowed, reason, message? }`, and batch `authz.canMany(...)` / `authz.checkMany(...)`: one `decideMany` round-trip per batch, falling back to per-item `decide` if the batch call fails.
  - Optional `planScope(user, resourceKey, action, ctx)` feeds `authz.scope()` / `accessibleBy` right after super-admin; `undefined` abstains.
  - The `superAdmin` hook now receives the resource as a third argument (the checked resource, or the resource key for `scope`). This is additive.
  - `@adonis-agora/authz/cerbos`: `CerbosDecisionProvider` (per-user/per-tenant clients, batching with de-duplication and chunking, fails closed by default, `onFailure: 'abstain'` opt-out) and `cerbosPlanToScope` (Cerbos `PlanResources` → scope AST: and/or, `not` via De Morgan, eq/ne/lt/gt/le/ge/in, null checks; nested attributes must be mapped explicitly; anything else is rejected, which fails closed). Structural client types — no runtime dependency on the Cerbos SDKs.

- [#115](https://github.com/DavideCarvalho/adonis-agora-authz/pull/115) [`0b0b4ed`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/0b0b4ede9e674448d1a92fd15ca890642a99aedf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Per-source role assignments: every role assignment now records a `source` (default `'manual'`, backwards compatible), so SSO/SCIM-synced roles and manual grants can coexist.
  
  - `assignRole(user, role, { tenantId?, source? })`: idempotent per source.
  - `removeRole(user, role, { tenantId?, source? })`: without `source` it removes the role from **every** source, which is what it did before; with `source` it removes only that source's assignment.
  - New `setSubjectRoles(user, roles, { source?, tenantId?, client? })`: replaces only that source's assignments in that exact tenant scope, leaving other sources and tenants untouched. On the Lucid store it runs in one transaction, or joins the client you pass.
  - New `getRoleAssignments(user, scope?)`: returns `Array<{ role, source, tenantId: string | null }>`.
  - A role held via two sources is two rows. `getRolesForSubject`, `getSubjectsForRole`, `countSubjectsForRole` and `countSubjectsByRole` stay distinct, so a role is never listed or counted twice.
  - `authzRolesRelation()` preloads a role once even when several pivot rows match, and accepts a `source` filter.
  - The mixin's `assignRole`/`removeRole` accept `source`. New exports: `DEFAULT_ROLE_SOURCE`, `MAX_ROLE_SOURCE_LENGTH` (64), `normalizeRoleSource`, and the types `RoleAssignment`, `RoleAssignmentScope` and `SetSubjectRolesOptions`.
  - Custom `PermissionStore` implementations must add `setSubjectRoles` and `getRoleAssignments`. The shared contract suite in `@adonis-agora/authz/testing` covers both.
  
  **Migration notes (Lucid store, existing databases).**
  
  1. The `source` column is added to `authz_subject_role` on its own, without touching existing data: `ensureSchema()` / `createAuthzTables()` run `ADD COLUMN source VARCHAR(64) NOT NULL DEFAULT 'manual'`, and existing rows become manual. With `autoCreateSchema: false`, run a migration that calls `createAuthzTables(db)` again.
  2. You must widen the primary key by hand, once, so that the same role can be held from two sources. Until you do, a second source's insert is silently ignored.
     - **Postgres:**
       `ALTER TABLE authz_subject_role DROP CONSTRAINT authz_subject_role_pkey; ALTER TABLE authz_subject_role ADD PRIMARY KEY (subject_type, subject_id, role_id, tenant_id, source);`
     - **MySQL:**
       `ALTER TABLE authz_subject_role MODIFY role_id VARCHAR(191) CHARACTER SET ascii NOT NULL, DROP PRIMARY KEY, ADD PRIMARY KEY (subject_type, subject_id, role_id, tenant_id, source);`
       The ASCII `role_id` keeps the 5-column key under InnoDB's 3072-byte limit.
     - **SQLite:** rebuild the table. See the docs ("Role sources" in `docs/roles.mdx`) for the exact script.
  
  New tables are created with the widened key.

## 0.16.1

### Patch Changes

- [#92](https://github.com/DavideCarvalho/adonis-agora-authz/pull/92) [`517dd6b`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/517dd6bd52875c093b501fec046daa9a1dcff826) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Corrige o contrato documentado de `accessibleBy` e aceita o singleton do `services/main`.
  
  O helper é `async` e devolve o query builder do Lucid, que é **thenable** (`then()` roda `exec()`). Retornar um thenable de uma função `async` faz o JavaScript assimilá-lo: a promise resolve para **as linhas**, não para o builder. A documentação dizia o contrário — `docs/concepts.mdx` ("so there are two awaits"), `docs/query-scopes.mdx`, a skill `authz-query-scopes` e o JSDoc de `lucid_scope.ts` ("await it once for the constraint and again (or `.exec()`) for the rows") — então todo consumidor que seguisse a doc escrevia `(await accessibleBy(...)).orderBy(...)` / `.exec()` e quebrava em runtime com `TypeError`, sem o `tsc` reclamar (a assinatura declara `Promise<Q>`).
  
  Agora a doc, a skill e o JSDoc dizem o que acontece de verdade (o await já executa e resolve para as linhas) e mostram o caminho para quem precisa **encadear depois do scope**: resolver as duas metades na mão — `authz.scope()` + `applyScopeConstraint()`, que é síncrona e nunca executa. Era o que o comentário do próprio teste de integração já dizia; o texto de fora é que ficou para trás.
  
  Junto, `accessibleBy` passa a aceitar o que de fato consome: `ScopeResolvingService` (`Pick<AuthzService, 'scope'>`). Antes o parâmetro era o `AuthzService` completo, então o singleton `@adonis-agora/authz/services/main` — um `Pick` que expõe `scope` — era **rejeitado pelo tipo**, e os exemplos da doc (que passam o singleton) não compilavam. A mudança é um alargamento: quem já passava um `AuthzService` completo continua igual.
  
  Testes novos em `test/scope_integration.spec.ts` fixam o valor resolvido (linhas, e não builder), o encadeamento via `applyScopeConstraint` e a aceitação do singleton — para uma futura inversão desse contrato (que seria breaking) ter de ser decisão explícita.

## 0.16.0

### Minor Changes

- [#89](https://github.com/DavideCarvalho/adonis-agora-authz/pull/89) [`3c09458`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/3c094580f3b7fea80cfcacab8b943b464469a1d2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **The service singleton is the way in.** `import authz from '@adonis-agora/authz/services/main'`
  now carries the whole service — the decisions, the `store` (with `withClient`) and `createCache()` —
  resolved from the container on the first call, so it works from controllers, commands, models and
  config alike. `defineAuthzAbilities()` and `hasPermissions()` use it by default: the published
  `app/abilities/authz.ts` is one line and a model is
  `compose(BaseModel, hasPermissions())` — no `app` import, no top-level `container.make`. Passing a
  service/resolver still overrides (tests). `registerCanEndpoint` accepts the singleton.
  `AuthzService.effectiveRolesForRef(ref, tenant)` is public. Removed: `authzAbilities()` (redundant
  with the no-argument `defineAuthzAbilities()`).
  
  Docs rewritten around real Adonis call sites (controllers, commands, models) instead of container
  plumbing.

## 0.15.0

### Minor Changes

- [#86](https://github.com/DavideCarvalho/adonis-agora-authz/pull/86) [`88dc9e5`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/88dc9e5eb38260aa43b0360b23624f11262c85d5) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **`authzRolesRelation()` now works with any host key — integer, bigint or uuid, on any table, with
  any PK name — and nothing to declare on the model.** Lucid used the model's key as-is both in the
  `WHERE subject_id IN (…)` it binds (SQLite does not coerce a numeric binding to a TEXT column) and in
  the strict-equality distribution of preloaded rows, so an `increments()` model preloaded `[]` with
  no error ([#74](https://github.com/DavideCarvalho/adonis-agora-authz/issues/74)). The relation now normalizes both on its first query: it points `localKey` at a
  plain string getter it defines on the model's prototype (not a `@column` — no hydration, serialize
  or save impact) and distributes rows comparing both sides as strings. `preload`, `load` and
  `related().query()` are covered on TEXT and INTEGER/BIGINT pivots, on SQLite, Postgres (including
  `bigint` PKs, which arrive as strings) and MySQL. `localKey` now defaults to the model's primary
  key instead of a hard-coded `'id'`. The 0.14.x `@column` getter + `localKey: 'idAsText'` recipe is
  no longer needed (an explicit `localKey` is still honored).
  
  **Native key-type pivots:** `stores.lucid({ subjectIdType: 'integer' | 'bigint' })` (same option on
  `createAuthzTables` / the published migration) creates INTEGER / BIGINT `subject_id` columns — the
  host's own key shape (`increments()` / `bigIncrements()`), enabling a foreign key to it. This is a
  storage choice, never a correctness one; the default stays `'text'`, which fits every subject kind
  in one table. Non-integer ids against integer pivots fail LOUD on write instead of silently matching
  nothing. The shared contract suite runs on all three column types.
  
  **Vocabulary: `user*` → `subject*` (breaking, pre-1.0, no aliases).** The store is polymorphic —
  a "user" was always any row holding roles — so the API now says so: `SubjectRef` / `SubjectRefInput` /
  `ResolveSubjectRef`, `resolveSubjectRef` (config), `normalizeSubjectRef` / `defaultResolveSubjectRef` /
  `identitySubjectRef`, store methods `getRolesForSubject`, `getPermissionsForSubject`,
  `giveSubjectPermission`, `revokeSubjectPermission`, `subjectHasPermission`, `getSubjectsForRole`,
  `countSubjectsForRole`, `countSubjectsByRole`, service `subjectsWithRole`; `AuthzTableNames.subjectRole` / `subjectPermission`
  (default tables `authz_subject_role` / `authz_subject_permission`, columns `subject_type` /
  `subject_id`); `authzRolesRelation({ subjectType })`. Existing installs (if any) rename the two
  pivot tables and their two columns; no other data changes.

## 0.14.1

### Patch Changes

- [#85](https://github.com/DavideCarvalho/adonis-agora-authz/pull/85) [`9ddcc97`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/9ddcc97af2124e531ab489e4ea65ff6feee42312) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Correct the integer-id `localKey` recipe from 0.14.0 ([#84](https://github.com/DavideCarvalho/adonis-agora-authz/issues/84)): a second plain
  `@column` over the same column steals `id`'s hydration slot — roles preload
  fine so the recipe *looked* right, but the model hydrated with `id: undefined`.
  The documented recipe is now a `@column`-registered getter on the same column,
  declared before `id`, so `id` keeps the slot and the getter feeds the
  relation's key extractor. No runtime changes; `lucid_relation_models.spec.ts`
  now asserts both `id` and `roles` for the working shape, plus a tripwire
  documenting the broken shape.

## 0.14.0

### Minor Changes

- [#80](https://github.com/DavideCarvalho/adonis-agora-authz/pull/80) [`74e8ccb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/74e8ccb8d56bc14374e616539a4cfe2dc581ffbf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `PermissionCache` now memoizes the ROLE resolution too, not just the permission read (closes [#75](https://github.com/DavideCarvalho/adonis-agora-authz/issues/75)). `can()` consulted `effectiveRoles` — the token's global roles, the `resolveRoles` seam **and** `store.getRolesForUser` — on every call, so a page with eight checks paid sixteen membership queries and `{ cache }` changed nothing for them.
  
  `service.createCache()` binds the service's own effective-roles union as the cache's role source; `effectiveRoles`, `effectivePermissions`, `hasRole`, `hasAnyRole` (and `scope`) now accept `{ cache }`. Snapshot semantics preserved — the cache still never invalidates, so every check in a request decides against the same state, now for roles too.

- [#80](https://github.com/DavideCarvalho/adonis-agora-authz/pull/80) [`74e8ccb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/74e8ccb8d56bc14374e616539a4cfe2dc581ffbf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `authzRolesRelation()` gains `localKey` (closes [#74](https://github.com/DavideCarvalho/adonis-agora-authz/issues/74)). The pivot stores `user_id` as TEXT (the authz is polymorphic — UUID hosts included), but Lucid distributes preloaded pivot rows with STRICT JS equality: an `increments()` user (`id: 42`) never matched the pivot (`'42'`), so `preload('roles')` returned `[]` **with no error** for every integer-id host — the silent failure the function exists to prevent.
  
  Integer-id recipe: expose the id as text (`@column({ columnName: 'id', consume: String, serializeAs: null })`) and pass `authzRolesRelation({ localKey: 'idAsText' })`. Default `localKey: 'id'` — string/UUID hosts change nothing. New runtime specs preload through real Lucid models with integer and text ids, and a tripwire documents the un-patched silent-empty behavior.

- [#80](https://github.com/DavideCarvalho/adonis-agora-authz/pull/80) [`74e8ccb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/74e8ccb8d56bc14374e616539a4cfe2dc581ffbf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `AuthzRoleMiddleware` (`requireRole`) opens by permission and lets the host decide the denial response (closes [#76](https://github.com/DavideCarvalho/adonis-agora-authz/issues/76)):
  
  - `permissions: ['admin.*']` — any-of, wildcard-aware in either direction (a granted `admin.*` opens route `admin.users`; a route `admin.*` opens for a grant of `admin.users`), so an area admits roles created at runtime without any route listing them. Only consulted when `roles` did not match — a role pass costs no extra query.
  - `onDenied: (ctx, { roles, permissions }) => unknown` — redirect to the user's own area with a flash, custom 403, anything; receives what was already resolved, overrides `deniedRedirect`/`deniedMessage`.
  - `roles` is no longer required — at least one of `roles`/`permissions` must be given; neither (or two empty lists) throws a configuration error at request time.
  
  Defaults are unchanged when neither new option is passed.

- [#80](https://github.com/DavideCarvalho/adonis-agora-authz/pull/80) [`74e8ccb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/74e8ccb8d56bc14374e616539a4cfe2dc581ffbf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `PermissionStore` gains the two operations a roles administration screen always needed (closes [#78](https://github.com/DavideCarvalho/adonis-agora-authz/issues/78)), so it no longer writes host SQL against the library's tables:
  
  - `deleteRole(name)` — revokes the role's permission grants, removes every user assignment and deletes the role row; idempotent. Whether to refuse a still-populated role stays the host's decision (`countUsersForRole` first).
  - `countUsersForRole(role, scope?)` — the "N users" KPI with `getUsersForRole`'s tenant visibility, without transferring one ref per member.
  - `countUsersByRole(scope?)` — every role with its member count in one pass (unheld roles count as `0`), for a whole matrix.
  
  All three are in the shared `runPermissionStoreContract` suite, so the memory store and any custom store follow the same semantics, and accept the [#77](https://github.com/DavideCarvalho/adonis-agora-authz/issues/77) transaction seam.

- [#80](https://github.com/DavideCarvalho/adonis-agora-authz/pull/80) [`74e8ccb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/74e8ccb8d56bc14374e616539a4cfe2dc581ffbf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `PermissionStore` gains a transaction seam so a grant can join a `db.transaction` the host already opened (closes [#77](https://github.com/DavideCarvalho/adonis-agora-authz/issues/77)), in three layers with the most local winning per call:
  
  - every data method accepts a trailing `opts?: { client }` — the Lucid-style per-call escape hatch;
  - `store.withClient(trx)` returns a view that IS a `PermissionStore` bound to the client — bind once, every call on it joins the transaction (Kysely's `trx`-is-the-db idiom);
  - `stores.lucid({ resolveClient })` (config) reads an ambient client (the host's idiom: a tiny `AsyncLocalStorage` around `db.transaction`) so plain calls auto-join.
  
  A client-bound call never touches the root connection — no DDL, no pool waits — so `ensureSchema`/auto-create must have run before the transaction opened. The memory store ignores the client and `withClient` returns `this`. `AuthzService.can`/`hasRole` and the check APIs are untouched; purely additive.

### Patch Changes

- [#80](https://github.com/DavideCarvalho/adonis-agora-authz/pull/80) [`74e8ccb`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/74e8ccb8d56bc14374e616539a4cfe2dc581ffbf) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The schema and store now run against a real MySQL 8, which they previously did not — the new testcontainers suite (`pnpm --filter @adonis-agora/authz test:db`, also on CI) executes the full contract on Postgres 16 and MySQL 8 and immediately found two MySQL-only defects:
  
  - `createAuthzTables` emitted `CREATE [UNIQUE] INDEX IF NOT EXISTS`, which MySQL 8 rejects outright (a MariaDB extension). Index DDL now drops the guard on MySQL and swallows the duplicate-key error, preserving idempotency; every other dialect keeps `IF NOT EXISTS`.
  - MySQL raw `SELECT`s resolve to the node-mysql `[rows, fields]` pair, so the store read every result as one bogus row. The row normalizer now unwraps that shape (it is also more correct for empty result sets on any driver).
  
  No behavior change on SQLite/Postgres; custom stores are unaffected.

## 0.13.4

### Patch Changes

- [#42](https://github.com/DavideCarvalho/adonis-agora-authz/pull/42) [`d23a588`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/d23a588faf544c445a005b1e55537086c126a481) Thanks [@filipebraida](https://github.com/filipebraida)! - Fix the `hasPermissions` mixin types so they compose with Lucid model constructors and relations.

- [`167f9fa`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/167f9fafaf914402f202808cab5a21914c304115) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Document that `identityUserRef` always produces the `user` type, ignoring any `type` on the incoming identity.

## 0.13.3

### Patch Changes

- [#55](https://github.com/DavideCarvalho/adonis-agora-authz/pull/55) [`2d81960`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/2d8196049977651b3faf2d000e346c58f578d9c3) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Corrige `tenantFromContext` (e adiciona `userRefFromContext`) para ler o accessor do `@agora/context` como MÉTODOS, não como valores — bug silencioso que fazia o escopo por tenant resolver para uma função em vez do tenant real.
  
  `@adonis-agora/context@0.6.1` publica no slot global `Symbol.for('@agora/context:accessor')` um accessor cujos campos são funções (`packages/core/src/accessor.ts`): `{ traceId(), tenantId(), userRef(), get() }`. `packages/core/src/agora/context.ts` declarava `tenantId`/`userRef` como propriedades diretas, e `tenantFromContext()` lia `accessor?.tenantId` como VALOR — contra o accessor real, isso é a própria função. `typeof tenantId === 'string'` falha para uma função, então em produção `tenantFromContext()` sempre retornava `undefined` mesmo com um tenant ativo no contexto, e `resolveTenant: tenantFromContext` silenciosamente caía para o escopo global (`''`) em vez do tenant correto. Diferente do bug irmão do `adonis-agent` (que derrubava com 401 alto e visível), este falhava quieto — permissões com tenant-scope simplesmente não enxergavam o tenant certo, sem erro nenhum.
  
  Isso passou despercebido porque `context.spec.ts` e `authz_integrations.spec.ts` montavam o dublê do accessor com `tenantId` como valor direto (`{ tenantId: 'acme' }`) — a forma que o código assumia, não a que `@adonis-agora/context` produz. `userRef` nunca chegou a ser lido por nenhum consumidor hoje (campo declarado na interface mas sem leitor), então não havia bug em produção nesse campo — só o tipo estava errado.
  
  **O que muda:**
  
  - `AgoraContextAccessor` (em `agora/context.ts`) agora tipa `traceId`/`tenantId`/`userRef` como métodos (`() => T | undefined`), espelhando o contrato real do accessor.
  - `tenantFromContext()` passa a chamar `accessor.tenantId()` com segurança via um helper (`readMethod`) que tolera o campo não ser uma função (accessor parcial/mockado) e tolera o método lançar (fora de um contexto ativo) — em qualquer um dos dois casos degrada para `undefined` em vez de propagar.
  - Nova função `userRefFromContext()`, com a mesma tolerância, agora exportada de `index.ts` para paridade com o accessor real (antes não existia leitor para esse campo).
  - Specs de `agora/context.spec.ts` e `authz_integrations.spec.ts` reescritos para mockar o accessor na forma real (métodos), com casos novos cobrindo: método ausente, campo não-função, método que lança, e store sem o campo.
  
  Não há mudança de assinatura pública além da nova função `userRefFromContext` (aditiva). `tenantFromContext`, `globalRolesFromContext`, `readContextValue` e `readContextAccessor` continuam com a mesma assinatura e mesmo comportamento fail-closed. Consumidores que hoje contornam este bug manualmente (lendo o accessor tolerando as duas formas, ou setando o tenant por outro caminho) podem remover o contorno depois de atualizar.

## 0.13.2

### Patch Changes

- [#53](https://github.com/DavideCarvalho/adonis-agora-authz/pull/53) [`2d8b021`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/2d8b02107b2289f8496d54f8f41d3452e59a96db) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `node ace add @adonis-agora/authz` quebrava logo depois de instalar, com
  `Cannot find module "@adonis-agora/authz"` seguido de
  `Unable to configure @adonis-agora/authz` — mesmo com o pacote instalado.
  (`node ace configure` direto falhava do mesmo jeito.) Eram dois defeitos
  combinados, ambos invisíveis no monorepo porque as devDependencies instalam
  todos os peers:
  
  1. O entry principal (`src/index.ts`) não re-exportava o `configure`, e o Adonis
     descobre o hook importando o MAIN do pacote e lendo `configure` do namespace
     — o subpath `./configure` sozinho nunca é consultado. Sem o re-export, o
     `configure` jamais rodava (provider, comandos e stubs não eram publicados).
  2. O entry principal importava estaticamente o peer OPCIONAL `@adonisjs/bouncer`
     (via `./bouncer/abilities.js`). Num app sem bouncer, o próprio `import` do
     pacote lançava `ERR_MODULE_NOT_FOUND` — que o `ace configure` reportava errado
     como se o `@adonis-agora/authz` não estivesse instalado.
  
  Agora o `index.ts` re-exporta o `configure` (mesma convenção do
  telescope/durable), e o `bouncer/abilities.ts` pré-carrega o bouncer com um
  top-level await que tolera a ausência dele: o pacote importa normalmente sem o
  peer, e só quem CHAMA `defineAuthzAbilities()`/`authzAbilities()` sem o bouncer
  instalado recebe um erro acionável (`Run node ace add @adonisjs/bouncer`).
  
  Sem breaking change: as duas funções continuam síncrona/assíncrona como antes e
  nos mesmos caminhos de import (`@adonis-agora/authz`, stub e docs inalterados).

## 0.13.1

### Patch Changes

- [#51](https://github.com/DavideCarvalho/adonis-agora-authz/pull/51) [`cc00925`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/cc00925ec11571844b51594316bedc83b0f7205f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `authzRolesRelation({ tenantId })` descartava os papéis globais.
  
  O `tenantClause` do store devolve, para um tenant específico, as linhas dele **mais** as
  globais — um papel global vale dentro de qualquer tenant. A relação aplicava uma
  igualdade simples no `tenant_id`, então `authzRolesRelation({ tenantId: 'acme' })` trazia
  só as de `acme`, e um papel atribuído globalmente sumia.
  
  Silenciosamente — que é exatamente o modo de falha que a função foi escrita para remover.
  
  O caminho default (tenant global) sempre esteve correto, então quem não usa a opção não é
  afetado. Agora a relação espelha o store: pedido global vê só o global; pedido de tenant
  vê o dele mais o global.

## 0.13.0

### Minor Changes

- [#49](https://github.com/DavideCarvalho/adonis-agora-authz/pull/49) [`73f246a`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/73f246ae92a7f6f1a61d02451093a8e69c10b9a7) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Novo `authzRolesRelation()`: as opções de um `manyToMany` do Lucid ligando o modelo de
  usuário do host aos papéis do authz.
  
  Sem isto, um app que queira ler papéis por RELAÇÃO (e não por chamada assíncrona por
  usuário, que vira N+1 em listagem paginada) precisa redigitar os detalhes do pivô — e
  eles são internos desta lib: o nome das colunas, o `user_type` (o authz é polimórfico,
  então o tipo faz parte da chave) e o sentinel de tenant global, que é a string **vazia**
  e não `null`.
  
  Errar qualquer um deles não dá erro: dá uma relação que lê as linhas erradas em silêncio,
  que é a pior forma de um bug de autorização.
  
  ```ts
  @manyToMany(() => AuthzRole, authzRolesRelation())
  declare roles: ManyToMany<typeof AuthzRole>
  ```
  
  A lib deliberadamente NÃO define o modelo de papel: ele precisa da conexão do host, e
  alguns apps querem a propriedade com outro nome (mapear a coluna `name` para `role`, para
  não renomear consumidores existentes). O que é perigoso é o pivô, e é isso que a função
  assume.

## 0.12.0

### Minor Changes

- [#47](https://github.com/DavideCarvalho/adonis-agora-authz/pull/47) [`773800f`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/773800fb4b250a41d969e69081bbded944f7c8ae) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `authorizeByRoles` gains `loginPath`: send an expired session to your login page instead of a
  dead end.
  
  ```ts
  // config/telescope_ui.ts — e o mesmo em durable / media / payments
  authorize: authorizeByRoles({ roles: ['ADMIN'], loginPath: '/auth/login' })
  ```
  
  Until now a visitor with no session got the dashboard's own denial: a "401 — you need to be
  signed in" page with **no way out**. The dashboard could say login was missing; it could not
  ask for login. Getting in meant walking over to the app by hand, letting the session refresh,
  and coming back — for every dashboard, in every app.
  
  With `loginPath`, that visitor is redirected to `/auth/login?redirect=%2Ftelescope` and the
  login route sends them back. Every `@adonis-agora` dashboard (telescope, durable, media,
  payments) already honors a `location` written by the hook before writing its own denial, so
  one option fixes all of them at once — no change needed in the dashboard libs.
  
  Two deliberate limits:
  
  - **Only when there is no session.** Someone signed in who merely lacks the role still gets
    `403`. Redirecting them would loop: the login is already done, and returning yields the same
    denial.
  - **Only page navigations** (`Accept: text/html`). A `302` on the dashboard's own API call
    would hand the SPA's `fetch` the login HTML where it expects JSON, trading an honest `401`
    for a parse error.
  
  `returnToParam` (default `'redirect'`) names the query parameter, for login routes that read a
  different one. The return-to is built from the request URL — server-known, so no open redirect
  is introduced here; your login route should still validate what it receives, since it is public
  and anyone can craft the link by hand.
  
  Additive: behavior is unchanged when `loginPath` is omitted.

## 0.11.1

### Patch Changes

- Fix generic signature of `accessibleBy` and `applyScopeConstraint` in `@adonis-agora/authz/scope`. The previous `<Q extends ScopeableQuery>(query: Q, …): Promise<Q>` made TypeScript infer `Q` as the resource's array shape (e.g. `Appointment[]`) rather than the Lucid `ModelQueryBuilderContract`, forcing a `as unknown as typeof query` cast at every call site. The new `<Q>(query: Q & ScopeableQuery, …): Promise<Q>` is a structural-intersection generic — the `& ScopeableQuery` is a type-level check (does the builder have the methods the adapter uses?) without narrowing the caller's `Q`. End-to-end the caller's concrete Lucid builder is preserved (including `preload` keys, `whereRaw` overloads, and `applyFilterFromRequest` macro chains), so no cast is needed at the call site.

## 0.11.0

### Minor Changes

- [`faa95ca`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/faa95cafcb7710eb39afd1141572ba132c9c45ef) - Add `authorizeByRoles({ roles, scope? })` — a factory for dashboard `authorize` hooks.

  Same semantics as the `requireRole` middleware, in the `(ctx) => boolean` shape the
  `@adonis-agora` dashboards (telescope, durable, media, agent) expect:

  ```ts
  // config/telescope_ui.ts
  import { defineConfig } from "@adonis-agora/telescope/ui";
  import { authorizeByRoles } from "@adonis-agora/authz";

  export default defineConfig({
    authorize: authorizeByRoles({ roles: ["ADMIN"] }),
  });
  ```

  - Resolves the user from `ctx.auth.getUser()` (authkit) or `ctx.auth.user` (any guard) —
    works with or without authkit.
  - Checks `effectiveRoles` (global token claims ∪ app-level DB roles); `roles` is any-of.
  - No authenticated user → `false` (the dashboard guard answers 401/403 or honors a redirect).
  - Accepts any context shape structurally (dashboards type `authorize` differently), never
    touching AdonisJS internals — so one RBAC gate reads the same across every dashboard.

  Also exported: `AuthorizeByRolesOptions` type.

## 0.10.6

### Patch Changes

- [#43](https://github.com/DavideCarvalho/adonis-agora-authz/pull/43) [`e0ee489`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/e0ee489ceb2f94ad484149c14646332e3fca30f8) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Ship TanStack Intent AI-agent skills with both packages: six SKILL.md files
  (`packages/core/skills/authz-*`, `packages/react/skills/authz-react-ui`) plus
  repo-level `_artifacts/` (domain map, skill spec, skill tree), validated by
  `intent validate` and a new `.github/workflows/check-skills.yml`. Skills are
  published via the new `skills/` entry in each package's `files` array.

## 0.10.5

### Patch Changes

- [`ff38ee0`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/ff38ee0a3d4ea5e2c763173d96cf9f269b110ee8) - `DiagnosticEvent` passa a descrever o payload que o authkit REALMENTE publica

  O tipo declarava só `{ type, metadata }`, com o comentário sugerindo ler
  `metadata.orgId`. Mas o authkit redige o evento antes de colocá-lo no
  barramento (`redactAuditEventForDiagnostics`): `email`, `ip` e `metadata` saem
  fora por LGPD. Ou seja, uma `ProvisioningAction` escrita seguindo o tipo lia
  `undefined` em produção — e o teste que cobria isso injetava um payload
  sintético com `metadata`, que o authkit nunca emite, então passava sem medir
  nada (os `*.spec.ts` também estão no `exclude` do tsconfig, então nem o
  typecheck pegava).

  O tipo agora expõe `accountId`, `actorId`, `clientId` e `orgId` no topo,
  espelhando a projeção real, e documenta que `metadata` só chega quando o host
  alimenta o barramento por conta própria. Requer `@adonis-agora/authkit-server`
  com o `orgId` de primeira classe para o campo vir preenchido.

## 0.10.4

### Patch Changes

- [#36](https://github.com/DavideCarvalho/adonis-agora-authz/pull/36) [`4a9605d`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/4a9605de6abeb1b9d96bceaa8d5f8701f5d8f31f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fix the published migration stub, whose `up()` did not compile in a consumer
  app. `createAuthzTables` accepts a structural `LucidDatabase` whose `rawQuery`
  declared `bindings?: readonly unknown[]` — not assignable in either direction to
  Lucid's `RawQueryBindings`, since `readonly unknown[]` cannot go into the
  mutable `StrictValues[]` and the named-map branch is not an array. No real query
  client satisfied the interface, so `this.defer((db) => createAuthzTables(db))`
  was a type error for anyone who ran the migration.

  The mirrored binding type is now `readonly unknown[] | Record<string, unknown>`,
  which Lucid's own union fits into, and it is exported as `LucidQueryBindings`.

- [#36](https://github.com/DavideCarvalho/adonis-agora-authz/pull/36) [`4a9605d`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/4a9605de6abeb1b9d96bceaa8d5f8701f5d8f31f) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fix `node ace configure @adonis-agora/authz`, which failed on every published
  version. Adonis renders a stub body through Tempura, which compiles it into a
  JavaScript template literal, so a backtick in the body terminates that literal
  early. All three stubs carried backticks in their doc comments, so `configure`
  threw `Unexpected identifier 'memory'` before writing a single file. The doc
  comments now use quotes; the `{{{ … }}}` header, which is evaluated as
  JavaScript, is unaffected.

## 0.10.3

### Patch Changes

- [#34](https://github.com/DavideCarvalho/adonis-agora-authz/pull/34) [`b55a532`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/b55a5324fd9126b2700f763d75af55b505c15c90) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fix the `@adonis-agora/diagnostics` peer range, which was unsatisfiable by every
  published version of that package. Under semver a caret does not cross a minor
  below 1.0, so `^0.1.0` meant `>=0.1.0 <0.2.0` while diagnostics had moved on to
  0.2.6. pnpm degrades an unsatisfied peer to a warning, but npm treats it as
  `ERESOLVE` and refuses to install — even though the peer is optional — so any
  app depending on both packages could not install under npm.

  The range is now `>=0.1.0 <1.0.0`. The floor is the earliest published version
  carrying the `onDiagnostic` subscriber authz actually calls, which is 0.1.0:
  that entry point is byte-identical across every release from 0.1.0 to 0.2.6.

## 0.10.2

### Patch Changes

- [#32](https://github.com/DavideCarvalho/adonis-agora-authz/pull/32) [`bd9ce3e`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/bd9ce3e66e8abef73216e26d73cc3af994289a86) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fix `engines.node`, which was published as the exact version `v26.7.0` instead
  of a supported range. Every consumer on any other Node version got an engine
  warning on install, and installs under `engine-strict` failed outright. The
  field is back to `>=20.6.0`, and Renovate no longer treats it as a pinnable
  dependency.

- [#32](https://github.com/DavideCarvalho/adonis-agora-authz/pull/32) [`bd9ce3e`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/bd9ce3e66e8abef73216e26d73cc3af994289a86) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fix the `accessibleBy` JSDoc example: it called `.exec()` on the returned
  Promise. `accessibleBy` resolves to the query builder, so the rows come from
  awaiting (or `.exec()`-ing) the builder the Promise resolves to.

## 0.10.1

### Patch Changes

- [`da44f77`](https://github.com/DavideCarvalho/adonis-authz/commit/da44f77ea620f3dc029a35cdfe5f8e285a8ecf13) - Fix: the reverse-lookup seams `resolveRoleMembers` and `resolveGlobalRoleMembers` (added in 0.10.0) are now reachable through `defineConfig`. They were declared on `AuthzServiceOptions` but missing from the `AuthzConfig` type and not forwarded by `AuthzProvider`, so `authz.usersWithRole` ignored them when configured via `config/authz.ts`. Added to `AuthzConfig` and wired through the provider (mirroring `resolveRoles`), with a provider-level plumbing test.

## 0.10.0

### Minor Changes

- [`ad2dff0`](https://github.com/DavideCarvalho/adonis-authz/commit/ad2dff0bb7a12943e47ae05d72604ec754523589) - Add the reverse effective-role lookup `authz.usersWithRole(role, scope?)` — the symmetric counterpart of `effectiveRoles`. It unions three sources in parallel: the authz store (new `PermissionStore.getUsersForRole(role, scope?)`, implemented for the Lucid and Memory stores with the same tenant-visibility rule as `getRolesForUser`), the domain reverse seam `resolveRoleMembers`, and the global/IdP reverse seam `resolveGlobalRoleMembers`. Bare-string ids are normalized to the default user type, `UserRefInput` objects via the existing normalizer, and results are deduped by `(type, id)`. Also surfaced on the `@adonis-agora/authz/services/main` singleton.

## 0.9.1

### Patch Changes

- [`b11ea9d`](https://github.com/DavideCarvalho/adonis-authz/commit/b11ea9dee21d9673f285cffbf0d40f95911efeb8) - Make the `@adonis-agora/authz/services/main` service singleton resolve the app from the instance `AuthzProvider` captures at registration, instead of `import app from '@adonisjs/core/services/app'`. In a pnpm workspace/hoisted install the package can resolve a different physical copy of `@adonisjs/core` than the one `bin/server` booted, whose `services/app` binding is never set — so the imported `app` was `undefined` and every call threw. The provider-captured instance is always the booted one, immune to core copy / peer-variant splits.

## 0.9.0

### Minor Changes

- [`afe5d3b`](https://github.com/DavideCarvalho/adonis-authz/commit/afe5d3b2fe0fbfed65f2645d120be16c307c6afe) - Add a service singleton export `@adonis-agora/authz/services/main` — a lazy, container-backed `AuthzService`. It resolves the container-bound service once, on first method call (not a top-level `await`), so it is safe to import from `config/*` without deadlocking boot. Use it wherever a resolved `AuthzService` is needed without hand-rolling `await app.container.make(AuthzService)`, including wiring the agent tool authorizer:

  ```ts
  import authz from "@adonis-agora/authz/services/main";
  import { authzToolAuthorizer } from "@adonis-agora/agent/authz";

  export default defineConfig({
    authorizer: authzToolAuthorizer({ authz }),
  });
  ```

  It forwards the async authorization-query surface (`can`, `scope`, `hasRole`, `hasAnyRole`, `effectiveRoles`, `effectivePermissions`).

## 0.8.1

### Patch Changes

- [`e1870da`](https://github.com/DavideCarvalho/adonis-authz/commit/e1870da64b20f04155ed5fb9127273cfbd88b878) - Fix the Lucid store crashing `AuthzService` construction with "Cannot read properties of undefined (reading 'booted')".

  `stores.lucid()` resolved the database via `import('@adonisjs/lucid/services/db')`, whose module-level `app` can be `undefined` when the `AuthzService` singleton is built during boot (the service default is only assigned inside `app.booted(...)`, and a dynamic import from this package may resolve a different module copy). When it threw, `app.container.make(AuthzService)` threw too, taking down every consumer — notably the agent's `authzToolAuthorizer`, which is fail-closed and therefore denied ALL tools, leaving the model with none. The store now resolves the db via `ctx.app.container.make('lucid.db')` (the same binding `services/db` uses, registered in the database provider's `register()`), so it builds correctly at boot.

## 0.8.0

### Minor Changes

- [#13](https://github.com/DavideCarvalho/adonis-authz/pull/13) [`e2cb451`](https://github.com/DavideCarvalho/adonis-authz/commit/e2cb45176db474b40b51bedf85277074f95b77a0) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `AuthzRoleMiddleware` agora recebe o `AuthzService` por injeção de construtor (`@inject()`) em vez de
  resolver pelo container no meio do `handle` (service locator). O container do Adonis instancia o
  middleware por request e injeta o serviço — DI idiomática, sem `container.make` no fluxo.

  O build passou a emitir `emitDecoratorMetadata`, necessário para o container ler os tipos do
  construtor. Consumidores que registram o middleware como named middleware
  (`() => import('@adonis-agora/authz/middleware')`) não precisam mudar nada.

## 0.7.0

### Minor Changes

- [#11](https://github.com/DavideCarvalho/adonis-authz/pull/11) [`c9d2d0f`](https://github.com/DavideCarvalho/adonis-authz/commit/c9d2d0f4025a3b9063ad9fadaaed071a6f9cebdc) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Novo middleware de rota `AuthzRoleMiddleware` (subpath `@adonis-agora/authz/middleware`) — exige um dos `roles` via `AuthzService.effectiveRoles` (global ∪ app ∪ store), cobrindo papéis globais (claim do token) e de app (DB) num só lugar. Substitui os middlewares "exige role X" que cada app reescreve por papel.

  ```ts
  // start/kernel.ts
  export const middleware = router.named({
    requireRole: () => import('@adonis-agora/authz/middleware'),
  })
  // rotas
  router.get('/coord', ...).use(middleware.requireRole({ roles: ['COORDINATOR'] }))
  router.get('/admin', ...).use(middleware.requireRole({ roles: ['ADMIN'], deniedRedirect: '/unauthorized' }))
  ```

  Opções: `roles` (any-of), `scope`, `guestRedirect` (senão 401), `deniedRedirect`/`deniedMessage` (senão 403). Lê o usuário de `ctx.auth.getUser()` (authkit) ou `ctx.auth.user` — estrutural, sem depender do authkit. Resolve o `AuthzService` lazy do container (sem `@inject`/reflect-metadata).

## 0.6.0

### Minor Changes

- [#9](https://github.com/DavideCarvalho/adonis-authz/pull/9) [`50ec77f`](https://github.com/DavideCarvalho/adonis-authz/commit/50ec77f0b81a7deeec089e286b877bcfb20148d2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Add the `resolveRoles` seam: `AuthzConfig`/`AuthzServiceOptions` gain `resolveRoles?: (user, scope?) => string[] | Promise<string[]>` for the app's own role source (e.g. a `user_roles` table), unioned into `can()`, `hasRole()` and `scope()` alongside the context (token) roles and the store's roles. New public `effectiveRoles()`/`effectivePermissions()` expose that same union so `@adonis-agora/authz-react`'s `buildAuthzShare` can match server decisions.

  **Breaking (0.x minor):** `globalRoleGrants` is renamed to `roleGrants` (no alias) on both `AuthzConfig` and `AuthzServiceOptions`, since it now applies to all effective roles (context + resolver), not just global/context ones. `hasRole()` now also recognizes context and `resolveRoles` roles, not just store-assigned ones (`hasAnyRole()` is unchanged — store-only).

## 0.5.0

### Minor Changes

- [#7](https://github.com/DavideCarvalho/adonis-authz/pull/7) [`8170e12`](https://github.com/DavideCarvalho/adonis-authz/commit/8170e12e731b57bed4195f0837cded57fa8c66b3) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Export standalone Lucid schema helpers `createAuthzTables`, `dropAuthzTables`, and
  `AUTHZ_TABLES`, so an app can create the RBAC tables from a Lucid migration instead of
  relying on `autoCreateSchema`. This mirrors `@adonis-agora/durable`'s `createDurableTables`
  and completes the ecosystem convention: a lib auto-manages its own tables by default
  (`autoCreateSchema`, still the default), lets you disable that, and exposes the DDL as a
  function you import into your own migration — the same code the store runs, so the two paths
  can never drift.

  Internals: the store's `ensureSchema` now delegates to `createAuthzTables`, and dialect
  detection also reads a directly-exposed `dialect` (a deferred migration query client), not
  only `connection().dialect`, so the migration path emits `TIMESTAMP` correctly on Postgres.
  The `configure` migration stub now delegates to these helpers. No breaking changes.

## 0.4.3

### Patch Changes

- [`bf741c1`](https://github.com/DavideCarvalho/adonis-authz/commit/bf741c1af40f10613d66f9c59358432ca2976e10) - Corrige a leitura das global roles do contexto: `globalRoleGrants` e o super-admin por role
  global voltam a funcionar.

  O bridge lia `accessor.get('globalRoles')`, mas o accessor do `@adonis-agora/context` implementava
  só `get()` (o store inteiro) — a chave era ignorada e vinha o store, o `Array.isArray` falhava, e
  `globalRolesFromContext()` devolvia `[]`. Resultado: toda permissão concedida por global role
  negava, em silêncio. Agora o bridge lê `get()` e indexa a chave localmente, o que funciona com
  qualquer versão do context (a forma sem argumento sempre existiu).

  Os testes do bridge falseavam `get(key) => valor` e `get() => valor-desembrulhado` — dois contratos
  que o context nunca shippou. Reescritos para a forma real (`get() => store`), que é o que deixava o
  bug invisível.

## 0.4.2

### Patch Changes

- [`0354acc`](https://github.com/DavideCarvalho/adonis-authz/commit/0354acc724ffcc5e0e1767247dfd42b2e78863e4) - fix: sync VERSION literal via sync-version guard

## 0.4.1

### Patch Changes

- [`c0c6a38`](https://github.com/DavideCarvalho/adonis-authz/commit/c0c6a38823a278d66f0731e0320e919dc2620d3e) - Harden the Lucid query-scope adapter (`accessibleBy` / `applyScopeConstraint`) against an `AND`/`OR` precedence trap and tighten identifier validation.

  - **Contract clarified (docs + JSDoc):** the query passed to `accessibleBy`/`applyScopeConstraint` MUST NOT have a top-level `orWhere`. Because SQL `AND` binds tighter than `OR`, an appended `AND (scope)` — including a deny-all `1 = 0` — only constrains the last `OR` branch and can leak rows. Knex cannot re-group clauses the caller already added, so the previous "compose freely with other clauses" claim was removed and replaced with the safe patterns: apply the scope first (then add only ANDed filters), or wrap any caller-side OR in its own `.where((q) => q.orWhere(…))` group.
  - **Defensive grouping:** the deny-all predicate is now emitted inside its own `where((sub) => sub.whereRaw('1 = 0'))` group, matching the already-grouped AST path, so the scope's own clauses are always a single self-consistent `AND`-group.
  - **Tighter identifier guard:** `SAFE_IDENTIFIER` now requires a real, non-empty segment on each side of every dot, so malformed-but-not-injectable identifiers like `a.`, `.a`, and `a..b` are rejected with a clear thrown error instead of producing broken SQL. Existing valid identifiers (`id`, `author_id`, `posts.author_id`) are unchanged.

## 0.4.0

### Minor Changes

- [`a30bb78`](https://github.com/DavideCarvalho/adonis-authz/commit/a30bb78cc610be7613ba62e21dd7bf6592d2b179) - feat: query-scope DSL for Lucid (accessibleBy) — constrain queries to rows a user may access

  Adds an optional, additive query-scope layer that filters a Lucid collection to the rows a user may access for a given action/resource — the `accessibleBy` / Pundit `policy_scope` / Cerbos query-plan concept — applied at the DB layer instead of over-fetch-then-filter. Existing `can`/`hasRole`/`hasAnyRole` behavior is unchanged.

  - **ORM-neutral constraint AST** (`@adonis-agora/authz`): `ScopeConstraint` (`scopeAll` / `scopeNone` / condition tree) with builders `eq`, `whereIn`, `where`, `and`, `or`, `normalizeScope`, and the `assertSafeIdentifier` injection guard — ported from nestjs-authz's core scope model.
  - **`ScopeRegistry`**: register a scope filter per resource (model class or string name); fail-closed — an unregistered resource is deny-all. Each filter receives the user's effective roles/permissions/tenant (the SAME authz data `can` consults), so it derives its `WHERE` without re-querying.
  - **`AuthzService.scope(user, resource, { action?, scope? })`**: resolves the constraint mirroring `can`'s order — super-admin (hook or global role) → wildcard permission grant for the action → registered filter → deny-all.
  - **Lucid adapter** (new subpath `@adonis-agora/authz/scope`): `accessibleBy(query, service, user, resource, opts?)` resolves + applies the scope to a Lucid query builder; `applyScopeConstraint(query, constraint)` is the primitive. `allow-all` adds nothing, `deny-all` adds `1 = 0`, conditions compile to parameterized, identifier-safe `where`/`whereIn`/`whereNull` clauses wrapped in their own group so they compose with existing clauses.
  - **Config**: `defineConfig({ scopes })` accepts a `ScopeRegistry` or a `(registry) => void` builder; the provider threads it into the container `AuthzService`.

## 0.3.0

### Minor Changes

- [`41cb5a9`](https://github.com/DavideCarvalho/adonis-authz/commit/41cb5a963451d06eb222e4a79acec0dca6474b8f) - Add four opt-in Agora integration features (all default-OFF, structural — no hard deps):

  - Tenant auto-scope: `resolveTenant: tenantFromContext` (or a custom resolver) defaults an unscoped check's tenant to the active Agora context's `tenantId`.
  - Global-role bridge (read-time, no seeding): `superAdminRoles` short-circuits allow; `globalRoleGrants` unions global-role permissions into checks. Global roles are read structurally from the Agora context store (`globalRoles`).
  - Event-driven provisioning: `defineAuthzProvisioning(config)` (new subpath `@adonis-agora/authz/provisioning`) subscribes to authkit diagnostics events via the optional `@adonis-agora/diagnostics` peer and runs config-mapped actions against the store (best-effort, never throws).
  - `POST /authz/can` endpoint: `registerCanEndpoint(router, opts)` (new subpath `@adonis-agora/authz/http`) returns `{ allowed }` for `{ permission, resource? }`.

- [`cdd293e`](https://github.com/DavideCarvalho/adonis-authz/commit/cdd293e506792c1e4c0632987a6b5675fed2942b) - fix: consistent super-admin across can/hasRole/hasAnyRole; collapse super-admin layers; drop resolveTenant:'context' magic string; tighten DiagnosticEvent/CanHttpContext types

  - **Bug fix:** `hasAnyRole` now honors the `superAdmin` hook and global super-admin roles, matching `can` and `hasRole`. Previously a global/hook super-admin got `true` from `hasRole('x')` but `false` from `hasAnyRole(['x'])`.
  - The two parallel super-admin mechanisms (the `superAdmin` hook and `superAdminRoles`/global roles) are collapsed into a single private guard used identically by `can`, `hasRole`, and `hasAnyRole`. Global permission grants (`globalRoleGrants`) are now folded into the single permission-union site in `can` only — role checks never consult permission grants.
  - **Breaking (pre-1.0):** `resolveTenant` no longer accepts the `'context'` magic string; pass a resolver instead. Use the exported `tenantFromContext` for the previous built-in behavior: `resolveTenant: tenantFromContext`.
  - Tightened contracts: dropped the open `[key: string]: unknown` index signatures from `DiagnosticEvent` and `CanHttpContext` so the documented typed fields narrow.

## 0.2.0

### Minor Changes

- [`00e3562`](https://github.com/DavideCarvalho/adonis-authz/commit/00e35620529d659607c750f0adc1a04b7075a420) - Add identityUserRef seam for pairing with an authentication provider (e.g. AuthKit)

- [`518aa72`](https://github.com/DavideCarvalho/adonis-authz/commit/518aa720ca2346edd84b4b539ff31e4661222c33) - Require AdonisJS v7 (bump @adonisjs/\* peers; Bouncer 4, Lucid 22)
