# @adonis-agora/authz-react

## 1.0.2

### Patch Changes

- [#309](https://github.com/DavideCarvalho/adonis-agora-authz/pull/309) [`726e2b9`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/726e2b9f87e9a5b0f32702c19e587d54737ae0a6) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - chore(deps): refresh dependency versions within patch/minor ranges.

## 1.0.1

### Patch Changes

- [`71e0b22`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/71e0b22bd9ba98fedb27f80d82fa013788bcf8b3) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - First stable release on npm `latest`. It is 1.0.1 because npm never reuses a version number, and an earlier 1.0.0 was published and then unpublished. There are no code changes since 1.0.0-rc.0.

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

## 0.3.1

### Patch Changes

- [#186](https://github.com/DavideCarvalho/adonis-agora-authz/pull/186) [`91a115d`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/91a115d2a12e828001e3a06a5e3cfd6a0fd51b50) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - perf: `useCan` and `<Can>` compile the share's `permissions` array once (exact grants in a `Set`, only wildcard grants pre-split) and reuse it for every gate that reads the same array, instead of scanning and splitting every grant per gate per render. Matching semantics are unchanged.

## 0.3.0

### Minor Changes

- [#160](https://github.com/DavideCarvalho/adonis-agora-authz/pull/160) [`1afb3a1`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/1afb3a1e84996cbe740fd955d96ef7d197b49cc0) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Drop Node.js 20 and 22: `engines.node` is now `>=24`. Node 20 reached end-of-life on 2026-04-30, and AdonisJS 7, which these packages require as a peer, needs Node 24 or later (`@adonisjs/core` declares `engines.node >=24.0.0`). The supported lines are the ones Node still maintains that AdonisJS 7 accepts: 24 and 26, both tested in CI.

## 0.2.2

### Patch Changes

- [#43](https://github.com/DavideCarvalho/adonis-agora-authz/pull/43) [`e0ee489`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/e0ee489ceb2f94ad484149c14646332e3fca30f8) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Ship TanStack Intent AI-agent skills with both packages: six SKILL.md files
  (`packages/core/skills/authz-*`, `packages/react/skills/authz-react-ui`) plus
  repo-level `_artifacts/` (domain map, skill spec, skill tree), validated by
  `intent validate` and a new `.github/workflows/check-skills.yml`. Skills are
  published via the new `skills/` entry in each package's `files` array.

## 0.2.1

### Patch Changes

- [#32](https://github.com/DavideCarvalho/adonis-agora-authz/pull/32) [`bd9ce3e`](https://github.com/DavideCarvalho/adonis-agora-authz/commit/bd9ce3e66e8abef73216e26d73cc3af994289a86) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Fix `engines.node`, which was published as the exact version `v26.7.0` instead
  of a supported range. Every consumer on any other Node version got an engine
  warning on install, and installs under `engine-strict` failed outright. The
  field is back to `>=20.6.0`, and Renovate no longer treats it as a pinnable
  dependency.

## 0.2.0

### Version reset to 0.x

This package started at `0.1.0` but a changesets peer-dependency quirk majored it on every
`@adonis-agora/authz` release (`0.1.0 → 1.0.0 → 2.0.0 → 3.0.0`), overstating its maturity. The
package is pre-1.0. The `@adonis-agora/authz` peer range is now `>=0.9.0 <1`, so authz 0.x minors
no longer force a major here. The `1.0.0`–`3.0.1` versions are deprecated; use `0.x`.

### Patch Changes

- Updated dependencies [[`ad2dff0`](https://github.com/DavideCarvalho/adonis-authz/commit/ad2dff0bb7a12943e47ae05d72604ec754523589)]:
  - @adonis-agora/authz@0.10.0

## 3.0.0

### Patch Changes

- Updated dependencies [[`afe5d3b`](https://github.com/DavideCarvalho/adonis-authz/commit/afe5d3b2fe0fbfed65f2645d120be16c307c6afe)]:
  - @adonis-agora/authz@0.9.0

## 2.0.0

### Patch Changes

- Updated dependencies [[`e2cb451`](https://github.com/DavideCarvalho/adonis-authz/commit/e2cb45176db474b40b51bedf85277074f95b77a0)]:
  - @adonis-agora/authz@0.8.0

## 1.0.0

### Patch Changes

- Updated dependencies [[`c9d2d0f`](https://github.com/DavideCarvalho/adonis-authz/commit/c9d2d0f4025a3b9063ad9fadaaed071a6f9cebdc)]:
  - @adonis-agora/authz@0.7.0

## 0.1.0

### Minor Changes

- [#9](https://github.com/DavideCarvalho/adonis-authz/pull/9) [`50ec77f`](https://github.com/DavideCarvalho/adonis-authz/commit/50ec77f0b81a7deeec089e286b877bcfb20148d2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - New package: `@adonis-agora/authz-react`. React/Inertia bindings for `@adonis-agora/authz`:

  - `buildAuthzShare(authz, user, scope?)` (server, `@adonis-agora/authz-react/server`) — builds the Inertia share from `AuthzService#effectiveRoles`/`#effectivePermissions` (store ∪ roleGrants ∪ resolveRoles ∪ context), the same union `can()` uses, so client-side gating matches the server decision.
  - `AuthzProvider`/`useAuthz` (client) — read the share from an optional `<AuthzProvider>` context, falling back to `usePage().props.authz`.
  - `useCan(permission)` and `<Can permission="..."> | <Can role="...">` — wildcard-aware permission gating (a client-safe port of the core's matcher) and exact role gating, fail-closed with no share.

  Ships as two subpaths (`.` for the client bundle, `./server` for the Inertia middleware) so the server-only `AuthzService` type import never reaches the client bundle.
