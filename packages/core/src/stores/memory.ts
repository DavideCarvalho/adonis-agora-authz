import { randomUUID } from 'node:crypto';
import { notifyStoreMutation } from '../shared_cache.js';
import {
  compareSubjectRoleAssignments,
  normalizeRoleSource,
  type PermissionRecord,
  type PermissionStore,
  type RoleAssignment,
  type RoleAssignmentFilter,
  type RoleAssignmentScope,
  type RoleRecord,
  roleFilterNames,
  type SetSubjectRolesOptions,
  type SubjectRoleAssignment,
} from '../store.js';
import {
  GLOBAL_TENANT,
  normalizeTenant,
  type SubjectRef,
  type TenantScope,
} from '../subject_ref.js';

interface SubjectRoleRow {
  subjectType: string;
  subjectId: string;
  roleId: string;
  tenantId: string;
  source: string;
  createdAt: Date;
}

interface SubjectPermissionRow {
  subjectType: string;
  subjectId: string;
  permissionId: string;
  createdAt: Date;
}

interface Timestamps {
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Collision-free composite key over host-controlled strings. The separator may
 * not be a visible character (types and ids can contain spaces, colons, ...)
 * and may not be a raw NUL (embedded NULs make this file unreadable to git
 * diff). JSON.stringify the tuple: distinct tuples always yield distinct keys.
 */
const compositeKey = (...parts: string[]): string => JSON.stringify(parts);

const subjectKey = (u: SubjectRef): string => compositeKey(u.type, u.id);

/**
 * Zero-peer, in-process {@link PermissionStore}. Faithful to the Lucid store's
 * semantics (idempotency, tenant visibility, direct-grant rules) so the same
 * contract suite passes against both. Intended for tests and tiny apps.
 */
export class MemoryPermissionStore implements PermissionStore {
  private roles = new Map<string, string>(); // name -> id
  private permissions = new Map<string, string>(); // name -> id
  private timestamps = new Map<string, Timestamps>(); // role or permission id -> timestamps
  private rolePermissions = new Set<string>(); // compositeKey(roleId, permissionId)
  private subjectRoles: SubjectRoleRow[] = [];
  private subjectPermissions: SubjectPermissionRow[] = [];
  private readonly now: () => Date;

  /** @param options.now the clock behind `createdAt` / `updatedAt` (tests pin it). */
  constructor(options: { now?: () => Date } = {}) {
    this.now = options.now ?? (() => new Date());
  }

  private stamp(id: string): void {
    const now = this.now();
    this.timestamps.set(id, { createdAt: now, updatedAt: now });
  }

  /** The role's permission set changed: move its `updatedAt`. */
  private touch(id: string): void {
    const current = this.timestamps.get(id);
    if (current) current.updatedAt = this.now();
  }

  private record(name: string, id: string): RoleRecord {
    const ts = this.timestamps.get(id);
    return {
      name,
      ...(ts ? { createdAt: new Date(ts.createdAt), updatedAt: new Date(ts.updatedAt) } : {}),
    };
  }

  async ensureSchema(): Promise<void> {
    // Nothing to do — purely in-memory.
  }

  async createRole(name: string): Promise<string> {
    const existing = this.roles.get(name);
    if (existing) return existing;
    const id = randomUUID();
    this.roles.set(name, id);
    this.stamp(id);
    notifyStoreMutation(this);
    return id;
  }

  async createPermission(name: string): Promise<string> {
    const existing = this.permissions.get(name);
    if (existing) return existing;
    const id = randomUUID();
    this.permissions.set(name, id);
    this.stamp(id);
    notifyStoreMutation(this);
    return id;
  }

  async givePermissionToRole(roleName: string, permissionName: string): Promise<void> {
    const roleId = await this.createRole(roleName);
    const permissionId = await this.createPermission(permissionName);
    const key = compositeKey(roleId, permissionId);
    if (this.rolePermissions.has(key)) return;
    this.rolePermissions.add(key);
    this.touch(roleId);
    notifyStoreMutation(this);
  }

