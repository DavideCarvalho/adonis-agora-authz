import {
  APP_SUBJECT_TYPE,
  appCapabilitiesFor,
  appSubjectRef,
  capabilityAllows,
  isAppCaller,
} from './agora/app_caller.js';
import { globalRolesForSubject, isContextSubject } from './agora/context.js';
import {
  type AuthzTenancyOption,
  contextTenant,
  mappedTenantRoles,
  resolveAuthzTenancy,
} from './agora/tenancy.js';
import {
  type DecisionContext,
  type DecisionProvider,
  type DecisionVerdict,
  normalizeVerdict,
} from './decision_provider.js';
import type { AuthzCatalog, AuthzConfig } from './define_config.js';
import { PermissionCache } from './permission_cache.js';
import { permissionSatisfied } from './permission_matcher.js';
import { currentRequestScope } from './request_scope.js';
import {
  normalizeScope,
  type ResourceKey,
  type ScopeConstraint,
  ScopeRegistry,
  scopeAll,
  scopeNone,
} from './scope_core.js';
import {
  type AuthzCacheConfig,
  clearSharedStoreCaches,
  normalizeCacheConfig,
  SharedStoreCache,
} from './shared_cache.js';
import type { PermissionStore } from './store.js';
import {
  defaultResolveSubjectRef,
  normalizeSubjectRef,
  type ResolveSubjectRef,
  type SubjectRef,
  type SubjectRefInput,
  type TenantScope,
} from './subject_ref.js';

export { tenantFromContext } from './agora/context.js';

/**
 * Super-admin hook (ported from nestjs-authz). Receives the mapped {@link SubjectRef},
 * the ability/permission being checked and — when there is one — the resource: the
 * `resource` passed to {@link AuthzService.can} / the Bouncer `can` ability, or the
 * {@link ResourceKey} for {@link AuthzService.scope} (so a hook can scope its bypass).
 * Role checks pass no resource.
 *
 * - `true`  → allow (short-circuit).
 * - `false` → deny (short-circuit). Super-admin is the only hook whose `false`
 *   actively denies.
 * - nullish → fall through to the normal RBAC resolution.
 */
export type SuperAdminHook = (
  user: SubjectRef,
  ability: string,
  resource?: unknown,
) => boolean | undefined | Promise<boolean | undefined>;

/**
 * Why a permission check resolved the way it did — the "why" behind a 403 (or a grant).
 *
 * - `super-admin` — the `superAdmin` hook or a `superAdminRoles` role decided;
 * - `decision-provider` — the external {@link DecisionProvider} allowed or denied;
 * - `permission` — an RBAC grant (store or `roleGrants`, wildcard-aware) satisfied it;
 * - `anonymous` — no user could be mapped (and nothing above allowed);
 * - `no-grant` — a known user without a matching grant.
 */
export type AuthzDecisionReason =
  | 'super-admin'
  | 'decision-provider'
  | 'permission'
  | 'anonymous'
  | 'no-grant';

/** The outcome of {@link AuthzService.check}: the verdict, its reason and an optional message. */
export interface AuthzDecision {
  allowed: boolean;
  reason: AuthzDecisionReason;
  /** A human-readable reason, when the deciding source supplied one (e.g. a decision provider). */
  message?: string;
}

/** What {@link AuthzService.explainCheck} returns: the decision and how it was reached. */
export interface AuthzExplanation extends AuthzDecision {
  subject: SubjectRef;
  permission: string;
  /** The tenant the check ran in; `null` = the global scope. */
  tenant: string | null;
  /** A super-admin hook or `superAdminRoles` role allowed it. */
  superAdmin: boolean;
  /** What the decision provider said; `none` when there is none configured. */
  decisionProvider: 'none' | 'not-consulted' | 'allowed' | 'denied' | 'abstained';
  effectiveRoles: string[];
  /** Where each effective role came from. */
  roleSources: { context: string[]; tenant: string[]; app: string[]; store: string[] };
  /** Effective roles whose permissions (store or `roleGrants`) cover `permission`, and which ones. */
  grantingRoles: Array<{ role: string; matched: string[] }>;
  /** Permissions granted to the subject outside those roles that cover `permission`. */
  directGrants: string[];
  /** For an app subject: the capabilities of its service token that cover `permission`. */
  tokenCapabilities: string[];
}

/** Options accepted by {@link AuthzService.check} / {@link AuthzService.can}. */
export interface AuthzCheckOptions {
  /** Explicit tenant scope (else resolved from the service's tenant config). */
  scope?: TenantScope;
  /**
   * A cache to coalesce store reads. Defaults to the current request's cache (see
   * {@link AuthzService.requestCache}); outside a request, each call reads the store.
   */
  cache?: PermissionCache;
  /**
   * The resource the check is about (e.g. a model instance). Handed to the `superAdmin` hook
   * and the {@link DecisionProvider}; RBAC grants are model-less and ignore it.
   */
  resource?: unknown;
}

/** One item of {@link AuthzService.checkMany} / {@link AuthzService.canMany}. */
export interface AuthzCheckRequest {
  permission: string;
  resource?: unknown;
}

/** Reads the active tenant for the current request (e.g. from HTTP context). */
export type TenantResolver = () => string | undefined | TenantScope | undefined;

