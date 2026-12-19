import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configProvider } from '@adonisjs/core';
import { IgnitorFactory } from '@adonisjs/core/factories';
import type { ApplicationService } from '@adonisjs/core/types';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthzService } from '../src/authz_service.js';
import { authzConfigOf } from '../src/config_access.js';
import type { DecisionProvider } from '../src/decision_provider.js';
import { type AuthzConfig, defineConfig } from '../src/define_config.js';
import { stores } from '../src/stores/factory.js';
import { MemoryPermissionStore } from '../src/stores/memory.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function bootApp(authz: unknown): Promise<ApplicationService> {
  const root = await mkdtemp(join(tmpdir(), 'authz-config-reload-'));
  const ignitor = new IgnitorFactory()
    .withCoreConfig()
    .withCoreProviders()
    .merge({
      config: { authz },
      rcFileContents: { providers: [() => import('../providers/authz_provider.js')] },
    })
    .create(pathToFileURL(`${root}/`));
  const app = ignitor.createApp('console') as ApplicationService;
  await app.init();
  await app.boot();
  cleanups.push(async () => {
    await app.terminate().catch(() => {});
    await rm(root, { recursive: true, force: true });
  });
  return app;
}

const makeService = async (app: ApplicationService) =>
  (await app.container.make(AuthzService)) as AuthzService;