  async revokePermissionFromRole(roleName: string, permissionName: string): Promise<void> {
    const roleId = this.roles.get(roleName);
    const permissionId = this.permissions.get(permissionName);
    if (!roleId || !permissionId) return;
    if (this.rolePermissions.delete(compositeKey(roleId, permissionId))) {
      this.touch(roleId);
      notifyStoreMutation(this);
    }
  }

  async assignRole(user: SubjectRef, roleName: string, scope?: RoleAssignmentScope): Promise<void> {
    const source = normalizeRoleSource(scope?.source);
    const roleId = await this.createRole(roleName);
    this.addAssignment(user, roleId, normalizeTenant(scope), source);
    notifyStoreMutation(this);
  }

  private addAssignment(user: SubjectRef, roleId: string, tenantId: string, source: string): void {
    const exists = this.subjectRoles.some(
      (r) =>
        r.subjectType === user.type &&
        r.subjectId === user.id &&
        r.roleId === roleId &&
        r.tenantId === tenantId &&
        r.source === source,
    );
    if (!exists) {
      this.subjectRoles.push({
        subjectType: user.type,
        subjectId: user.id,
        roleId,
        tenantId,
        source,
        createdAt: this.now(),
      });
    }
  }

  async removeRole(user: SubjectRef, roleName: string, scope?: RoleAssignmentScope): Promise<void> {
    // Omitted source → every source (the pre-sources meaning of removeRole).
    const source = scope?.source === undefined ? undefined : normalizeRoleSource(scope.source);
    const roleId = this.roles.get(roleName);
    if (!roleId) return;
    const tenantId = normalizeTenant(scope);
    this.subjectRoles = this.subjectRoles.filter(
      (r) =>
        !(
          r.subjectType === user.type &&
          r.subjectId === user.id &&
          r.roleId === roleId &&
          r.tenantId === tenantId &&
          (source === undefined || r.source === source)
        ),
    );
    notifyStoreMutation(this);
  }

  async setSubjectRoles(
    user: SubjectRef,
    roleNames: readonly string[],
    options: SetSubjectRolesOptions = {},
  ): Promise<void> {
    const source = normalizeRoleSource(options.source);
    const tenantId = normalizeTenant(
      options.tenantId === undefined ? undefined : { tenantId: options.tenantId },
    );
    const wanted = new Set<string>();
    for (const name of roleNames) wanted.add(await this.createRole(name));
    // Single synchronous swap below: no await between filter and push, so it is atomic here.
    this.subjectRoles = this.subjectRoles.filter(
      (r) =>
        !(
          r.subjectType === user.type &&
          r.subjectId === user.id &&
          r.tenantId === tenantId &&
          r.source === source &&
          !wanted.has(r.roleId)
        ),
    );
    for (const roleId of wanted) this.addAssignment(user, roleId, tenantId, source);
    notifyStoreMutation(this);
  }

  async getRoleAssignments(user: SubjectRef, scope?: TenantScope): Promise<RoleAssignment[]> {
    const requested = normalizeTenant(scope);
    const out: RoleAssignment[] = [];
    for (const r of this.subjectRoles) {
      if (r.subjectType !== user.type || r.subjectId !== user.id) continue;
      if (!this.tenantVisible(r.tenantId, requested)) continue;
      const role = this.roleIdToName(r.roleId);
      if (!role) continue;
      out.push({
        role,
        source: r.source,
        tenantId: r.tenantId === GLOBAL_TENANT ? null : r.tenantId,
        createdAt: new Date(r.createdAt),
      });
    }
    return out;
  }

  /** Idempotent like the Lucid store: unknown name is a no-op; members' rows and the role go together. */
  async deleteRole(name: string): Promise<boolean> {
    const roleId = this.roles.get(name);
    if (!roleId) return false;
    this.roles.delete(name);
    this.timestamps.delete(roleId);
    this.subjectRoles = this.subjectRoles.filter((r) => r.roleId !== roleId);
    this.dropRolePermissions(roleId);
    notifyStoreMutation(this);
    return true;
  }