export interface AuthzServiceOptions {
  store: PermissionStore;
  /**
   * Opt-in cross-request cache for the hot STORE reads only (`getRolesForSubject` /
   * `getPermissionsForSubject`), keyed by (subject, tenant). `false`/unset (default) keeps
   * the existing behavior: every request reads the store once per (subject, tenant).
   * `true` uses the defaults (30 s TTL, 10 000 entries); an object tunes `ttl` (ms) and
   * `maxEntries` (LRU). Context/token roles and `resolveRoles` are never cached across
   * requests. Built-in Memory/Lucid stores and provisioning clear the cache automatically
   * after writes; custom stores can call {@link AuthzService.clearCache} after direct
   * writes, or let the TTL expire.
   */
  cache?: AuthzCacheConfig;
  superAdmin?: SuperAdminHook;
  resolveSubjectRef?: ResolveSubjectRef;
  tenant?: TenantResolver;
  /**
   * Opt-in tenant auto-scope (feature B). When a check gets no explicit tenant
   * and no `tenant` resolver yields one, default the tenant to a resolver's
   * value. Pass {@link tenantFromContext} to default to the active Agora
   * context's `tenantId`, or any custom resolver. Default (unset) leaves
   * behavior unchanged — no context → `''` global scope.
   */
  resolveTenant?: () => string | undefined;
  /**
   * Opt-in global-role bridge (feature C). Global role names that grant
   * super-admin (short-circuit allow). Read structurally from the active Agora
   * context store (`globalRoles`, written by authkit). No DB seeding.
   */
  superAdminRoles?: string[];
  /**
   * Resolve as roles do app para um usuário — a fonte que NÃO está no token nem no store authz
   * (tipicamente uma tabela do domínio, ex. `user_roles`). As roles retornadas entram na união do
   * `can()`/`hasRole()`/`scope()` e são mapeadas por {@link roleGrants}, exatamente como as roles
   * globais do contexto. Opcional: ausente → só token + store decidem.
   */
  resolveRoles?: (user: SubjectRef, scope?: TenantScope) => Promise<string[]> | string[];
  /**
   * Domain reverse seam — the reverse counterpart of {@link resolveRoles}. Given a role, return the
   * user ids/refs that hold it in the app's OWN role store (typically a domain table, e.g.
   * `user_roles`), the source that is neither in the token nor in the authz store. Its results join
   * the union of {@link AuthzService.subjectsWithRole}. Optional: absent → only the authz store and the
   * global seam contribute. Bare `string` ids are normalized to the default user type; a
   * {@link SubjectRefInput} object is normalized as-is.
   */
  resolveRoleMembers?: (
    role: string,
    scope?: TenantScope,
  ) => Promise<Array<string | SubjectRefInput>> | Array<string | SubjectRefInput>;
  /**
   * Global/IdP reverse seam — the reverse counterpart of the global context (token) role claim.
   * Given a role, return the user ids/refs that hold it as an IdP/global role (e.g. scanning the
   * authenticator's accounts by their `globalRoles`). authz owns the "global" concept so it can layer
   * global-specific policy later (e.g. `superAdminRoles`); the authenticator gains no role-query
   * method. Its results join the union of {@link AuthzService.subjectsWithRole}. Optional: absent → the
   * global side contributes nothing.
   */
  resolveGlobalRoleMembers?: (
    role: string,
    scope?: TenantScope,
  ) => Promise<Array<string | SubjectRefInput>> | Array<string | SubjectRefInput>;
  /**
   * Mapa role → permissões/wildcards, aplicado às roles EFETIVAS (contexto + resolver) sem seed no
   * store. (Antes: `globalRoleGrants`; renomeado porque não é só das roles globais.)
   */
  roleGrants?: Record<string, string[]>;
  /** The declared roles → permissions catalog (`catalog` in config/authz.ts), for {@link AuthzService.permissionCatalog}. */
  catalog?: AuthzCatalog;
  /**
   * Query-scope registry (feature E). Pre-built {@link ScopeRegistry} mapping each
   * resource to a scope filter for {@link AuthzService.scope} / the Lucid
   * `accessibleBy` helper. A shared default registry is created when unset, so a
   * host may also register via {@link AuthzService.scopes}.
   */
  scopes?: ScopeRegistry;
  /**
   * External policy decision point (Cerbos, OPA, …). Consulted right after the super-admin
   * check by {@link AuthzService.can}/{@link AuthzService.check}/{@link AuthzService.canMany}
   * (`decide`/`decideMany`) and by {@link AuthzService.scope} (`planScope`). It can allow,
   * deny or abstain (`undefined`). See {@link DecisionProvider} for the full precedence.
   */
  decisionProvider?: DecisionProvider;
  /**
   * Organization-as-tenant. With tenancy on (default `'inherit'`: `tenancy.enabled` in
   * `config/context.ts`), a check with no explicit `scope` and no `tenant`/`resolveTenant` runs in
   * the active context tenant's scope, and `tenancy.roles` maps the caller's role inside that
   * tenant to authz roles there. Off (or no `@adonis-agora/context`): unchanged behaviour.
   */
  tenancy?: AuthzTenancyOption;
  /**
   * The resolved `config/authz.ts` applied to this service. Set by `AuthzProvider`; a direct
   * `new AuthzService(...)` has no config file and starts from `{}`.
   *
   * @internal
   */
  config?: AuthzConfig;
  /**
   * Provider hooks that re-resolve `config/authz.ts` and build the next config-dependent state on
   * {@link AuthzService.reload}. A direct `new AuthzService(...)` has none and cannot reload.
   *
   * @internal
   */
  configHooks?: AuthzConfigHooks;
}

/** The next state built by a provider before {@link AuthzService.reload} swaps it in. @internal */
export interface AuthzServiceState {
  config: AuthzConfig;
  options: AuthzServiceOptions;
}

/** How a provider-bound {@link AuthzService} resolves and rebuilds its config on reload. @internal */
export interface AuthzConfigHooks {
  /** Without an input: re-resolve `config/authz.ts` (including a `configProvider`) and validate it. */
  resolve(nextConfig?: AuthzConfig): Promise<AuthzConfig>;
  /** Validate boot-only constraints and build the next config-dependent state from `config`. */
  build(
    config: AuthzConfig,
    previous: { config: AuthzConfig; store: PermissionStore },
  ): Promise<AuthzServiceState>;
  /** Called synchronously right after the service swaps to `config` (config readers update too). */
  applied?(config: AuthzConfig): void;
}

function normalizeTenantResolver(value: string | TenantScope | undefined): TenantScope | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string') return { tenantId: value };
  return value;
}

/**
 * The authorization engine that Bouncer abilities consult. It maps a host user
 * to a {@link SubjectRef}, applies the super-admin hook, then resolves a permission
 * via the {@link PermissionStore} using WILDCARD matching (so `posts.*` grants
 * `posts.edit`). Roles are checked exactly.
 *
 * Resolution order for {@link can} mirrors the port:
 *   1. super-admin hook / `superAdminRoles` (may allow or deny);
 *   2. the optional {@link DecisionProvider} (may allow, deny or abstain);
 *   3. wildcard permission grant from the store ∪ `roleGrants` (grant-only);
 *   4. otherwise deny.
 */
