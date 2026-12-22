import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGORA_CONTEXT_ACCESSOR } from '../src/agora/context.js';
import { AuthzService } from '../src/authz_service.js';
import { linkSharedCacheScope } from '../src/shared_cache.js';
import { MemoryPermissionStore } from '../src/stores/memory.js';

type GlobalSlots = Record<symbol, unknown>;

function enterRequest(caller?: { type?: string; id: string }, globalRoles: string[] = []) {
  const store = {
    ...(caller ? { userRef: { type: 'user', ...caller } } : {}),
    globalRoles,
  };
  (globalThis as GlobalSlots)[AGORA_CONTEXT_ACCESSOR] = { get: () => store };
  return store;
}

function leaveRequest() {
  delete (globalThis as GlobalSlots)[AGORA_CONTEXT_ACCESSOR];
}

async function setup(opts: Partial<ConstructorParameters<typeof AuthzService>[0]> = {}) {
  const store = new MemoryPermissionStore();
  await store.givePermissionToRole('editor', 'posts.*');
  await store.assignRole({ type: 'user', id: '1' }, 'editor');
  const service = new AuthzService({ store, ...opts });
  const reads = {
    roles: vi.spyOn(store, 'getRolesForSubject'),
    permissions: vi.spyOn(store, 'getPermissionsForSubject'),
  };
  return { store, service, reads };
}

afterEach(() => {
  leaveRequest();
  vi.restoreAllMocks();
});