  private dropRolePermissions(roleId: string): void {
    for (const rp of [...this.rolePermissions]) {
      if ((JSON.parse(rp) as string[])[0] === roleId) this.rolePermissions.delete(rp);
    }
  }

  async syncRolePermissions(roleName: string, permissionNames: readonly string[]): Promise<void> {
    const roleId = await this.createRole(roleName);
    const permissionIds: string[] = [];
    for (const name of new Set(permissionNames)) {
      permissionIds.push(await this.createPermission(name));
    }
    // Synchronous swap: no await between the drop and the re-adds, so it is atomic here.
    const before = new Set(
      [...this.rolePermissions].filter((rp) => (JSON.parse(rp) as string[])[0] === roleId),
    );
    const after = new Set(permissionIds.map((permissionId) => compositeKey(roleId, permissionId)));
    this.dropRolePermissions(roleId);
    for (const key of after) this.rolePermissions.add(key);
    const changed = before.size !== after.size || [...after].some((key) => !before.has(key));
    if (changed) this.touch(roleId);
    notifyStoreMutation(this);
  }

  async listRoleAssignments(filter: RoleAssignmentFilter = {}): Promise<SubjectRoleAssignment[]> {
    const roleNames = roleFilterNames(filter.role);
    const wanted = roleNames === undefined ? undefined : new Set(roleNames);
    const tenant = filter.tenantId === undefined ? undefined : (filter.tenantId ?? GLOBAL_TENANT);
    const out: SubjectRoleAssignment[] = [];
    for (const r of this.subjectRoles) {
      if (tenant !== undefined && r.tenantId !== tenant) continue;
      if (
        filter.subject &&
        (r.subjectType !== filter.subject.type || r.subjectId !== filter.subject.id)
      ) {
        continue;
      }
      if (filter.source !== undefined && r.source !== filter.source) continue;
      const role = this.roleIdToName(r.roleId);
      if (!role || (wanted && !wanted.has(role))) continue;
      out.push({
        subjectType: r.subjectType,
        subjectId: r.subjectId,
        role,
        source: r.source,
        tenantId: r.tenantId === GLOBAL_TENANT ? null : r.tenantId,
        createdAt: new Date(r.createdAt),
      });
    }
    return out.sort(compareSubjectRoleAssignments);
  }

  async removeSubject(user: SubjectRef): Promise<void> {
    const other = (r: { subjectType: string; subjectId: string }) =>
      r.subjectType !== user.type || r.subjectId !== user.id;
    this.subjectRoles = this.subjectRoles.filter(other);
    this.subjectPermissions = this.subjectPermissions.filter(other);
    notifyStoreMutation(this);
  }

  async giveSubjectPermission(user: SubjectRef, permissionName: string): Promise<void> {
    const permissionId = await this.createPermission(permissionName);
    const exists = this.subjectPermissions.some(
      (r) =>
        r.subjectType === user.type && r.subjectId === user.id && r.permissionId === permissionId,
    );
    if (!exists) {
      this.subjectPermissions.push({
        subjectType: user.type,
        subjectId: user.id,
        permissionId,
        createdAt: this.now(),
      });
    }
    notifyStoreMutation(this);
  }

  async revokeSubjectPermission(user: SubjectRef, permissionName: string): Promise<void> {
    const permissionId = this.permissions.get(permissionName);
    if (!permissionId) return;
    this.subjectPermissions = this.subjectPermissions.filter(
      (r) =>
        !(
          r.subjectType === user.type &&
          r.subjectId === user.id &&
          r.permissionId === permissionId
        ),
    );
    notifyStoreMutation(this);
  }

  /** Tenant rows visible for a request: global always, plus the tenant's own. */
  private tenantVisible(rowTenant: string, requested: string): boolean {
    if (requested === GLOBAL_TENANT) return rowTenant === GLOBAL_TENANT;
    return rowTenant === GLOBAL_TENANT || rowTenant === requested;
  }

  private roleIdToName(id: string): string | undefined {
    for (const [name, roleId] of this.roles) if (roleId === id) return name;
    return undefined;
  }

  private permissionIdToName(id: string): string | undefined {
    for (const [name, permId] of this.permissions) if (permId === id) return name;
    return undefined;
  }

