import type { PermissionStore } from './store.js';
import type { SubjectRef, TenantScope } from './subject_ref.js';

/** Tunables for the cross-request store cache. */
export interface AuthzCacheOptions {
  /**
   * How long a cached store read (roles or permissions) stays fresh, in
   * milliseconds. Defaults to {@link DEFAULT_AUTHZ_CACHE_TTL_MS}.
   */
  ttl?: number;
  /**
   * Maximum number of (subject, tenant) entries kept. Least-recently-used
   * entries are evicted first. Defaults to {@link DEFAULT_AUTHZ_CACHE_MAX_ENTRIES}.
   */
  maxEntries?: number;
}

/**
 * 2.x: enabled by default (`true`/unset uses the defaults); an object tunes TTL / size;
 * `false` disables the cross-request store cache.
 */
export type AuthzCacheConfig = boolean | AuthzCacheOptions;

export const DEFAULT_AUTHZ_CACHE_TTL_MS = 30_000;
export const DEFAULT_AUTHZ_CACHE_MAX_ENTRIES = 10_000;

/**
 * Memo key for the (subject, tenant) pair — same shape as `PermissionCache`'s
 * key so both layers agree on identity.
 */
const key = (user: SubjectRef, scope?: TenantScope): string =>
  JSON.stringify([user.type, user.id, scope?.tenantId ?? '']);

/** Validate + normalize the `cache` option into concrete bounds (default: enabled). */
export function normalizeCacheConfig(
  cache: AuthzCacheConfig | undefined,
): { ttl: number; maxEntries: number } | undefined {
  if (cache === false) return undefined;
  const options = cache === undefined || cache === true ? {} : cache;
  const ttl = options.ttl ?? DEFAULT_AUTHZ_CACHE_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_AUTHZ_CACHE_MAX_ENTRIES;
  if (typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl <= 0) {
    throw new Error('@adonis-agora/authz: cache.ttl must be a positive number of milliseconds.');
  }
  if (typeof maxEntries !== 'number' || !Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error('@adonis-agora/authz: cache.maxEntries must be a positive integer.');
  }
  return { ttl, maxEntries };
}

interface CacheEntry {
  expiresAt: number;
  roles?: Promise<string[]>;
  permissions?: Promise<string[]>;
}

/** All live caches grouped by the store they read, for invalidation. */
const cachesByStore = new WeakMap<PermissionStore, Set<SharedStoreCache>>();

/**
 * Stores that share an invalidation scope (e.g. a Lucid `withClient` view and its parent)
 * resolve to the same WeakMap key, so a mutation through either clears every cache.
 */
const sharedScopes = new WeakMap<PermissionStore, PermissionStore>();

function scopeOf(store: PermissionStore): PermissionStore {
  return sharedScopes.get(store) ?? store;
}

/** 2.x: make `target` (a view/derived store) share `source`'s cache invalidation scope. */
export function linkSharedCacheScope(target: PermissionStore, source: PermissionStore): void {
  sharedScopes.set(target, scopeOf(source));
}

/** 2.x: called by built-in stores after any mutation so default-on caches never serve stale reads. */
export function notifyStoreMutation(store: PermissionStore): void {
  clearSharedStoreCaches(store);
}

/**
 * Opt-in cross-request cache for the two hot STORE reads only:
 * `getRolesForSubject` and `getPermissionsForSubject`. Request-local inputs
 * (context token roles, tenant roles, `resolveRoles`) are deliberately NOT
 * cached here — the per-request `PermissionCache` layers those per request, so
 * a token role from one request can never leak into another.
 *
 * Entries are memoized promises (concurrent reads dedupe), expire after `ttl`
 * ms, are LRU-evicted past `maxEntries`, and a rejected read is dropped so the
 * next check retries. Invalidation: {@link clear}, {@link clearSharedStoreCaches}
 * (called by `defineAuthzProvisioning` after every mapped action), or
 * `AuthzService.clearCache()`.
 */
export class SharedStoreCache {
  private entries = new Map<string, CacheEntry>();

  constructor(
    private readonly store: PermissionStore,
    private readonly ttl: number,
    private readonly maxEntries: number,
    private readonly now: () => number = Date.now,
  ) {
    const scope = scopeOf(store);
    let set = cachesByStore.get(scope);
    if (!set) {
      set = new Set();
      cachesByStore.set(scope, set);
    }
    set.add(this);
  }

  getRoles(user: SubjectRef, scope?: TenantScope): Promise<string[]> {
    return this.read('roles', user, scope, () => this.store.getRolesForSubject(user, scope));
  }

  getPermissions(user: SubjectRef, scope?: TenantScope): Promise<string[]> {
    return this.read('permissions', user, scope, () =>
      this.store.getPermissionsForSubject(user, scope),
    );
  }

  clear(): void {
    this.entries.clear();
  }

  /** Stop receiving invalidations (used when the service rebuilds/reloads its cache). */
  dispose(): void {
    this.clear();
    const scope = scopeOf(this.store);
    const set = cachesByStore.get(scope);
    if (!set) return;
    set.delete(this);
    if (set.size === 0) cachesByStore.delete(scope);
  }

  private read(
    kind: 'roles' | 'permissions',
    user: SubjectRef,
    scope: TenantScope | undefined,
    load: () => Promise<string[]>,
  ): Promise<string[]> {
    const k = key(user, scope);
    const now = this.now();
    let entry = this.entries.get(k);
    if (entry && entry.expiresAt <= now) {
      this.entries.delete(k);
      entry = undefined;
    }
    if (!entry) {
      entry = { expiresAt: now + this.ttl };
      this.entries.set(k, entry);
      while (this.entries.size > this.maxEntries) {
        const oldest = this.entries.keys().next().value;
        if (oldest === undefined) break;
        this.entries.delete(oldest);
      }
    } else {
      // Refresh recency (Map preserves insertion order).
      this.entries.delete(k);
      this.entries.set(k, entry);
    }
    let pending = entry[kind];
    if (!pending) {
      const target = entry;
      pending = load();
      target[kind] = pending;
      pending.catch(() => {
        if (target[kind] === pending) delete target[kind];
      });
    }
    return pending;
  }
}

/** Clear every live shared cache reading from `store` (all services using it). */
export function clearSharedStoreCaches(store: PermissionStore): void {
  const set = cachesByStore.get(scopeOf(store));
  if (!set) return;
  for (const cache of set) cache.clear();
}
