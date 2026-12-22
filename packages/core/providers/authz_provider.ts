import { configProvider } from '@adonisjs/core';
import type { ApplicationService } from '@adonisjs/core/types';
import { setBootedApp } from '../services/booted_app.js';
import { publishAuthzCatalog } from '../src/agora/catalog_slot.js';
import {
  type AuthzConfigHooks,
  AuthzService,
  type AuthzServiceOptions,
  type AuthzServiceState,
} from '../src/authz_service.js';
import { setResolvedAuthzConfig } from '../src/config_access.js';
import { type AuthzConfig, activeStoreEntry, defineConfig } from '../src/define_config.js';
import { authzDevToolsDepsOf } from '../src/dev_tools/deps.js';
import { registerAuthzDevTools } from '../src/dev_tools/tools.js';
import { registerDoctorChecks } from '../src/doctor/agora_doctor.js';
import { authzDoctorChecks } from '../src/doctor/checks.js';
import { ScopeRegistry } from '../src/scope_core.js';
import { normalizeCacheConfig } from '../src/shared_cache.js';
import type { PermissionStore } from '../src/store.js';
import { assertStoreSchema, sameStoreProvider, storeSchemaOf } from '../src/stores/factory.js';

/**
 * Registers the {@link AuthzService} as a container singleton built from the
 * active store driver in `config/authz.ts`. The Bouncer abilities published into
 * `app/abilities/authz.ts` resolve this service to answer DB-backed checks.
 *
 * Resolve it anywhere via the service singleton:
 *
 * ```ts
 * import authz from '@adonis-agora/authz/services/main'
 * ```
 *
 * or directly from the container: `await app.container.make(AuthzService)`.
 *
 * `config/authz.ts` may export a plain config object or a `configProvider` from `@adonisjs/core`
 * (`configProvider.create(async (app) => ...)`) for values that come from a config server /
 * `@adonis-agora/config`. `authz.reload()` (`services/main`) re-resolves that source and swaps
 * the config-dependent pieces in place; an invalid next config throws and keeps the previous one
 * serving.
 */