describe('authz live config reload', () => {
  it('keeps plain config objects working and reload re-applies them with the same store', async () => {
    const config = defineConfig({
      default: 'mem',
      stores: { mem: stores.memory() },
      resolveRoles: () => ['editor'],
      roleGrants: { editor: ['posts.edit'] },
    });
    const app = await bootApp(config);
    const service = await makeService(app);
    const store = service.store;

    expect(await service.can({ id: 'u1' }, 'posts.edit')).toBe(true);

    const reloaded = await service.reload();
    expect(reloaded).toBe(config);
    expect(service.store).toBe(store);
    expect(await service.can({ id: 'u1' }, 'posts.edit')).toBe(true);
    expect(await makeService(app)).toBe(service);
  });

  it('boots with a configProvider and reload() re-resolves the source in place', async () => {
    let resolverCalls = 0;
    let resolvedApp: unknown;
    let roleGrants: Record<string, string[]> = { editor: ['posts.edit'] };
    let catalog: AuthzConfig['catalog'] = { permissions: ['reports.export'] };
    let decisionProvider: DecisionProvider | undefined;

    const app = await bootApp(
      configProvider.create(async (providerApp) => {
        resolverCalls += 1;
        resolvedApp = providerApp;
        return defineConfig({
          default: 'mem',
          stores: { mem: stores.memory() },
          resolveRoles: () => ['editor'],
          roleGrants,
          ...(catalog !== undefined ? { catalog } : {}),
          ...(decisionProvider !== undefined ? { decisionProvider } : {}),
        });
      }),
    );
    const service = await makeService(app);

    expect(resolverCalls).toBe(1);
    expect(resolvedApp).toBe(app);
    expect(service.config.roleGrants).toEqual({ editor: ['posts.edit'] });
    expect(await service.can({ id: 'u1' }, 'posts.edit')).toBe(true);
    expect(await service.can({ id: 'u1' }, 'posts.publish')).toBe(false);
    expect(await service.permissionCatalog()).toEqual(['posts.edit', 'reports.export']);

    // State in the store survives a reload that recreates the factory with the same options.
    await service.store.createRole('persisted');
    const storeBefore = service.store;

    roleGrants = { editor: ['posts.publish'] };
    catalog = { permissions: ['audit.read'] };
    decisionProvider = {
      decide: (_user, ability) => (ability === 'ext.read' ? true : undefined),
    };

    const reloaded = await service.reload();
    expect(resolverCalls).toBe(2);
    expect(reloaded.roleGrants).toEqual({ editor: ['posts.publish'] });
    expect(service.store).toBe(storeBefore);
    expect(await service.store.listRoles()).toContain('persisted');
    expect(await service.can({ id: 'u1' }, 'posts.edit')).toBe(false);
    expect(await service.can({ id: 'u1' }, 'posts.publish')).toBe(true);
    expect(await service.can({ id: 'u1' }, 'ext.read')).toBe(true);
    expect(await service.permissionCatalog()).toEqual(['audit.read', 'posts.publish']);
    expect(await makeService(app)).toBe(service);
  });

  it('reload(config) applies a direct config; invalid configs and failing stores keep the previous one', async () => {
    let failResolver = false;
    let roleGrants: Record<string, string[]> = { editor: ['a.b'] };

    const app = await bootApp(
      configProvider.create(async () => {
        if (failResolver) throw new Error('config server down');
        return defineConfig({
          default: 'mem',
          stores: { mem: stores.memory() },
          resolveRoles: () => ['editor'],
          roleGrants,
        });
      }),
    );
    const service = await makeService(app);
    const storeBefore = service.store;
    expect(await service.can({ id: 'u1' }, 'a.b')).toBe(true);

    const direct = await service.reload(
      defineConfig({
        default: 'mem',
        stores: { mem: stores.memory() },
        resolveRoles: () => ['editor'],
        roleGrants: { editor: ['c.d'] },
      }),
    );
    expect(direct.roleGrants).toEqual({ editor: ['c.d'] });
    expect(service.store).toBe(storeBefore);
    expect(await service.can({ id: 'u1' }, 'a.b')).toBe(false);
    expect(await service.can({ id: 'u1' }, 'c.d')).toBe(true);

    await expect(
      service.reload(defineConfig({ default: 'missing', stores: { mem: stores.memory() } })),
    ).rejects.toThrow(/config\.default is "missing"/);
    await expect(service.reload(defineConfig({ stores: {} }))).rejects.toThrow(
      /config\.stores is empty/,
    );
    await expect(
      service.reload(
        defineConfig({
          default: 'broken',
          stores: {
            broken: async () => {
              throw new Error('store unavailable');
            },
          },
        }),
      ),
    ).rejects.toThrow(/store unavailable/);

    failResolver = true;
    await expect(service.reload()).rejects.toThrow(/config server down/);
    failResolver = false;

    // The previous config, store and live config readers all keep serving after the failures.
    expect(service.config.roleGrants).toEqual({ editor: ['c.d'] });
    expect(authzConfigOf(app).roleGrants).toEqual({ editor: ['c.d'] });
    expect(service.store).toBe(storeBefore);
    expect(await service.can({ id: 'u1' }, 'c.d')).toBe(true);
    roleGrants = { editor: ['a.b'] };
  });

  it('builds a new store when the active store changes and rejects boot-only devTools changes', async () => {
    let current: AuthzConfig = defineConfig({
      default: 'a',
      stores: { a: stores.memory(), b: stores.memory() },
      devTools: false,
    });

    const app = await bootApp(configProvider.create(async () => current));
    const service = await makeService(app);
    const storeA = service.store;
    await service.store.createRole('role-a');

    current = defineConfig({
      default: 'b',
      stores: { a: stores.memory(), b: stores.memory() },
      devTools: false,
    });
    await service.reload();
    const storeB = service.store;
    expect(storeB).not.toBe(storeA);
    expect(await storeB.listRoles()).toEqual([]);

    current = defineConfig({
      default: 'b',
      stores: { a: stores.memory(), b: stores.memory() },
    });
    await expect(service.reload()).rejects.toThrow(
      /changing `devTools` on reload requires a restart/,
    );
    expect(service.store).toBe(storeB);
    expect(service.config.devTools).toBe(false);
    expect(authzConfigOf(app).devTools).toBe(false);

    // Custom factories compare by reference: a new factory builds a new store.
    const factoryA = async () => new MemoryPermissionStore();
    const factoryB = async () => new MemoryPermissionStore();
    current = defineConfig({ default: 'b', stores: { b: factoryA }, devTools: false });
    await service.reload();
    const customStore = service.store;
    expect(customStore).not.toBe(storeB);
    current = defineConfig({ default: 'b', stores: { b: factoryB }, devTools: false });
    await service.reload();
    expect(service.store).not.toBe(customStore);
  });

  it('rejects reload on a directly constructed service without provider hooks', async () => {
    const service = new AuthzService({ store: new MemoryPermissionStore() });
    await expect(service.reload()).rejects.toThrow(
      /only available on the AuthzService bound by AuthzProvider/,
    );
  });
});