describe('opt-in cross-request store cache', () => {
  it('default (off) still reads the store per request; cache: true reads once across requests', async () => {
    const off = await setup();
    for (let r = 0; r < 5; r++) {
      enterRequest();
      expect(await off.service.can({ id: '1' }, 'posts.edit')).toBe(true);
    }
    expect(off.reads.roles).toHaveBeenCalledTimes(5);
    expect(off.reads.permissions).toHaveBeenCalledTimes(5);
    leaveRequest();

    const on = await setup({ cache: true });
    for (let r = 0; r < 50; r++) {
      enterRequest();
      expect(await on.service.can({ id: '1' }, 'posts.edit')).toBe(true);
    }
    expect(on.reads.roles).toHaveBeenCalledTimes(1);
    expect(on.reads.permissions).toHaveBeenCalledTimes(1);
  });

  it('outside a request (no request cache) still dedupes store reads when enabled', async () => {
    const { service, reads } = await setup({ cache: { ttl: 30_000, maxEntries: 100 } });
    for (let i = 0; i < 30; i++) expect(await service.can({ id: '1' }, 'posts.edit')).toBe(true);
    expect(reads.roles).toHaveBeenCalledTimes(1);
    expect(reads.permissions).toHaveBeenCalledTimes(1);
  });

  it('does not leak context token roles across requests (only store reads are shared)', async () => {
    const { service } = await setup({
      cache: true,
      superAdminRoles: ['ADMIN'],
      roleGrants: { ADMIN: ['admin.*'] },
    });

    enterRequest({ id: 'admin' }, ['ADMIN']);
    expect(await service.effectiveRoles({ id: 'admin' })).toEqual(['ADMIN']);
    expect(await service.can({ id: 'admin' }, 'admin.users.delete')).toBe(true);

    enterRequest({ id: 'researcher' }, []);
    expect(await service.effectiveRoles({ id: 'researcher' })).toEqual([]);
    expect(await service.can({ id: 'researcher' }, 'admin.users.delete')).toBe(false);

    // Same subject in a new request: token roles come from that request, store roles cached.
    enterRequest({ id: '1' }, ['ADMIN']);
    expect(await service.effectiveRoles({ id: '1' })).toEqual(['ADMIN', 'editor']);
    enterRequest({ id: '1' }, []);
    expect(await service.effectiveRoles({ id: '1' })).toEqual(['editor']);
  });

  it('resolveRoles stays per request (not cached across requests)', async () => {
    let calls = 0;
    const { service, reads } = await setup({
      cache: true,
      resolveRoles: () => {
        calls += 1;
        return ['DYNAMIC'];
      },
    });
    for (let r = 0; r < 5; r++) {
      enterRequest();
      expect(await service.hasRole({ id: '1' }, 'DYNAMIC')).toBe(true);
    }
    expect(calls).toBe(5);
    expect(reads.roles).toHaveBeenCalledTimes(1);
  });

  it('expires entries after ttl for stores that do not emit invalidation', async () => {
    const base = new MemoryPermissionStore();
    await base.givePermissionToRole('editor', 'posts.*');
    // A wrapper store (like a custom store) whose mutations are not auto-notified.
    const store = Object.create(base) as MemoryPermissionStore;
    const service = new AuthzService({ store, cache: { ttl: 10 } });
    const user = { id: '2' };
    expect(await service.can(user, 'posts.edit')).toBe(false);
    await base.assignRole({ type: 'user', id: '2' }, 'editor');
    // Still inside the TTL: stale snapshot.
    expect(await service.can(user, 'posts.edit')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(await service.can(user, 'posts.edit')).toBe(true);
  });

  it('auto-invalidates when the Memory store mutates (no clearCache call needed)', async () => {
    const { store, service, reads } = await setup({ cache: true });
    const user = { id: '2' };
    expect(await service.can(user, 'posts.edit')).toBe(false);
    await store.assignRole({ type: 'user', id: '2' }, 'editor');
    expect(await service.can(user, 'posts.edit')).toBe(true);
    await store.revokePermissionFromRole('editor', 'posts.*');
    expect(await service.can(user, 'posts.edit')).toBe(false);
    expect(reads.roles).toHaveBeenCalledTimes(3);
  });

  it('evicts least-recently-used entries past maxEntries', async () => {
    const { service, reads } = await setup({ cache: { maxEntries: 1 } });
    await service.can({ id: '1' }, 'posts.edit'); // entry for user 1
    await service.can({ id: '2' }, 'posts.edit'); // evicts user 1
    await service.can({ id: '1' }, 'posts.edit'); // re-reads user 1
    expect(reads.roles).toHaveBeenCalledTimes(3);
    expect(reads.permissions).toHaveBeenCalledTimes(3);
  });

  it('a linked view (e.g. withClient) shares the invalidation scope with its parent', async () => {
    const base = await setup({ cache: true });
    const view = Object.create(base.store) as MemoryPermissionStore;
    linkSharedCacheScope(view, base.store);
    const viewService = new AuthzService({ store: view, cache: true });
    const user = { id: '2' };
    expect(await viewService.can(user, 'posts.edit')).toBe(false);
    // Mutation through the parent clears the view service's cache.
    await base.store.assignRole({ type: 'user', id: '2' }, 'editor');
    expect(await viewService.can(user, 'posts.edit')).toBe(true);
    // Mutation through the view also clears it.
    await view.revokePermissionFromRole('editor', 'posts.*');
    expect(await viewService.can(user, 'posts.edit')).toBe(false);
  });

  it('clearCache() drops entries for the active store', async () => {
    const { store, service, reads } = await setup({ cache: true });
    const user = { id: '2' };
    expect(await service.can(user, 'posts.edit')).toBe(false);
    await store.assignRole({ type: 'user', id: '2' }, 'editor');
    service.clearCache();
    expect(await service.can(user, 'posts.edit')).toBe(true);
    expect(reads.roles).toHaveBeenCalledTimes(2);
    expect(reads.permissions).toHaveBeenCalledTimes(2);
  });

  it('drops a rejected read so the next check retries', async () => {
    const { service, reads } = await setup({ cache: true });
    reads.permissions.mockRejectedValueOnce(new Error('connection reset'));
    const user = { id: '1' };
    await expect(service.can(user, 'posts.edit')).rejects.toThrow('connection reset');
    expect(await service.can(user, 'posts.edit')).toBe(true);
  });

  it('validates ttl and maxEntries', async () => {
    const store = new MemoryPermissionStore();
    expect(() => new AuthzService({ store, cache: { ttl: 0 } })).toThrow(/cache\.ttl/);
    expect(() => new AuthzService({ store, cache: { ttl: -1 } })).toThrow(/cache\.ttl/);
    expect(() => new AuthzService({ store, cache: { maxEntries: 1.5 } })).toThrow(
      /cache\.maxEntries/,
    );
    expect(() => new AuthzService({ store, cache: { maxEntries: 0 } })).toThrow(
      /cache\.maxEntries/,
    );
  });
});
