export const VERSION = '1.1.0';

// Re-export the configure hook from the package root so `node ace configure` finds it.
// AdonisJS imports the package MAIN and reads `configure` off the module namespace —
// the `./configure` subpath alone is never consulted.
export { configure } from '../configure.js';
export type { AppCallerLike } from './agora/app_caller.js';
// Apps calling this one as subjects (`{ type: 'app', id }`).
export {
  APP_SUBJECT_TYPE,
  appCallerOf,
  appSubjectRef,
  capabilityAllows,
  isAppCaller,
} from './agora/app_caller.js';
export type { AuthzCatalogReader } from './agora/catalog_slot.js';
export { AUTHZ_CATALOG_SLOT, readAuthzCatalog } from './agora/catalog_slot.js';
export type { AgoraContextAccessor } from './agora/context.js';
// Structural Agora context bridge (features B & C).
export {
  AGORA_CONTEXT_ACCESSOR,
  globalRolesFromContext,
  readContextAccessor,
  readContextValue,
  subjectRefFromContext,
  tenantFromContext,
} from './agora/context.js';
export type { AuthzTenancyOption } from './agora/tenancy.js';
export type { PermitAuthzOptions, PermitCallerInput } from './app_callers.js';
export { permitAuthz } from './app_callers.js';
export { type AuthLike, resolveAuthUser } from './auth_user.js';
export type {
  AuthorizeByRolesOptions,
  AuthorizeDecision,
  AuthorizeResult,
} from './authorize.js';
// Dashboard authorization hook factory (shared by telescope/durable/media/agent dashboards).
export { authorizeByRoles } from './authorize.js';
export type {
  AuthzCheckOptions,
  AuthzCheckRequest,
  AuthzDecision,
  AuthzDecisionReason,
  AuthzExplanation,
  AuthzServiceOptions,
  SuperAdminHook,
  TenantResolver,
} from './authz_service.js';
// The engine Bouncer abilities consult.
export { AuthzService } from './authz_service.js';
export type { AuthzAbilities } from './bouncer/abilities.js';
// Bouncer integration helpers.
export { defineAuthzAbilities } from './bouncer/abilities.js';
export type {
  DecisionContext,
  DecisionProvider,
  DecisionRequest,
  DecisionVerdict,
} from './decision_provider.js';
// External policy decision point seam (Cerbos adapter at `@adonis-agora/authz/cerbos`).
export { normalizeVerdict } from './decision_provider.js';
export type { AuthzCatalog, AuthzConfig } from './define_config.js';
// Drivers-in-core config idiom.
export { defineConfig, stores } from './define_config.js';
export type { AuthzDevToolsOptions } from './dev_tools/tools.js';
export type { AuthzRolesRelationOptions } from './lucid_relation.js';
export { authzRolesRelation } from './lucid_relation.js';
export type { RequireRoleOptions } from './middleware.js';
// Route middleware (default export; registrar como named middleware `@adonis-agora/authz/middleware`).
export { default as AuthzRoleMiddleware } from './middleware.js';
// Per-request cache + opt-in cross-request store cache options.
export { PermissionCache, type PermissionCacheReads } from './permission_cache.js';
// Wildcard matcher (the core of the port).
export {
  CompiledPermissions,
  permissionMatches,
  permissionSatisfied,
} from './permission_matcher.js';
export type {
  ResourceKey,
  ScopeAll,
  ScopeCondition,
  ScopeConstraint,
  ScopeFilter,
  ScopeFilterContext,
  ScopeGroup,
  ScopeNode,
  ScopeNone,
  ScopeOperator,
  ScopeResult,
} from './scope_core.js';
// Query-scope DSL (the `accessibleBy` constraint model).
export {
  and,
  assertSafeIdentifier,
  eq,
  normalizeScope,
  or,
  SAFE_IDENTIFIER,
  ScopeRegistry,
  scopeAll,
  scopeNone,
  where,
  whereIn,
} from './scope_core.js';
export type { AuthzCacheConfig, AuthzCacheOptions } from './shared_cache.js';
// Store contract & implementations.
export type {
  PermissionRecord,
  PermissionStore,
  RoleAssignment,
  RoleAssignmentFilter,
  RoleAssignmentScope,
  RoleRecord,
  SetSubjectRolesOptions,
  StoreOptions,
  StoreQueryClient,
  SubjectRoleAssignment,
} from './store.js';
export {
  compareSubjectRoleAssignments,
  DEFAULT_ROLE_SOURCE,
  MAX_ROLE_SOURCE_LENGTH,
  normalizeRoleSource,
  roleFilterNames,
  timestampJson,
  toTimestamp,
} from './store.js';
export type {
  LucidStoreConfig,
  MemoryStoreConfig,
  StoreContext,
  StoreProvider,
} from './stores/factory.js';
export type { AuthzSchemaInspection, LucidPermissionStoreOptions } from './stores/lucid.js';
export { LucidPermissionStore } from './stores/lucid.js';
export type {
  AuthzSubjectIdType,
  AuthzTableNames,
  LucidDatabase,
  LucidQueryBindings,
  LucidQueryClient,
} from './stores/lucid-schema.js';
// Standalone Lucid schema helpers — for apps that set `autoCreateSchema: false` and
// create the RBAC tables from a Lucid migration (mirrors `@adonis-agora/durable`).
export {
  AUTHZ_TABLES,
  createAuthzTables,
  dropAuthzTables,
} from './stores/lucid-schema.js';
export { MemoryPermissionStore } from './stores/memory.js';
export type {
  IdentityLike,
  ResolveSubjectRef,
  SubjectAuthz,
  SubjectRef,
  SubjectRefInput,
  TenantScope,
} from './subject_ref.js';
// User references & tenancy.
export {
  defaultResolveSubjectRef,
  GLOBAL_TENANT,
  identitySubjectRef,
  normalizeSubjectRef,
  normalizeTenant,
} from './subject_ref.js';