export default class AuthzProvider {
  #initialConfigPromise: Promise<AuthzConfig> | undefined;
  #configHooks: AuthzConfigHooks = {
    resolve: (nextConfig) => this.#loadConfig(nextConfig),
    build: (config, previous) => this.#buildService(config, previous),
    applied: (config) => setResolvedAuthzConfig(this.app, config),
  };

  constructor(protected app: ApplicationService) {}

  /**
   * Resolve + validate `config/authz.ts`: a plain config object or a `configProvider` resolved
   * with `configProvider.resolve`. Without an input the raw app config is read again, so a
   * `reload()` re-runs a provider (e.g. `@adonis-agora/config`). Throws before anything is built.
   */
  async #loadConfig(nextConfig?: AuthzConfig): Promise<AuthzConfig> {
    const raw = nextConfig !== undefined ? nextConfig : this.app.config.get<unknown>('authz', {});
    const resolved = await configProvider.resolve<AuthzConfig>(this.app, raw);
    const config = defineConfig((resolved ?? raw ?? {}) as AuthzConfig);
    activeStoreEntry(config);
    normalizeCacheConfig(config.cache);
    return config;
  }

  #initialConfig(): Promise<AuthzConfig> {
    this.#initialConfigPromise ??= this.#loadConfig().then((config) => {
      setResolvedAuthzConfig(this.app, config);
      return config;
    });
    return this.#initialConfigPromise;
  }

  #buildOptions(config: AuthzConfig, store: PermissionStore): AuthzServiceOptions {
    const {
      cache,
      superAdmin,
      resolveSubjectRef,
      tenant,
      resolveTenant,
      superAdminRoles,
      resolveRoles,
      resolveRoleMembers,
      resolveGlobalRoleMembers,
      roleGrants,
      catalog,
      scopes,
      decisionProvider,
      tenancy,
    } = config;

    // A pre-built registry is used as-is; a builder callback registers onto a fresh one.
    let registry: ScopeRegistry | undefined;
    if (scopes instanceof ScopeRegistry) {
      registry = scopes;
    } else if (typeof scopes === 'function') {
      registry = new ScopeRegistry();
      scopes(registry);
    }

    return {
      store,
      ...(cache !== undefined ? { cache } : {}),
      ...(superAdmin !== undefined ? { superAdmin } : {}),
      ...(resolveSubjectRef !== undefined ? { resolveSubjectRef } : {}),
      ...(tenant !== undefined ? { tenant } : {}),
      ...(resolveTenant !== undefined ? { resolveTenant } : {}),
      ...(superAdminRoles !== undefined ? { superAdminRoles } : {}),
      ...(resolveRoles !== undefined ? { resolveRoles } : {}),
      ...(resolveRoleMembers !== undefined ? { resolveRoleMembers } : {}),
      ...(resolveGlobalRoleMembers !== undefined ? { resolveGlobalRoleMembers } : {}),
      ...(roleGrants !== undefined ? { roleGrants } : {}),
      ...(catalog !== undefined ? { catalog } : {}),
      ...(registry !== undefined ? { scopes: registry } : {}),
      ...(decisionProvider !== undefined ? { decisionProvider } : {}),
      ...(tenancy !== undefined ? { tenancy } : {}),
    };
  }

  /**
   * Validate boot-only constraints and build the next config-dependent state BEFORE the service
   * swaps it in. The active store is reused when its key and provider did not change; a changed
   * factory builds a fresh store (so a failing factory throws and keeps the previous config).
   */
  async #buildService(
    config: AuthzConfig,
    previous?: { config: AuthzConfig; store: PermissionStore },
  ): Promise<AuthzServiceState> {
    if (previous) {
      const wasEnabled = previous.config.devTools !== false;
      const isEnabled = config.devTools !== false;
      if (wasEnabled !== isEnabled) {
        throw new Error(
          '[@adonis-agora/authz] changing `devTools` on reload requires a restart (the dev tools are registered at boot)',
        );
      }
    }

    const nextStore = activeStoreEntry(config);
    const previousStore = previous ? activeStoreEntry(previous.config) : undefined;
    let store: PermissionStore;
    if (
      previous &&
      previousStore &&
      previousStore.key === nextStore.key &&
      sameStoreProvider(previousStore.provider, nextStore.provider)
    ) {
      store = previous.store;
    } else {
      await assertStoreSchema(nextStore.provider, { app: this.app });
      store = await nextStore.provider({ app: this.app });
    }

    const options = this.#buildOptions(config, store);
    return { config, options };
  }

  register() {
    // Hand the booted app to the service singleton so it never has to `import` an @adonisjs/core
    // copy that may not be the one bin/server booted (see services/booted_app.ts).
    setBootedApp(this.app);

    this.app.container.singleton(AuthzService, async () => {
      const config = await this.#initialConfig();
      const built = await this.#buildService(config);
      return new AuthzService({
        ...built.options,
        config: built.config,
        configHooks: this.#configHooks,
      });
    });
  }

  /**
   * Registers the authz `agora:doctor` checks, and the authz developer tools on the agent's dev MCP endpoint (`/mcp/agora`) when
   * `@adonis-agora/agent`'s MCP provider is installed. `devTools: false` in config/authz.ts leaves
   * them out.
   */
  async boot() {
    // A `schema` the active store's database cannot honour (SQLite) fails the boot, before any
    // request reaches the store.
    const config = await this.#initialConfig();
    const provider = activeStoreEntry(config).provider;
    await assertStoreSchema(provider, { app: this.app });
    // The permission catalog, for the libs that publish it (authkit-client → the Hub).
    publishAuthzCatalog({
      permissions: async () => (await this.app.container.make(AuthzService)).permissionCatalog(),
    });
    await registerDoctorChecks(
      this.app.container as never,
      authzDoctorChecks({ schema: storeSchemaOf(provider) !== undefined }),
    );
    const devTools = config.devTools;
    if (devTools === false) return;
    const outcome = await registerAuthzDevTools(
      this.app.container as never,
      authzDevToolsDepsOf(this.app as never),
    );
    if (outcome === 'unsupported' || outcome === 'failed') {
      const logger = (await this.app.container.make('logger').catch(() => undefined)) as
        | { debug(msg: string): void }
        | undefined;
      logger?.debug(
        outcome === 'unsupported'
          ? '[@adonis-agora/authz] dev tools not registered: the installed @adonis-agora/agent cannot gate libs without a console (needs devTools.authorize support)'
          : '[@adonis-agora/authz] dev tools could not be registered',
      );
    }
  }
}