  async getRolesForSubject(user: SubjectRef, scope?: TenantScope): Promise<string[]> {
    const requested = normalizeTenant(scope);
    const out = new Set<string>();
    for (const r of this.subjectRoles) {
      if (r.subjectType !== user.type || r.subjectId !== user.id) continue;
      if (!this.tenantVisible(r.tenantId, requested)) continue;
      const name = this.roleIdToName(r.roleId);
      if (name) out.add(name);
    }
    return [...out];
  }

  async getSubjectsForRole(role: string, scope?: TenantScope): Promise<SubjectRef[]> {
    const roleId = this.roles.get(role);
    if (!roleId) return [];
    const requested = normalizeTenant(scope);
    const seen = new Set<string>();
    const out: SubjectRef[] = [];
    for (const r of this.subjectRoles) {
      if (r.roleId !== roleId) continue;
      if (!this.tenantVisible(r.tenantId, requested)) continue;
      const key = subjectKey({ type: r.subjectType, id: r.subjectId });
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ type: r.subjectType, id: r.subjectId });
    }
    return out;
  }

  async countSubjectsForRole(role: string, scope?: TenantScope): Promise<number> {
    return (await this.getSubjectsForRole(role, scope)).length;
  }

  async countSubjectsByRole(scope?: TenantScope): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const name of this.roles.keys()) {
      counts[name] = (await this.getSubjectsForRole(name, scope)).length;
    }
    return counts;
  }

  async getPermissionsForSubject(user: SubjectRef, scope?: TenantScope): Promise<string[]> {
    const out = new Set<string>();

    // Role-derived (tenant-aware).
    const roleIds = new Set<string>();
    const requested = normalizeTenant(scope);
    for (const r of this.subjectRoles) {
      if (r.subjectType !== user.type || r.subjectId !== user.id) continue;
      if (!this.tenantVisible(r.tenantId, requested)) continue;
      roleIds.add(r.roleId);
    }
    for (const rp of this.rolePermissions) {
      const [roleId, permissionId] = JSON.parse(rp) as string[];
      if (roleId && permissionId && roleIds.has(roleId)) {
        const name = this.permissionIdToName(permissionId);
        if (name) out.add(name);
      }
    }

    // Direct grants (tenant-independent).
    for (const up of this.subjectPermissions) {
      if (up.subjectType !== user.type || up.subjectId !== user.id) continue;
      const name = this.permissionIdToName(up.permissionId);
      if (name) out.add(name);
    }

    return [...out];
  }

  async subjectHasPermission(
    user: SubjectRef,
    permission: string,
    scope?: TenantScope,
  ): Promise<boolean> {
    const all = await this.getPermissionsForSubject(user, scope);
    return all.includes(permission);
  }

  async listRoles(): Promise<string[]> {
    return [...this.roles.keys()];
  }

  async listPermissions(): Promise<string[]> {
    return [...this.permissions.keys()];
  }

  async listRoleRecords(): Promise<RoleRecord[]> {
    return [...this.roles]
      .map(([name, id]) => this.record(name, id))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async listPermissionRecords(): Promise<PermissionRecord[]> {
    return [...this.permissions]
      .map(([name, id]) => this.record(name, id))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async getRolePermissions(roleName: string): Promise<string[]> {
    const roleId = this.roles.get(roleName);
    if (!roleId) return [];
    const out: string[] = [];
    for (const rp of this.rolePermissions) {
      const [rId, permissionId] = JSON.parse(rp) as string[];
      if (rId === roleId && permissionId) {
        const name = this.permissionIdToName(permissionId);
        if (name) out.push(name);
      }
    }
    return out;
  }

  async getPermissionsForRoles(roleNames: readonly string[]): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {};
    for (const name of new Set(roleNames)) {
      if (!this.roles.has(name)) continue;
      out[name] = (await this.getRolePermissions(name)).sort();
    }
    return out;
  }

  /** No client to join: the in-memory store has no connection to scope to. */
  withClient(): MemoryPermissionStore {
    return this;
  }
}