export class AuthzService {
  #store!: PermissionStore;
  private superAdmin: SuperAdminHook | undefined;
  private resolveSubjectRef!: ResolveSubjectRef;
  private tenant: TenantResolver | undefined;
  private resolveTenant: (() => string | undefined) | undefined;
  private superAdminRoles!: ReadonlySet<string>;
  private roleGrants: Record<string, string[]> | undefined;
  private catalog: AuthzCatalog | undefined;
  private tenancyOption: AuthzTenancyOption | undefined;
  private resolveRolesFn:
    | ((user: SubjectRef, scope?: TenantScope) => Promise<string[]> | string[])
    | undefined;
  private resolveRoleMembersFn:
    | ((
        role: string,
        scope?: TenantScope,
      ) => Promise<Array<string | SubjectRefInput>> | Array<string | SubjectRefInput>)
    | undefined;
  private resolveGlobalRoleMembersFn:
    | ((
        role: string,
        scope?: TenantScope,
      ) => Promise<Array<string | SubjectRefInput>> | Array<string | SubjectRefInput>)
    | undefined;

  #scopes!: ScopeRegistry;
  #decisionProvider: DecisionProvider | undefined;
  #config: AuthzConfig;
  #configHooks: AuthzConfigHooks | undefined;
  #reloadQueue: Promise<void> = Promise.resolve();

  /** The permission store currently backing this service. Swapped on {@link reload}. */
  get store(): PermissionStore {
    return this.#store;
  }

  /** The query-scope registry (resource → scope filter). See {@link scope}. */
  get scopes(): ScopeRegistry {
    return this.#scopes;
  }

  /** The external decision point, when configured. See {@link DecisionProvider}. */
  get decisionProvider(): DecisionProvider | undefined {
    return this.#decisionProvider;
  }

  /** The resolved `config/authz.ts` currently applied (swapped on {@link reload}). */
  get config(): AuthzConfig {
    return this.#config;
  }

  /** One {@link PermissionCache} per request object (see {@link currentRequestScope}). */
  private requestCaches = new WeakMap<object, PermissionCache>();

  /** Opt-in cross-request store read cache (undefined unless `cache` is enabled). */
  #storeCache: SharedStoreCache | undefined;

  /** Stable reference so {@link PermissionCache.matcher} memoizes across checks. */
  private readonly grantsForRoles = (roles: readonly string[]): string[] =>
    this.rolePermissionGrants(roles);

  constructor(options: AuthzServiceOptions) {
    const { config, configHooks, ...state } = options;
    this.#configHooks = configHooks;
    this.#config = config ?? {};
    this.#applyState(state);
  }

  #applyState(options: AuthzServiceOptions) {
    // Validate before mutating anything, so a bad config on reload keeps the old state.
    const cacheConfig = normalizeCacheConfig(options.cache);
    this.#store = options.store;
    this.superAdmin = options.superAdmin;
    this.resolveSubjectRef = options.resolveSubjectRef ?? defaultResolveSubjectRef;
    this.tenant = options.tenant;
    this.resolveTenant = options.resolveTenant;
    this.superAdminRoles = new Set(options.superAdminRoles ?? []);
    this.roleGrants = options.roleGrants;
    this.catalog = options.catalog;
    this.resolveRolesFn = options.resolveRoles;
    this.resolveRoleMembersFn = options.resolveRoleMembers;
    this.resolveGlobalRoleMembersFn = options.resolveGlobalRoleMembers;
    this.#scopes = options.scopes ?? new ScopeRegistry();
    this.#decisionProvider = options.decisionProvider;
    this.tenancyOption = options.tenancy;
    this.#storeCache?.dispose();
    this.#storeCache = cacheConfig
      ? new SharedStoreCache(this.#store, cacheConfig.ttl, cacheConfig.maxEntries)
      : undefined;
  }

