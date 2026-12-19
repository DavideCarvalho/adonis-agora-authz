# `@adonis-agora/authz`

[![npm version](https://img.shields.io/npm/v/@adonis-agora/authz)](https://www.npmjs.com/package/@adonis-agora/authz) [![npm downloads](https://img.shields.io/npm/dm/@adonis-agora/authz)](https://www.npmjs.com/package/@adonis-agora/authz) [![CI](https://github.com/DavideCarvalho/adonis-agora-authz/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/DavideCarvalho/adonis-agora-authz/actions/workflows/ci.yml) [![license](https://img.shields.io/npm/l/@adonis-agora/authz)](https://www.npmjs.com/package/@adonis-agora/authz)

> Bouncer-integrated, DB-backed **RBAC** for **AdonisJS** — roles, permissions,
> wildcard matching and multi-tenancy on top of
> [`@adonisjs/bouncer`](https://docs.adonisjs.com/guides/security/authorization),
> with pluggable stores. Part of the
> [Agora](https://github.com/DavideCarvalho) ecosystem.

It does **not** replace Bouncer — it registers a small set of static Bouncer
abilities (`can`, `hasRole`) whose body consults a database-backed permission
store. You keep using `ctx.bouncer.allows(...)` and `@can(...)` exactly as you
do today.

## Install

```sh
npm i @adonis-agora/authz
node ace configure @adonis-agora/authz
node ace migration:run   # if you use the Lucid store
```

## Use

```ts
// app/abilities/authz.ts was published for you:
import { can, hasRole } from '#abilities/authz'

// In a controller / route:
await ctx.bouncer.allows('can', 'posts.edit', post)   // wildcard: posts.* ⊇ posts.edit
await ctx.bouncer.authorize('hasRole', 'admin')
```

```edge
@can('can', 'posts.edit')
  <a href="/posts/{{ post.id }}/edit">Edit</a>
@end
```

Grant from the CLI or programmatically:

```sh
node ace authz:roles:grant editor posts.edit
node ace authz:assignments:add editor 42
```

Need resource-aware allow **and deny** from an external policy engine? Plug a
`decisionProvider` into `config/authz.ts` — a Cerbos adapter ships at
`@adonis-agora/authz/cerbos` (no extra runtime dependency; bring your own
`@cerbos/http` client). It runs right after the super-admin check, batches
`authz.canMany`, and maps Cerbos query plans onto `accessibleBy` scopes.

See the [docs](./docs) for concepts (wildcards, tenancy), config drivers, the
Lucid mixin, ace commands and testing.

## Live config reload

`config/authz.ts` can export a plain config object as before, or a `configProvider` from
`@adonisjs/core` when the values come from a config server / `@adonis-agora/config`:

```ts title="config/authz.ts"
import { configProvider } from '@adonisjs/core'
import { defineConfig, stores } from '@adonis-agora/authz'

export default configProvider.create(async () =>
  defineConfig({
    default: 'lucid',
    stores: {
      memory: stores.memory(),
      lucid: stores.lucid({ connection: 'pg' }),
    },
    roleGrants: { editor: ['posts.edit'] },
  }),
)
```

Import the service singleton and call `authz.reload()` to re-resolve the source (or
`authz.reload(nextConfig)` to apply a config directly). The `AuthzService` instance behind the
singleton and the `services/main` object stay the same; on failure the previous config keeps
serving. With `@adonis-agora/config`, subscribe to the keys that may change:

```ts
import config from '@adonis-agora/config/services/main'
import authz from '@adonis-agora/authz/services/main'

config.onChange('authz.*', () => authz.reload())
```

Reload swaps the config-dependent pieces atomically: the active store (reused when its key and
provider are unchanged; built-in `stores.memory()` / `stores.lucid()` compare by options, custom
factories by reference), `superAdmin`, `resolveSubjectRef`, `tenant`, `resolveTenant`,
`superAdminRoles`, `resolveRoles`, `resolveRoleMembers`, `resolveGlobalRoleMembers`, `roleGrants`,
`catalog`, `scopes`, `decisionProvider` and `tenancy`. A changed store factory builds a new store
(the old one has no close hook and is left to GC); existing per-request caches are dropped.

Caveats: enabling/disabling `devTools` is boot-wired and rejected on reload (restart to change
it; its hooks/options inside an already-enabled `devTools` are read live). The `authz.schema`
doctor check is registered at boot from the active store's `schema`, so switching a store's
schema on reload applies to runtime queries while the doctor check set changes after restart.
An invalid config, a failing store factory or a boot-only change throws and keeps the previous
config working.

## Dashboards

`authorizeByRoles({ roles: ['ADMIN'] })` is the `authorize` hook for the
`@adonis-agora` dashboards (telescope, durable, media, payments, agent). It
returns an `AuthorizeResult`: `true`, or `{ allowed: false, reason:
'unauthenticated' | 'forbidden' }` so the dashboard can answer `401` vs `403`.

> **Requires the dashboard lib versions that accept `AuthorizeDecision`.** The
> denial is an object (truthy); an older dashboard that treats the result as a
> boolean would let it through. See the minimum versions in
> [`docs/middleware.mdx`](../../docs/middleware.mdx#authorizebyroles--the-same-gate-for-dashboards).

## License

MIT
