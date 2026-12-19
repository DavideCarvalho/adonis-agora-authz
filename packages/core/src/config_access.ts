import type { AuthzConfig } from './define_config.js';

/** The slice of an app the accessor needs (real `ApplicationService` or a test double). */
export interface ConfigAccessApp {
  config: { get<T>(key: string, defaultValue?: unknown): T };
}

const resolvedByApp = new WeakMap<object, AuthzConfig>();

/** Record the resolved config currently applied for `app` (called by the authz provider). */
export function setResolvedAuthzConfig(app: object, config: AuthzConfig): void {
  resolvedByApp.set(app, config);
}

/**
 * The config/authz.ts currently applied in this process: the resolved config when the provider
 * booted with a `configProvider` (or a plain config), else the raw app config (e.g. tests binding
 * the service directly). Reads after a successful `authz.reload()` see the new config.
 */
export function authzConfigOf(app: ConfigAccessApp): AuthzConfig {
  return resolvedByApp.get(app) ?? app.config.get<AuthzConfig>('authz', {}) ?? {};
}