  /**
   * Reload `config/authz.ts` in place, keeping this same {@link AuthzService} instance (the
   * `@adonis-agora/authz/services/main` singleton and anything holding the service keep working).
   *
   * - Without arguments: re-resolves the config source — `config/authz.ts`, including a
   *   `configProvider` that pulls values from a config server / `@adonis-agora/config`.
   * - With a config: validates and applies that config directly.
   *
   * The next config goes through `defineConfig` and the library's store checks, and the
   * config-dependent pieces are built BEFORE anything is swapped. The active store is reused when
   * its key and provider did not change; a changed store factory builds the new store (the old one
   * has no close hook and is left to GC). If resolving, validating or building fails, this throws
   * and the previous configuration keeps serving untouched. Boot-wired `devTools` enable/disable
   * is refused with an error until restart.
   *
   * ```ts
   * import authz from '@adonis-agora/authz/services/main'
   * await authz.reload()
   * ```
   */
  reload(nextConfig?: AuthzConfig): Promise<AuthzConfig> {
    const run = this.#reloadQueue.then(
      () => this.#performReload(nextConfig),
      () => this.#performReload(nextConfig),
    );
    this.#reloadQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #performReload(nextConfig?: AuthzConfig): Promise<AuthzConfig> {
    const hooks = this.#configHooks;
    if (!hooks) {
      throw new Error(
        '[@adonis-agora/authz] reload() is only available on the AuthzService bound by AuthzProvider (config/authz.ts). Register the authz provider, or call reload() on that singleton.',
      );
    }
    const config = await hooks.resolve(nextConfig);
    const next = await hooks.build(config, { config: this.#config, store: this.#store });
    // Atomic, synchronous swap: everything is built and validated before this line.
    this.#applyState(next.options);
    this.#config = next.config;
    this.requestCaches = new WeakMap();
    hooks.applied?.(this.#config);
    return this.#config;
  }

  /**
   * Every permission this app knows, sorted: the `catalog` in config/authz.ts (its permissions and
   * those of its roles), the permissions `roleGrants` hands out, and those in the store. What
   * another app may be granted on this one: `@adonis-agora/authkit-client` publishes it to the Hub
   * for the console's "Apps it can call" picker.
   */
  async permissionCatalog(): Promise<string[]> {
    const names = new Set<string>();
    for (const p of this.catalog?.permissions ?? []) names.add(p);
    for (const perms of Object.values(this.catalog?.roles ?? {}))
      for (const p of perms) names.add(p);
    for (const perms of Object.values(this.roleGrants ?? {})) for (const p of perms) names.add(p);
    for (const p of await this.store.listPermissions()) names.add(p);
    return [...names].filter((p) => typeof p === 'string' && p !== '').sort();
  }

  /**
   * The active context tenant authz scopes by, when tenancy is on (see
   * {@link AuthzServiceOptions.tenancy}): its id, kind and the caller's role in it. `undefined`
   * when tenancy is off, outside a request, inside `Context.allTenants()`, or without a tenant
   * of a kind authz honours.
   */
  contextTenant(): { id: string; kind: string; role?: string } | undefined {
    const active = contextTenant(resolveAuthzTenancy(this.tenancyOption));
    if (active === undefined) return undefined;
    const { id, kind, role } = active.tenant;
    return role !== undefined ? { id, kind, role } : { id, kind };
  }

  /** Whether tenancy is on for authz right now (its `tenancy` option against `config/context.ts`). */
  tenancyEnabled(): boolean {
    return resolveAuthzTenancy(this.tenancyOption).enabled;
  }

  /** Map a host user object to a canonical {@link SubjectRef} (or undefined). */
  refOf(user: unknown): SubjectRef | undefined {
    // An app calling this one (`ctx.agora.caller`) is the subject `{ type: 'app', id: <name> }`.
    if (isAppCaller(user)) return appSubjectRef(user.app);
    const input = this.resolveSubjectRef(user);
    if (input == null) return undefined;
    return normalizeSubjectRef(input);
  }

  /**
   * The active tenant scope. Precedence: explicit `scope` arg → configured
   * `tenant` resolver → opt-in `resolveTenant` (feature B, e.g. the Agora
   * context) → with tenancy on and neither of those configured, the active context
   * tenant. When nothing yields a tenant, returns `undefined` (global `''`).
   */
  currentScope(scope?: TenantScope): TenantScope | undefined {
    if (scope) return scope;
    if (this.tenant) {
      const fromResolver = normalizeTenantResolver(this.tenant());
      if (fromResolver) return fromResolver;
    }
    if (this.resolveTenant) {
      const fromContext = this.resolveTenant();
      if (fromContext) return { tenantId: fromContext };
    }
    if (!this.tenant && !this.resolveTenant) {
      const active = this.contextTenant();
      if (active) return { tenantId: active.id };
    }
    return undefined;
  }

  /**
   * The single super-admin guard, consulted identically by {@link can},
   * {@link hasRole}, and {@link hasAnyRole}. Returns:
   *
   * - `true`  → super-admin granted (caller should short-circuit allow);
   * - `false` → super-admin actively denied (caller should short-circuit deny);
   * - `undefined` → no verdict, fall through to normal resolution.
   *
   * It applies the {@link SuperAdminHook} first (the only hook whose `false`
   * denies), then the global super-admin roles (feature C).
   */
  private async superAdminVerdict(
    ref: SubjectRef,
    ability: string,
    resource?: unknown,
  ): Promise<boolean | undefined> {
    if (this.superAdmin) {
      const verdict =
        resource === undefined
          ? await this.superAdmin(ref, ability)
          : await this.superAdmin(ref, ability, resource);
      if (verdict === true) return true;
      if (verdict === false) return false;
    }
    if (this.isGlobalSuperAdmin(ref)) return true;
    return undefined;
  }

  /**
   * Whether `user` is a super-admin through a `superAdminRoles` role (the context's global roles,
   * only for the context's own subject). The `superAdmin` hook is not consulted: it answers per
   * ability.
   */
  isSuperAdminByRole(user: unknown): boolean {
    const ref = this.refOf(user);
    return ref !== undefined && this.isGlobalSuperAdmin(ref);
  }

  /**
   * Global-role bridge (feature C): is any of `ref`'s global roles (read structurally from the
   * Agora context store, and only when `ref` is the context's own subject) a configured
   * super-admin role?
   */
  private isGlobalSuperAdmin(ref: SubjectRef): boolean {
    if (this.superAdminRoles.size === 0) return false;
    for (const role of globalRolesForSubject(ref)) {
      if (this.superAdminRoles.has(role)) return true;
    }
    return false;
  }

  /**
   * The effective roles for an ALREADY-RESOLVED ref: the global roles from the
   * context (token), only when `ref` IS the context's subject, ∪ the app's roles (the {@link resolveRoles} seam) ∪ the
   * store's roles. {@link can}, {@link scope} and {@link hasRole} already hold a
   * resolved `ref` and call this directly, so they never run `refOf` twice; the
   * public {@link effectiveRoles}/{@link effectivePermissions} (consumed by
   * `buildAuthzShare` in authz-react, which only has the host user object)
   * resolve `ref` once and delegate here. Public so the lazy service singleton
   * (`services/main`) can build a {@link PermissionCache} over it.
   */
  async effectiveRolesForRef(ref: SubjectRef, tenant?: TenantScope): Promise<string[]> {
    const contextRoles = globalRolesForSubject(ref);
    const tenantRoles = this.tenantRolesForRef(ref, tenant);
    const appRoles = this.resolveRolesFn ? await this.resolveRolesFn(ref, tenant) : [];
    const storeRoles = await this.storeRoles(ref, tenant);
    return [...new Set([...contextRoles, ...tenantRoles, ...appRoles, ...storeRoles])];
  }

  /** Store role read, through the opt-in cross-request cache when enabled. */
  private storeRoles(ref: SubjectRef, tenant?: TenantScope): Promise<string[]> {
    return this.#storeCache
      ? this.#storeCache.getRoles(ref, tenant)
      : this.store.getRolesForSubject(ref, tenant);
  }

  /** Store permission read, through the opt-in cross-request cache when enabled. */
  private storePermissions(ref: SubjectRef, tenant?: TenantScope): Promise<string[]> {
    return this.#storeCache
      ? this.#storeCache.getPermissions(ref, tenant)
      : this.store.getPermissionsForSubject(ref, tenant);
  }

  /**
   * The roles `ref` holds through its role inside the tenant `tenant` (`tenancy.roles`): only for
   * the context's own subject (the role belongs to the caller of this request) and only in that
   * tenant's scope, never globally.
   */
  tenantRolesForRef(ref: SubjectRef, tenant?: TenantScope): string[] {
    if (this.tenancyOption === undefined || this.tenancyOption === false) return [];
    if (typeof this.tenancyOption !== 'object' || this.tenancyOption.roles === undefined) return [];
    if (!tenant?.tenantId || !isContextSubject(ref)) return [];
    return mappedTenantRoles(resolveAuthzTenancy(this.tenancyOption), tenant.tenantId);
  }

  /**
   * As roles efetivas do usuário para decisão: as globais do contexto (token) unidas às do app
   * (o seam `resolveRoles`) e às do STORE. Público: o `buildAuthzShare` do authz-react o usa para o
   * gating de UI casar com a decisão de servidor. Passa `cache` para partilhar a leitura única do
   * request (o seam e o store correm uma só vez por usuário+tenant).
   */
  async effectiveRoles(
    user: unknown,
    scope?: TenantScope,
    options: { cache?: PermissionCache } = {},
  ): Promise<string[]> {
    const ref = this.refOf(user);
    if (!ref) return [];
    const tenant = this.currentScope(scope);
    const cache = options.cache ?? this.requestCache();
    return cache ? cache.getRoles(ref, tenant) : this.effectiveRolesForRef(ref, tenant);
  }

  /**
   * Todas as permissões efetivas do usuário: as do store unidas às concedidas por `roleGrants` sobre
   * as roles efetivas. Público — a fonte da verdade que `can()` e o `buildAuthzShare` compartilham.
   * Com `cache`, as duas leituras (roles e permissões) saem do memo do request.
   */
  async effectivePermissions(
    user: unknown,
    scope?: TenantScope,
    options: { cache?: PermissionCache } = {},
  ): Promise<string[]> {
    const ref = this.refOf(user);
    if (!ref) return [];
    const tenant = this.currentScope(scope);
    const cache = options.cache ?? this.requestCache();
    const granted = cache
      ? [...(await cache.getPermissions(ref, tenant))]
      : await this.storePermissions(ref, tenant);
    const roles = cache
      ? await cache.getRoles(ref, tenant)
      : await this.effectiveRolesForRef(ref, tenant);
    return [
      ...new Set([
        ...granted,
        ...this.rolePermissionGrants(roles),
        ...appCapabilitiesFor(ref, user),
      ]),
    ];
  }

  /** As permissões concedidas por um conjunto de roles via {@link roleGrants} (sem seed no store). */
  private rolePermissionGrants(roles: readonly string[]): string[] {
    if (!this.roleGrants) return [];
    const grants: string[] = [];
    for (const role of roles) {
      const perms = this.roleGrants[role];
      if (perms) grants.push(...perms);
    }
    return grants;
  }

  /**
   * A fresh per-request cache bound to the active store. The service injects its
   * own effective-roles union (context ∪ `resolveRoles` ∪ store) so the cache
   * memoizes BOTH dimensions a check reads — one role resolution and one
   * permission read per (user, tenant) per request, no matter how many
   * `can()`/`hasRole()` calls the request makes.
   */
  createCache(): PermissionCache {
    const storeCache = this.#storeCache;
    const reads = storeCache
      ? {
          roles: (ref: SubjectRef, tenant?: TenantScope) => storeCache.getRoles(ref, tenant),
          permissions: (ref: SubjectRef, tenant?: TenantScope) =>
            storeCache.getPermissions(ref, tenant),
        }
      : undefined;
    return new PermissionCache(
      this.store,
      (ref, tenant) => this.effectiveRolesForRef(ref, tenant),
      reads,
    );
  }

  /**
   * Clear the opt-in cross-request store cache for the active store (every service reading
   * from that store). A no-op when the cache is disabled. Built-in store mutations and
   * provisioning actions clear it automatically; call this after writes to a custom store.
   */
  clearCache(): void {
    clearSharedStoreCaches(this.#store);
  }

  /**
   * The cache a call uses when it is not handed one: the current request's, created on
   * first use and keyed by the request's Agora context store (or the AdonisJS
   * `HttpContext` when async local storage is enabled). Every `can`/`check`/`hasRole`/
   * `scope` in one request (`user.can()`, Bouncer abilities, `/authz/can`, middleware)
   * shares one role read and one permission read per user and tenant. `undefined`
   * outside a request.
   */
  private requestCache(): PermissionCache | undefined {
    const request = currentRequestScope();
    if (!request) return undefined;
    let cache = this.requestCaches.get(request);
    if (!cache) {
      cache = this.createCache();
      this.requestCaches.set(request, cache);
    }
    return cache;
  }

  /**
   * Does the user hold `permission` (with wildcard matching)? Honors the
   * super-admin hook and the {@link DecisionProvider}. Pass a `cache` to coalesce
   * reads across a request, and `resource` to let the super-admin hook / decision
   * provider see what the check is about. See {@link check} for the reasoned form.
   */
  async can(user: unknown, permission: string, options: AuthzCheckOptions = {}): Promise<boolean> {
    return (await this.check(user, permission, options)).allowed;
  }

  /**
   * {@link can} with the "why": the verdict, the {@link AuthzDecisionReason} and the deciding
   * source's message (e.g. a decision provider's deny message). Resolution order:
   *   1. super-admin (hook or global role) — allow/deny;
   *   2. {@link DecisionProvider.decide} — allow/deny, `undefined` abstains (also for anonymous);
   *   3. anonymous → deny;
   *   4. RBAC grant (store ∪ `roleGrants`, wildcard-aware) → allow, else deny.
   */
  async check(
    user: unknown,
    permission: string,
    options: AuthzCheckOptions = {},
  ): Promise<AuthzDecision> {
    return this.resolveCheck(user, this.refOf(user), permission, options, undefined);
  }

  /**
   * Batch {@link can}: one boolean per request, in order. With a {@link DecisionProvider} that
   * implements `decideMany`, the whole batch costs ONE engine round-trip; RBAC reads share one
   * per-request cache.
   */
  async canMany(
    user: unknown,
    requests: AuthzCheckRequest[],
    options: Omit<AuthzCheckOptions, 'resource'> = {},
  ): Promise<boolean[]> {
    return (await this.checkMany(user, requests, options)).map((d) => d.allowed);
  }

  /**
   * Batch {@link check}. Super-admin is resolved per item first; the items it does not decide go
   * to {@link DecisionProvider.decideMany} in a single call (falling back to per-item `decide`
   * when `decideMany` is absent, throws, or returns the wrong number of verdicts); the rest
   * resolve through RBAC with a shared cache (unless one is passed).
   */
  async checkMany(
    user: unknown,
    requests: AuthzCheckRequest[],
    options: Omit<AuthzCheckOptions, 'resource'> = {},
  ): Promise<AuthzDecision[]> {
    const ref = this.refOf(user);
    const cache = options.cache ?? this.requestCache() ?? this.createCache();
    const base: AuthzCheckOptions = { ...options, cache };
    const results: Array<AuthzDecision | undefined> = [];
    const pending: number[] = [];
    for (const [index, request] of requests.entries()) {
      const superAdmin = ref
        ? await this.superAdminVerdict(ref, request.permission, request.resource)
        : undefined;
      if (superAdmin !== undefined) {
        results[index] = { allowed: superAdmin, reason: 'super-admin' };
      } else {
        results[index] = undefined;
        pending.push(index);
      }
    }

    const prefetched = await this.prefetchDecisions(
      user,
      ref,
      pending.map((i) => requests[i] as AuthzCheckRequest),
      options.scope,
    );
    for (const [position, index] of pending.entries()) {
      const request = requests[index] as AuthzCheckRequest;
      results[index] = await this.resolveCheck(
        user,
        ref,
        request.permission,
        { ...base, resource: request.resource },
        prefetched ? { verdict: prefetched[position] } : undefined,
        true,
      );
    }
    return results as AuthzDecision[];
  }

  /**
   * One {@link DecisionProvider.decideMany} round-trip for a batch, when supported. `undefined`
   * → per-item `decide`. A failing batch call degrades to per-item calls, never fails the batch.
   */
  private async prefetchDecisions(
    user: unknown,
    ref: SubjectRef | undefined,
    requests: AuthzCheckRequest[],
    scope: TenantScope | undefined,
  ): Promise<DecisionVerdict[] | undefined> {
    const provider = this.decisionProvider;
    if (!provider || typeof provider.decideMany !== 'function' || requests.length === 0) {
      return undefined;
    }
    try {
      const verdicts = await provider.decideMany(
        user,
        requests.map((r) =>
          r.resource === undefined
            ? { ability: r.permission }
            : { ability: r.permission, resource: r.resource },
        ),
        this.decisionContext(ref, scope),
      );
      if (!Array.isArray(verdicts) || verdicts.length !== requests.length) return undefined;
      return verdicts;
    } catch {
      return undefined;
    }
  }

  private decisionContext(ref: SubjectRef | undefined, scope?: TenantScope): DecisionContext {
    return { ref, tenant: this.currentScope(scope) };
  }

  /** The single decision path behind {@link check}/{@link checkMany}. */
  private async resolveCheck(
    user: unknown,
    ref: SubjectRef | undefined,
    permission: string,
    options: AuthzCheckOptions,
    prefetched: { verdict: DecisionVerdict } | undefined,
    superAdminResolved = false,
  ): Promise<AuthzDecision> {
    // 1. Super-admin (hook or global role), with the resource so a hook can scope its bypass.
    if (ref && !superAdminResolved) {
      const superAdmin = await this.superAdminVerdict(ref, permission, options.resource);
      if (superAdmin !== undefined) return { allowed: superAdmin, reason: 'super-admin' };
    }

    // 2. External decision point: authoritative allow OR deny; `undefined` abstains.
    //    Consulted for anonymous callers too, so an engine may allow public access.
    const provider = this.decisionProvider;
    if (provider) {
      const verdict = normalizeVerdict(
        prefetched
          ? prefetched.verdict
          : await provider.decide(
              user,
              permission,
              options.resource,
              this.decisionContext(ref, options.scope),
            ),
      );
      if (verdict.allowed !== undefined) {
        return verdict.message !== undefined
          ? { allowed: verdict.allowed, reason: 'decision-provider', message: verdict.message }
          : { allowed: verdict.allowed, reason: 'decision-provider' };
      }
    }

    // 3. Anonymous → deny.
    if (!ref) return { allowed: false, reason: 'anonymous' };

    // 4. RBAC. Single permission-union site: store grants ∪ roleGrants over the effective roles
    // (context ∪ resolveRoles ∪ store — feature C generalized by the resolveRoles seam).
    // Both reads go through the cache (the passed one, else the request's): one role
    // resolution and one permission read per (user, tenant) per request, matched
    // against a set compiled once.
    const scope = this.currentScope(options.scope);
    const cache = options.cache ?? this.requestCache();
    let allowed: boolean;
    let grants: Iterable<string>;
    if (cache) {
      const compiled = await cache.matcher(ref, scope, this.grantsForRoles);
      allowed = compiled.satisfies(permission);
      grants = compiled.granted;
    } else {
      const roles = await this.effectiveRolesForRef(ref, scope);
      const granted = await this.storePermissions(ref, scope);
      const fromRoles = this.rolePermissionGrants(roles);
      allowed =
        permissionSatisfied(granted, permission) || permissionSatisfied(fromRoles, permission);
      grants = [...granted, ...fromRoles];
    }
    if (!allowed && ref.type === APP_SUBJECT_TYPE) {
      allowed = this.appAllows(ref, user, grants, permission);
    }
    return { allowed, reason: allowed ? 'permission' : 'no-grant' };
  }

  /**
   * Whether one grant of `ref` covers `permission`: the `.` rule for every subject, and the Agora
   * capability rule (`:` segments, `media:*`) on top for an app subject.
   */
  private grantCovers(ref: SubjectRef, granted: string, permission: string): boolean {
    if (permissionSatisfied([granted], permission)) return true;
    return ref.type === APP_SUBJECT_TYPE && granted.includes(':')
      ? capabilityAllows(granted, permission)
      : false;
  }

  /**
   * The extra grants of an app subject: its token's capabilities, and the Agora capability rule
   * (`:` segments, `media:*`) on every grant it holds, so the store and `roleGrants` can grant an
   * app the same `media:objects:read` names its token carries.
   */
  private appAllows(
    ref: SubjectRef,
    user: unknown,
    grants: Iterable<string>,
    permission: string,
  ): boolean {
    for (const granted of grants) {
      if (granted.includes(':') && capabilityAllows(granted, permission)) return true;
    }
    return appCapabilitiesFor(ref, user).some((granted) => capabilityAllows(granted, permission));
  }

  /**
   * Resolve the QUERY-SCOPE constraint for `user` against `resource` — the
   * `accessibleBy` / Pundit `policy_scope` concept. Returns an ORM-neutral
   * {@link ScopeConstraint} the Lucid `accessibleBy` helper turns into a
   * parameterized `WHERE`.
   *
   * Mirrors {@link can}'s resolution order so scoping stays consistent with
   * single-resource decisions:
   *   1. super-admin (hook or global role) grants → `allow-all` (no filter); the hook
   *      receives the `resource` key as its 3rd argument;
   *   1b. the {@link DecisionProvider}'s `planScope` → its constraint as-is (e.g. a
   *      Cerbos query plan); `undefined` abstains. Consulted for anonymous users too;
   *   2. a wildcard permission grant for `action` → `allow-all`;
   *   3. the resource's registered scope filter → its constraint (fed the user's
   *      effective roles/permissions/tenant so it derives from the SAME authz data);
   *   4. otherwise (anonymous, or no scope registered) → `deny-all` (fail-closed).
   *
   * `action` (default `'viewAny'`) names the permission-grant check and is passed to
   * the scope filter as the ability being scoped.
   */
  async scope(
    user: unknown,
    resource: ResourceKey,
    options: { action?: string; scope?: TenantScope; cache?: PermissionCache } = {},
  ): Promise<ScopeConstraint> {
    const action = options.action ?? 'viewAny';
    const ref = this.refOf(user);

    // 1. Super-admin (hook or global role) → allow-all. A `false` here actively
    //    denies, mirroring `can`.
    if (ref) {
      const superAdmin = await this.superAdminVerdict(ref, action, resource);
      if (superAdmin === true) return scopeAll;
      if (superAdmin === false) return scopeNone;
    }

    const tenant = this.currentScope(options.scope);

    // 1b. External decision point's query plan (e.g. Cerbos PlanResources) → used as-is;
    //     `undefined` abstains.
    const planner = this.decisionProvider;
    if (planner && typeof planner.planScope === 'function') {
      const planned = await planner.planScope(user, resource, action, { ref, tenant });
      if (planned !== undefined) return planned;
    }

    // 4 (anonymous): no user → deny-all.
    if (!ref) return scopeNone;

    const cache = options.cache ?? this.requestCache();
    const granted = cache
      ? await cache.getPermissions(ref, tenant)
      : await this.storePermissions(ref, tenant);
    const effective = cache
      ? await cache.getRoles(ref, tenant)
      : await this.effectiveRolesForRef(ref, tenant);
    // An app subject also holds its service token's capabilities.
    const permissions = [
      ...granted,
      ...this.rolePermissionGrants(effective),
      ...appCapabilitiesFor(ref, user),
    ];

    // 2. A wildcard permission grant for the scope action → allow-all.
    if (permissions.some((p) => this.grantCovers(ref, p, action))) return scopeAll;

    // 3. The resource's registered scope filter, fed the user's effective roles
    // (context ∪ resolveRoles ∪ store — #effectiveRolesFor already includes store roles).
    const filter = this.scopes.resolve(resource);
    if (!filter) return scopeNone; // fail-closed: unknown resource sees no rows.

    return normalizeScope(
      await filter({ user: ref, action, permissions, roles: effective, tenant }),
    );
  }

  /**
   * Does the user have the named role (exact match, tenant-aware)? Checks the
   * EFFECTIVE roles — context (token) ∪ app (`resolveRoles`) ∪ store — so a role
   * asserted by the token or the app's resolver is recognized exactly like a
   * store-assigned one. Pass `cache` to share the request's single role read.
   */
  async hasRole(
    user: unknown,
    role: string,
    options: { scope?: TenantScope; cache?: PermissionCache } = {},
  ): Promise<boolean> {
    const ref = this.refOf(user);
    if (!ref) return false;

    const superAdmin = await this.superAdminVerdict(ref, `role:${role}`);
    if (superAdmin !== undefined) return superAdmin;

    const scope = this.currentScope(options.scope);
    const cache = options.cache ?? this.requestCache();
    const roles = cache
      ? await cache.getRoles(ref, scope)
      : await this.effectiveRolesForRef(ref, scope);
    return roles.includes(role);
  }

  /**
   * Does the user have ANY of the named roles? Checks the same EFFECTIVE roles
   * as {@link hasRole} — context (token) ∪ app (`resolveRoles`) ∪ store — so
   * `hasAnyRole` never disagrees with `hasRole` for the same input. Honors
   * `cache` like {@link hasRole}.
   */
  async hasAnyRole(
    user: unknown,
    roles: string[],
    options: { scope?: TenantScope; cache?: PermissionCache } = {},
  ): Promise<boolean> {
    const ref = this.refOf(user);
    if (!ref) return false;

    const superAdmin = await this.superAdminVerdict(ref, `role:${roles.join(',')}`);
    if (superAdmin !== undefined) return superAdmin;

    const scope = this.currentScope(options.scope);
    const cache = options.cache ?? this.requestCache();
    const owned = new Set(
      cache ? await cache.getRoles(ref, scope) : await this.effectiveRolesForRef(ref, scope),
    );
    return roles.some((r) => owned.has(r));
  }

  /**
   * {@link check} for an already-known {@link SubjectRef}, with no model to map. Pass `user` (the
   * loaded model) when you have it, so the `superAdmin` hook and the {@link DecisionProvider} see
   * it; without it they receive the ref.
   */
  async checkForRef(
    ref: SubjectRef,
    permission: string,
    options: AuthzCheckOptions & { user?: unknown } = {},
  ): Promise<AuthzDecision> {
    const { user, ...rest } = options;
    return this.resolveCheck(user === undefined ? ref : user, ref, permission, rest, undefined);
  }

  /**
   * The effective roles of `ref` in `tenant`, split by where each came from: the context's global
   * roles (only for the request's own user), the role inside the active tenant (`tenancy.roles`),
   * the app's `resolveRoles` and the store. The union is what {@link effectiveRolesForRef} returns.
   */
  async effectiveRoleSources(
    ref: SubjectRef,
    tenant?: TenantScope,
  ): Promise<{ context: string[]; tenant: string[]; app: string[]; store: string[] }> {
    const [app, store] = await Promise.all([
      this.resolveRolesFn ? this.resolveRolesFn(ref, tenant) : [],
      this.storeRoles(ref, tenant),
    ]);
    return {
      context: globalRolesForSubject(ref),
      tenant: this.tenantRolesForRef(ref, tenant),
      app: [...app],
      store: [...store],
    };
  }

  /**
   * Why `ref` can or cannot `permission`: the same decision as {@link checkForRef}, plus each step
   * the resolution took (super-admin, the decision provider, the RBAC grant) and which of the
   * subject's effective roles grant it. Read-only.
   */
  async explainCheck(
    ref: SubjectRef,
    permission: string,
    options: { scope?: TenantScope; resource?: unknown; user?: unknown } = {},
  ): Promise<AuthzExplanation> {
    const user = options.user === undefined ? ref : options.user;
    const tenant = this.currentScope(options.scope);
    const cache = this.createCache();
    const decision = await this.resolveCheck(
      user,
      ref,
      permission,
      {
        cache,
        ...(options.scope ? { scope: options.scope } : {}),
        ...(options.resource !== undefined ? { resource: options.resource } : {}),
      },
      undefined,
    );

    // Read off the decision itself: re-running the super-admin hook could disagree with it.
    const bySuperAdmin = decision.reason === 'super-admin';
    let decisionProvider: AuthzExplanation['decisionProvider'] = 'none';
    if (this.decisionProvider) {
      if (bySuperAdmin) decisionProvider = 'not-consulted';
      else if (decision.reason === 'decision-provider')
        decisionProvider = decision.allowed ? 'allowed' : 'denied';
      else decisionProvider = 'abstained';
    }

    const sources = await this.effectiveRoleSources(ref, tenant);
    const roles = [
      ...new Set([...sources.context, ...sources.tenant, ...sources.app, ...sources.store]),
    ];
    const assigned = new Set(sources.store);
    const grantingRoles: AuthzExplanation['grantingRoles'] = [];
    for (const role of roles) {
      const fromStore = assigned.has(role)
        ? await this.store.getRolePermissions(role).catch(() => [] as string[])
        : [];
      const fromGrants = this.roleGrants?.[role] ?? [];
      const matched = [...fromStore, ...fromGrants].filter((p) =>
        this.grantCovers(ref, p, permission),
      );
      if (matched.length > 0) grantingRoles.push({ role, matched: [...new Set(matched)] });
    }
    const granted = await this.storePermissions(ref, tenant);
    const viaRoles = new Set(grantingRoles.flatMap((g) => g.matched));
    const directGrants = granted.filter(
      (p) => this.grantCovers(ref, p, permission) && !viaRoles.has(p),
    );
    const tokenCapabilities = appCapabilitiesFor(ref, user).filter((c) =>
      capabilityAllows(c, permission),
    );

    return {
      ...decision,
      subject: ref,
      permission,
      tenant: tenant?.tenantId ? tenant.tenantId : null,
      superAdmin: bySuperAdmin && decision.allowed,
      decisionProvider,
      effectiveRoles: roles,
      roleSources: sources,
      grantingRoles,
      directGrants,
      tokenCapabilities,
    };
  }

  /**
   * The reverse of {@link effectiveRoles}: every user with `role` as an EFFECTIVE role — the union of
   * the authz store (`getSubjectsForRole`) ∪ the domain reverse seam (`resolveRoleMembers`) ∪ the
   * global/IdP reverse seam (`resolveGlobalRoleMembers`). The three sources run in parallel; an
   * absent seam contributes nothing. Bare `string` ids are normalized to the default user type (the
   * same normalization used everywhere refs are keyed), `SubjectRefInput` objects via the existing
   * normalizer; results are deduped by `(type, id)`. The tenant scope defaults consistently with
   * {@link hasRole}/{@link effectiveRoles} via {@link currentScope}.
   */
  async subjectsWithRole(role: string, scope?: TenantScope): Promise<SubjectRef[]> {
    const tenant = this.currentScope(scope);
    const [storeUsers, roleMembers, globalRoleMembers] = await Promise.all([
      this.store.getSubjectsForRole(role, tenant),
      this.resolveRoleMembersFn ? this.resolveRoleMembersFn(role, tenant) : [],
      this.resolveGlobalRoleMembersFn ? this.resolveGlobalRoleMembersFn(role, tenant) : [],
    ]);

    const seen = new Set<string>();
    const out: SubjectRef[] = [];
    const add = (input: string | SubjectRefInput): void => {
      const ref = normalizeSubjectRef(input);
      const key = `${ref.type} ${ref.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(ref);
    };
    for (const ref of storeUsers) add(ref);
    for (const member of roleMembers) add(member);
    for (const member of globalRoleMembers) add(member);
    return out;
  }
}
