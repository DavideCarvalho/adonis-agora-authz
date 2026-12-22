import { randomUUID } from 'node:crypto';
import { linkSharedCacheScope, notifyStoreMutation } from '../shared_cache.js';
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
  type StoreOptions,
  type StoreQueryClient,
  type SubjectRoleAssignment,
  toTimestamp,
} from '../store.js';
import {
  GLOBAL_TENANT,
  normalizeTenant,
  type SubjectRef,
  type TenantScope,
} from '../subject_ref.js';
import {
  AUTHZ_TABLES,
  type AuthzSubjectIdType,
  type AuthzTableNames,
  assertSafeIdentifier,
  assertSchemaSupported,
  createAuthzTables,
  detectDialect,
  isMysql,
  type LucidDatabase,
  type LucidQueryClient,
  qualifyTables,
  rowsOf,
  schemaExists,
} from './lucid-schema.js';

export interface LucidPermissionStoreOptions {
  tables?: AuthzTableNames;
  /**
   * Keep the tables in this Postgres schema (MySQL: database) instead of the connection's default.
   * Every statement names it (`"authz".authz_roles`), including the ones run on a host
   * transaction, so nothing depends on `search_path`. Created on first use when
   * `autoCreateSchema` is on. Postgres/MySQL only: any other dialect fails at construction.
   */
  schema?: string;
  /** Run `CREATE TABLE IF NOT EXISTS` on first use (default true). Set false when using migrations. */
  autoCreateSchema?: boolean;
  /**
   * The `subject_id` column type of the subject pivots. `'text'` (default) fits
   * every subject kind in one table; `'integer'` / `'bigint'` give the pivot
   * the host's native key type (`increments()` / `bigIncrements()`). All
   * subjects in the store must hold integer ids in those modes (validated on
   * every `subject_id` binding — a non-integer fails LOUD instead of silently
   * matching nothing). Mixed apps keep `'text'`. The relation helper works on
   * every mode, so this is a storage choice, not a correctness one.
   * Must agree with the tables: pass the same value to {@link createAuthzTables}
   * (or the migration) that created them. Choose at setup.
   */
  subjectIdType?: AuthzSubjectIdType;
  /**
   * Ambient transaction seam (the config-level wiring): called before each data
   * method, a non-nullish return runs that call's SQL on it — typically a tiny
   * AsyncLocalStorage read set up around `db.transaction`. Precedence per call:
   * explicit `opts.client` → the {@link withClient} view's client → this
   * resolver → the store's own connection. A resolver returning `undefined`
   * (no transaction active) is the normal path for reads and standalone writes.
   */
  resolveClient?: () => StoreQueryClient | undefined;
  /** The clock behind `created_at` / `updated_at`. Default `() => new Date()`; tests pin it. */
  now?: () => Date;
}

/** A `{ name, created_at, updated_at }` row as a role / permission record. */
function timestampedRecord(row: Record<string, unknown>): RoleRecord {
  const createdAt = toTimestamp(row.created_at);
  const updatedAt = toTimestamp(row.updated_at);
  return {
    name: row.name as string,
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

// MySQL's `[rows, fields]` pair, pg's `{ rows }` and sqlite's array → the rows.
// Verified only by a real MySQL run (see lucid_store_testcontainers.spec.ts).
const toRows = rowsOf;

/** What {@link LucidPermissionStore.inspectSchema} found (the `authz.schema` doctor check). */
export interface AuthzSchemaInspection {
  schema: string;
  exists: boolean;
  /** Configured table names not found in the schema. */
  missingTables: string[];
  /** `undefined` when the probe could not run (no transaction support, or the schema is missing). */
  writable: boolean | undefined;
  /** The database error of a failed write probe. */
  writeError?: string;
}

/**
 * Lucid-backed {@link PermissionStore}. Uses parameterized `rawQuery` against a
 * portable schema (SQLite / Postgres / MySQL). All identifiers are validated;
 * all values are bound, never interpolated. Idempotent writes use the dialect's
 * insert-ignore form.
 *
 * Transaction seam — every data method resolves the client it runs on, most
 * local wins: `opts.client` (per-call, Lucid-style) → the client bound by
 * {@link withClient} (one injection point for a whole sequence) → the `resolveClient`
 * config (ambient context) → the store's own connection. `ensureSchema` and the
 * lazy auto-create always use the root connection; a method running on a host
 * client never touches it, so nothing waits on a transaction the host opened.
 */
export class LucidPermissionStore implements PermissionStore {
  /** The configured table names (unqualified). */
  private readonly t: Required<AuthzTableNames>;
  /** The table references every statement uses: {@link t} qualified with {@link schema}. */
  private readonly q: Required<AuthzTableNames>;
  /** The schema (MySQL: database) holding the tables; `undefined` = the connection's default. */
  readonly schema: string | undefined;
  private readonly autoCreate: boolean;
  private readonly subjectIdType: AuthzSubjectIdType;
  private readonly resolveClientFn: (() => StoreQueryClient | undefined) | undefined;
  private readonly now: () => Date;
  private scopedClient: StoreQueryClient | undefined;
  private schemaReady: Promise<void> | undefined;
  private dialect: string | undefined;

  constructor(
    private readonly db: LucidDatabase,
    options: LucidPermissionStoreOptions = {},
  ) {
    this.t = { ...AUTHZ_TABLES, ...options.tables };
    for (const name of Object.values(this.t)) assertSafeIdentifier(name);
    this.autoCreate = options.autoCreateSchema !== false;
    this.subjectIdType = options.subjectIdType ?? 'text';
    this.resolveClientFn = options.resolveClient;
    this.now = options.now ?? (() => new Date());
    this.dialect = detectDialect(db);
    this.schema = options.schema;
    assertSchemaSupported(this.schema, this.dialect);
    this.q = qualifyTables(this.t, this.schema, this.dialect);
  }

  /** Bind this store's SQL to a host client (e.g. a `db.transaction` client). */
  withClient(client: StoreQueryClient): LucidPermissionStore {
    const scoped = new LucidPermissionStore(this.db, {
      tables: this.t,
      // Same schema: a host transaction runs the same qualified statements.
      ...(this.schema !== undefined ? { schema: this.schema } : {}),
      // The view must not auto-create on the root connection: while a host
      // transaction is open, DDL there would wait on it (single-connection
      // sqlite) or escape it (everywhere else). Ensure the schema before.
      autoCreateSchema: false,
      subjectIdType: this.subjectIdType,
      ...(this.resolveClientFn ? { resolveClient: this.resolveClientFn } : {}),
      now: this.now,
    });
    scoped.scopedClient = client;
    // Inherit the parent's already-settled/settling schema state; never re-run.
    scoped.schemaReady = this.schemaReady;
    // 2.x: mutations through the view (e.g. a host transaction) clear the parent's caches too.
    linkSharedCacheScope(scoped, this);
    return scoped;
  }

  /** The client this call runs on: most local wins (opts → view → resolver). */
  private active(opts?: StoreOptions): LucidQueryClient {
    return (opts?.client ??
      this.scopedClient ??
      this.resolveClientFn?.() ??
      this.db) as unknown as LucidQueryClient;
  }

  /**
   * The `subject_id` binding value. Refs always arrive as strings (the contract
   * speaks `{ type, id: string }`); on INTEGER/BIGINT pivots the driver coerces
   * the digit string on write and returns natives on read (normalized back with
   * `String()` at the boundary), so no conversion is needed — only a guard:
   * a non-integer id against an integer pivot can never match anything, and on
   * MySQL/SQLite it would do so SILENTLY. Fail loud instead, pointing at the
   * TEXT default for mixed/uuid subjects.
   */
  private subjectId(id: string): string {
    if (this.subjectIdType === 'text') return id;
    if (!/^-?\d+$/.test(id)) {
      throw new Error(
        `@adonis-agora/authz: store configured with subjectIdType '${this.subjectIdType}' but got non-integer user id ${JSON.stringify(id)}. ` +
          `Use the default TEXT columns for mixed/uuid subjects (see docs).`,
      );
    }
    return id;
  }

  /**
   * Root-connection schema gate. When THIS call resolves to a host client, the
   * schema is the host's responsibility (ensured at boot or by migrations
   * before the transaction opened) — touching the root connection there would
   * deadlock against the open transaction on single-connection pools.
   */
  private async ready(opts?: StoreOptions): Promise<void> {
    if (opts?.client || this.scopedClient || this.resolveClientFn?.()) return;
    if (!this.autoCreate) return;
    if (!this.schemaReady) this.schemaReady = this.ensureSchema();
    return this.schemaReady;
  }

  private async run(
    sql: string,
    bindings: readonly unknown[] = [],
    opts?: StoreOptions,
  ): Promise<void> {
    await this.active(opts).rawQuery(sql, bindings);
  }

  private async query(
    sql: string,
    bindings: readonly unknown[] = [],
    opts?: StoreOptions,
  ): Promise<Record<string, unknown>[]> {
    return toRows(await this.active(opts).rawQuery(sql, bindings));
  }

  /** Dialect-correct "insert, ignore on conflict" wrapping. */
  private insertIgnore(table: string, columns: string[], placeholders: string): string {
    const cols = columns.map(assertSafeIdentifier).join(', ');
    if (isMysql(this.dialect)) {
      return `INSERT IGNORE INTO ${table} (${cols}) VALUES (${placeholders})`;
    }
    return `INSERT INTO ${table} (${cols}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;
  }

  /**
   * Create the RBAC tables. Delegates to the standalone {@link createAuthzTables}
   * so the auto-create path and a migration-based one run identical DDL. Always
   * on the root connection: DDL does not belong in a transaction.
   */
  async ensureSchema(): Promise<void> {
    await createAuthzTables(this.db, {
      tables: this.t,
      subjectIdType: this.subjectIdType,
      ...(this.schema !== undefined ? { schema: this.schema } : {}),
    });
  }

  /**
   * With a {@link schema}: whether it exists, which tables are missing from it, and whether this
   * connection can write there (an INSERT rolled back). Runs the lazy auto-create first, like any
   * other call. `undefined` without a schema.
   */
  async inspectSchema(): Promise<AuthzSchemaInspection | undefined> {
    const schema = this.schema;
    if (schema === undefined) return undefined;
    await this.ready().catch(() => {});
    const exists = await schemaExists(this.db, schema, this.dialect);
    if (!exists)
      return { schema, exists, missingTables: Object.values(this.t), writable: undefined };
    const found = new Set(
      toRows(
        await this.db.rawQuery(
          'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ?',
          [schema],
        ),
      ).map((r) => String(r.name ?? r.NAME ?? r.TABLE_NAME).toLowerCase()),
    );
    const missingTables = Object.values(this.t).filter((t) => !found.has(t.toLowerCase()));
    if (missingTables.includes(this.t.roles) || typeof this.db.transaction !== 'function') {
      return { schema, exists, missingTables, writable: undefined };
    }
    const rollback = new Error('authz schema probe rollback');
    try {
      await this.db.transaction(async (trx) => {
        await trx.rawQuery(`INSERT INTO ${this.q.roles} (id, name, created_at) VALUES (?, ?, ?)`, [
          randomUUID(),
          `__authz_probe_${randomUUID()}`,
          new Date(),
        ]);
        throw rollback;
      });
    } catch (err) {
      if (err !== rollback) {
        return {
          schema,
          exists,
          missingTables,
          writable: false,
          writeError: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return { schema, exists, missingTables, writable: true };
  }

  private async findRoleId(name: string, opts?: StoreOptions): Promise<string | undefined> {
    const rows = await this.query(
      `SELECT id FROM ${this.q.roles} WHERE name = ? LIMIT 1`,
      [name],
      opts,
    );
    return rows[0]?.id as string | undefined;
  }

  private async findPermissionId(name: string, opts?: StoreOptions): Promise<string | undefined> {
    const rows = await this.query(
      `SELECT id FROM ${this.q.permissions} WHERE name = ? LIMIT 1`,
      [name],
      opts,
    );
    return rows[0]?.id as string | undefined;
  }

  async createRole(name: string, opts?: StoreOptions): Promise<string> {
    await this.ready(opts);
    const existing = await this.findRoleId(name, opts);
    if (existing) return existing;
    const id = randomUUID();
    const now = this.now();
    await this.run(
      this.insertIgnore(this.q.roles, ['id', 'name', 'created_at', 'updated_at'], '?, ?, ?, ?'),
      [id, name, now, now],
      opts,
    );
    notifyStoreMutation(this);
    return (await this.findRoleId(name, opts)) ?? id;
  }

  async createPermission(name: string, opts?: StoreOptions): Promise<string> {
    await this.ready(opts);
    const existing = await this.findPermissionId(name, opts);
    if (existing) return existing;
    const id = randomUUID();
    const now = this.now();
    await this.run(
      this.insertIgnore(
        this.q.permissions,
        ['id', 'name', 'created_at', 'updated_at'],
        '?, ?, ?, ?',
      ),
      [id, name, now, now],
      opts,
    );
    notifyStoreMutation(this);
    return (await this.findPermissionId(name, opts)) ?? id;
  }

  async givePermissionToRole(
    roleName: string,
    permissionName: string,
    opts?: StoreOptions,
  ): Promise<void> {
    const roleId = await this.createRole(roleName, opts);
    const permissionId = await this.createPermission(permissionName, opts);
    // Already granted: nothing changes, so the role's `updated_at` stays.
    if ((await this.rolePermissionIds(roleId, opts)).has(permissionId)) return;
    await this.insertGrant(roleId, permissionId, opts);
    await this.touchRole(roleId, opts);
    notifyStoreMutation(this);
  }

  /** The permission ids granted to a role. */
  private async rolePermissionIds(roleId: string, opts?: StoreOptions): Promise<Set<string>> {
    const rows = await this.query(
      `SELECT permission_id FROM ${this.q.rolePermission} WHERE role_id = ?`,
      [roleId],
      opts,
    );
    return new Set(rows.map((r) => String(r.permission_id)));
  }

  private async insertGrant(roleId: string, permissionId: string, opts?: StoreOptions) {
    await this.run(
      this.insertIgnore(
        this.q.rolePermission,
        ['role_id', 'permission_id', 'created_at'],
        '?, ?, ?',
      ),
      [roleId, permissionId, this.now()],
      opts,
    );
  }

  /** The role's permission set changed: move its `updated_at`. */
  private async touchRole(roleId: string, opts?: StoreOptions) {
    await this.run(
      `UPDATE ${this.q.roles} SET updated_at = ? WHERE id = ?`,
      [this.now(), roleId],
      opts,
    );
  }

  async revokePermissionFromRole(
    roleName: string,
    permissionName: string,
    opts?: StoreOptions,
  ): Promise<void> {
    await this.ready(opts);
    const roleId = await this.findRoleId(roleName, opts);
    const permissionId = await this.findPermissionId(permissionName, opts);
    if (!roleId || !permissionId) return;
    if (!(await this.rolePermissionIds(roleId, opts)).has(permissionId)) return;
    await this.run(
      `DELETE FROM ${this.q.rolePermission} WHERE role_id = ? AND permission_id = ?`,
      [roleId, permissionId],
      opts,
    );
    await this.touchRole(roleId, opts);
    notifyStoreMutation(this);
  }

  async assignRole(
    user: SubjectRef,
    roleName: string,
    scope?: RoleAssignmentScope,
    opts?: StoreOptions,
  ): Promise<void> {
    const source = normalizeRoleSource(scope?.source);
    const roleId = await this.createRole(roleName, opts);
    await this.insertAssignment(user, roleId, normalizeTenant(scope), source, opts);
    notifyStoreMutation(this);
  }

  private async insertAssignment(
    user: SubjectRef,
    roleId: string,
    tenantId: string,
    source: string,
    opts?: StoreOptions,
  ): Promise<void> {
    await this.run(
      this.insertIgnore(
        this.q.subjectRole,
        ['subject_type', 'subject_id', 'role_id', 'tenant_id', 'source', 'created_at'],
        '?, ?, ?, ?, ?, ?',
      ),
      [user.type, this.subjectId(user.id), roleId, tenantId, source, this.now()],
      opts,
    );
  }

  async removeRole(
    user: SubjectRef,
    roleName: string,
    scope?: RoleAssignmentScope,
    opts?: StoreOptions,
  ): Promise<void> {
    // Omitted source → every source (the pre-sources meaning of removeRole).
    const source = scope?.source === undefined ? undefined : normalizeRoleSource(scope.source);
    await this.ready(opts);
    const roleId = await this.findRoleId(roleName, opts);
    if (!roleId) return;
    const tenantId = normalizeTenant(scope);
    const sql = `DELETE FROM ${this.q.subjectRole} WHERE subject_type = ? AND subject_id = ? AND role_id = ? AND tenant_id = ?`;
    const bindings = [user.type, this.subjectId(user.id), roleId, tenantId];
    if (source === undefined) await this.run(sql, bindings, opts);
    else await this.run(`${sql} AND source = ?`, [...bindings, source], opts);
    notifyStoreMutation(this);
  }

  /**
   * Replace one source's assignments in one tenant scope. Runs in ONE transaction: when the
   * call already resolves to a host client (`opts.client`, a {@link withClient} view, the
   * `resolveClient` config) it joins that client — the host owns the transaction — otherwise
   * it opens `db.transaction(...)` on the root connection (after the schema gate, so no DDL
   * runs inside it).
   */
  async setSubjectRoles(
    user: SubjectRef,
    roleNames: readonly string[],
    options: SetSubjectRolesOptions = {},
  ): Promise<void> {
    const source = normalizeRoleSource(options.source);
    const tenantId = normalizeTenant(
      options.tenantId === undefined ? undefined : { tenantId: options.tenantId },
    );
    this.subjectId(user.id); // fail loud on a bad id before opening anything
    const opts: StoreOptions = options.client ? { client: options.client } : {};
    await this.ready(opts);

    await this.atomically(opts, (tx) =>
      this.replaceAssignments(user, roleNames, tenantId, source, tx),
    );
    notifyStoreMutation(this);
  }

  /**
   * Run `fn` atomically. When the call already resolves to a host client (`opts.client`, a
   * {@link withClient} view, the `resolveClient` config) it joins that client — the host owns
   * the transaction — otherwise it opens `db.transaction(...)` on the root connection. Callers
   * pass the schema gate first, so no DDL runs inside it.
   */
  private async atomically<T>(
    opts: StoreOptions | undefined,
    fn: (opts: StoreOptions) => Promise<T>,
  ): Promise<T> {
    const hostClient = opts?.client ?? this.scopedClient ?? this.resolveClientFn?.();
    if (hostClient || typeof this.db.transaction !== 'function') return fn(opts ?? {});
    return this.db.transaction((trx) => fn({ client: trx as StoreQueryClient }));
  }

  private async replaceAssignments(
    user: SubjectRef,
    roleNames: readonly string[],
    tenantId: string,
    source: string,
    opts: StoreOptions,
  ): Promise<void> {
    const roleIds: string[] = [];
    for (const name of new Set(roleNames)) roleIds.push(await this.createRole(name, opts));

    const base = `DELETE FROM ${this.q.subjectRole} WHERE subject_type = ? AND subject_id = ? AND tenant_id = ? AND source = ?`;
    const bindings: unknown[] = [user.type, this.subjectId(user.id), tenantId, source];
    if (roleIds.length === 0) {
      await this.run(base, bindings, opts);
    } else {
      await this.run(
        `${base} AND role_id NOT IN (${roleIds.map(() => '?').join(', ')})`,
        [...bindings, ...roleIds],
        opts,
      );
    }
    for (const roleId of roleIds) {
      await this.insertAssignment(user, roleId, tenantId, source, opts);
    }
  }

  async getRoleAssignments(
    user: SubjectRef,
    scope?: TenantScope,
    opts?: StoreOptions,
  ): Promise<RoleAssignment[]> {
    await this.ready(opts);
    const tenant = this.tenantClause(scope);
    const rows = await this.query(
      `SELECT r.name AS name, ur.source AS source, ur.tenant_id AS tenant_id,
              ur.created_at AS created_at
       FROM ${this.q.subjectRole} ur
       JOIN ${this.q.roles} r ON r.id = ur.role_id
       WHERE ur.subject_type = ? AND ur.subject_id = ? AND ${tenant.sql}
       ORDER BY r.name, ur.source, ur.tenant_id`,
      [user.type, this.subjectId(user.id), ...tenant.bindings],
      opts,
    );
    return rows.map((r) => {
      const tenantId = String(r.tenant_id ?? '');
      const createdAt = toTimestamp(r.created_at);
      return {
        role: r.name as string,
        source: r.source as string,
        tenantId: tenantId === GLOBAL_TENANT ? null : tenantId,
        ...(createdAt ? { createdAt } : {}),
      };
    });
  }

  async deleteRole(name: string, opts?: StoreOptions): Promise<boolean> {
    await this.ready(opts);
    const deleted = await this.atomically(opts, async (tx) => {
      const roleId = await this.findRoleId(name, tx);
      if (!roleId) return false;
      // Child rows first so the delete is safe under a dialect that enforces FKs.
      await this.run(`DELETE FROM ${this.q.rolePermission} WHERE role_id = ?`, [roleId], tx);
      await this.run(`DELETE FROM ${this.q.subjectRole} WHERE role_id = ?`, [roleId], tx);
      await this.run(`DELETE FROM ${this.q.roles} WHERE id = ?`, [roleId], tx);
      return true;
    });
    if (deleted) notifyStoreMutation(this);
    return deleted;
  }

  async syncRolePermissions(
    roleName: string,
    permissionNames: readonly string[],
    opts?: StoreOptions,
  ): Promise<void> {
    await this.ready(opts);
    await this.atomically(opts, async (tx) => {
      const roleId = await this.createRole(roleName, tx);
      const permissionIds: string[] = [];
      for (const name of new Set(permissionNames)) {
        permissionIds.push(await this.createPermission(name, tx));
      }
      // Diff instead of delete-all + re-insert: kept grants keep their `created_at`, and the
      // role's `updated_at` moves only when the set really changes.
      const current = await this.rolePermissionIds(roleId, tx);
      const wanted = new Set(permissionIds);
      const removed = [...current].filter((id) => !wanted.has(id));
      const added = [...wanted].filter((id) => !current.has(id));
      if (removed.length > 0) {
        await this.run(
          `DELETE FROM ${this.q.rolePermission} WHERE role_id = ? AND permission_id IN (${removed
            .map(() => '?')
            .join(', ')})`,
          [roleId, ...removed],
          tx,
        );
      }
      for (const permissionId of added) await this.insertGrant(roleId, permissionId, tx);
      if (removed.length > 0 || added.length > 0) await this.touchRole(roleId, tx);
    });
    notifyStoreMutation(this);
  }

  async listRoleAssignments(
    filter: RoleAssignmentFilter = {},
    opts?: StoreOptions,
  ): Promise<SubjectRoleAssignment[]> {
    await this.ready(opts);
    const where: string[] = [];
    const bindings: unknown[] = [];
    if (filter.tenantId !== undefined) {
      where.push('ur.tenant_id = ?');
      bindings.push(filter.tenantId ?? GLOBAL_TENANT);
    }
    const roleNames = roleFilterNames(filter.role);
    if (roleNames !== undefined) {
      if (roleNames.length === 0) return [];
      where.push(`r.name IN (${roleNames.map(() => '?').join(', ')})`);
      bindings.push(...roleNames);
    }
    if (filter.subject !== undefined) {
      where.push('ur.subject_type = ?', 'ur.subject_id = ?');
      bindings.push(filter.subject.type, this.subjectId(filter.subject.id));
    }
    if (filter.source !== undefined) {
      where.push('ur.source = ?');
      bindings.push(filter.source);
    }
    const rows = await this.query(
      `SELECT ur.subject_type AS subject_type, ur.subject_id AS subject_id, r.name AS name,
              ur.source AS source, ur.tenant_id AS tenant_id, ur.created_at AS created_at
       FROM ${this.q.subjectRole} ur
       JOIN ${this.q.roles} r ON r.id = ur.role_id${
         where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
       }`,
      bindings,
      opts,
    );
    return rows
      .map((r) => {
        const tenantId = String(r.tenant_id ?? '');
        const createdAt = toTimestamp(r.created_at);
        return {
          subjectType: r.subject_type as string,
          subjectId: String(r.subject_id),
          role: r.name as string,
          source: r.source as string,
          tenantId: tenantId === GLOBAL_TENANT ? null : tenantId,
          ...(createdAt ? { createdAt } : {}),
        };
      })
      .sort(compareSubjectRoleAssignments);
  }

  async removeSubject(user: SubjectRef, opts?: StoreOptions): Promise<void> {
    const subjectId = this.subjectId(user.id);
    await this.ready(opts);
    await this.atomically(opts, async (tx) => {
      await this.run(
        `DELETE FROM ${this.q.subjectRole} WHERE subject_type = ? AND subject_id = ?`,
        [user.type, subjectId],
        tx,
      );
      await this.run(
        `DELETE FROM ${this.q.subjectPermission} WHERE subject_type = ? AND subject_id = ?`,
        [user.type, subjectId],
        tx,
      );
    });
    notifyStoreMutation(this);
  }

  async giveSubjectPermission(
    user: SubjectRef,
    permissionName: string,
    opts?: StoreOptions,
  ): Promise<void> {
    const permissionId = await this.createPermission(permissionName, opts);
    await this.run(
      this.insertIgnore(
        this.q.subjectPermission,
        ['subject_type', 'subject_id', 'permission_id', 'created_at'],
        '?, ?, ?, ?',
      ),
      [user.type, this.subjectId(user.id), permissionId, this.now()],
      opts,
    );
    notifyStoreMutation(this);
  }

  async revokeSubjectPermission(
    user: SubjectRef,
    permissionName: string,
    opts?: StoreOptions,
  ): Promise<void> {
    await this.ready(opts);
    const permissionId = await this.findPermissionId(permissionName, opts);
    if (!permissionId) return;
    await this.run(
      `DELETE FROM ${this.q.subjectPermission} WHERE subject_type = ? AND subject_id = ? AND permission_id = ?`,
      [user.type, this.subjectId(user.id), permissionId],
      opts,
    );
    notifyStoreMutation(this);
  }

  /**
   * Tenant filter SQL + bindings. Global request (`''`) → only global rows. A
   * tenant request → global OR that tenant's rows. Aliases the user-role pivot
   * as `ur`.
   */
  private tenantClause(scope: TenantScope | undefined): { sql: string; bindings: unknown[] } {
    const requested = normalizeTenant(scope);
    if (requested === GLOBAL_TENANT) {
      return { sql: 'ur.tenant_id = ?', bindings: [GLOBAL_TENANT] };
    }
    return { sql: '(ur.tenant_id = ? OR ur.tenant_id = ?)', bindings: [GLOBAL_TENANT, requested] };
  }

  async getRolesForSubject(
    user: SubjectRef,
    scope?: TenantScope,
    opts?: StoreOptions,
  ): Promise<string[]> {
    await this.ready(opts);
    const tenant = this.tenantClause(scope);
    const rows = await this.query(
      `SELECT DISTINCT r.name AS name
       FROM ${this.q.subjectRole} ur
       JOIN ${this.q.roles} r ON r.id = ur.role_id
       WHERE ur.subject_type = ? AND ur.subject_id = ? AND ${tenant.sql}`,
      [user.type, this.subjectId(user.id), ...tenant.bindings],
      opts,
    );
    return rows.map((r) => r.name as string);
  }

  async getSubjectsForRole(
    role: string,
    scope?: TenantScope,
    opts?: StoreOptions,
  ): Promise<SubjectRef[]> {
    await this.ready(opts);
    const tenant = this.tenantClause(scope);
    const rows = await this.query(
      `SELECT DISTINCT ur.subject_type AS subject_type, ur.subject_id AS subject_id
       FROM ${this.q.subjectRole} ur
       JOIN ${this.q.roles} r ON r.id = ur.role_id
       WHERE r.name = ? AND ${tenant.sql}`,
      [role, ...tenant.bindings],
      opts,
    );
    return rows.map((r) => ({ type: r.subject_type as string, id: String(r.subject_id) }));
  }

  async countSubjectsForRole(
    role: string,
    scope?: TenantScope,
    opts?: StoreOptions,
  ): Promise<number> {
    await this.ready(opts);
    const tenant = this.tenantClause(scope);
    // DISTINCT over (subject_type, subject_id) in a subquery, NOT COUNT(DISTINCT
    // subject_id): the store is polymorphic, and two subject TYPES sharing one id
    // string are two members — a type-blind count would disagree with
    // getSubjectsForRole. The dialects differ on row-value distinct support, so
    // the derived table is the portable form.
    const rows = await this.query(
      `SELECT COUNT(*) AS total
       FROM (
         SELECT DISTINCT ur.subject_type AS ut, ur.subject_id AS uid
         FROM ${this.q.subjectRole} ur
         JOIN ${this.q.roles} r ON r.id = ur.role_id
         WHERE r.name = ? AND ${tenant.sql}
       ) AS counted`,
      [role, ...tenant.bindings],
      opts,
    );
    return Number(rows[0]?.total ?? 0);
  }

  async countSubjectsByRole(
    scope?: TenantScope,
    opts?: StoreOptions,
  ): Promise<Record<string, number>> {
    await this.ready(opts);
    const tenant = this.tenantClause(scope);
    // LEFT JOIN from the roles side (tenant filter in the ON clause) so a role
    // nobody holds still appears — with 0: the inner DISTINCT leaves ut/uid
    // NULL for it and COUNT(ut) skips nulls. Members are counted per
    // (subject_type, subject_id) subject — the same polymorphic key as getSubjectsForRole.
    const rows = await this.query(
      `SELECT d.name AS name, COUNT(d.ut) AS total
       FROM (
         SELECT DISTINCT r.name AS name, ur.subject_type AS ut, ur.subject_id AS uid
         FROM ${this.q.roles} r
         LEFT JOIN ${this.q.subjectRole} ur ON ur.role_id = r.id AND ${tenant.sql}
       ) AS d
       GROUP BY d.name`,
      tenant.bindings,
      opts,
    );
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.name as string] = Number(row.total ?? 0);
    return counts;
  }

  async getPermissionsForSubject(
    user: SubjectRef,
    scope?: TenantScope,
    opts?: StoreOptions,
  ): Promise<string[]> {
    await this.ready(opts);
    const tenant = this.tenantClause(scope);
    // One round trip: role-derived ∪ direct grants. `src` keeps the role-derived names
    // first (the order the two separate reads used to produce); the Set dedupes.
    const rows = await this.query(
      `SELECT DISTINCT p.name AS name, 0 AS src
       FROM ${this.q.subjectRole} ur
       JOIN ${this.q.rolePermission} rp ON rp.role_id = ur.role_id
       JOIN ${this.q.permissions} p ON p.id = rp.permission_id
       WHERE ur.subject_type = ? AND ur.subject_id = ? AND ${tenant.sql}
       UNION ALL
       SELECT p.name AS name, 1 AS src
       FROM ${this.q.subjectPermission} up
       JOIN ${this.q.permissions} p ON p.id = up.permission_id
       WHERE up.subject_type = ? AND up.subject_id = ?
       ORDER BY src`,
      [user.type, this.subjectId(user.id), ...tenant.bindings, user.type, this.subjectId(user.id)],
      opts,
    );
    const result = new Set<string>();
    for (const row of rows) result.add(row.name as string);
    return [...result];
  }

  async subjectHasPermission(
    user: SubjectRef,
    permission: string,
    scope?: TenantScope,
    opts?: StoreOptions,
  ): Promise<boolean> {
    await this.ready(opts);
    const tenant = this.tenantClause(scope);
    // One round trip for both sources; EXISTS still stops at the first matching row.
    const rows = await this.query(
      `SELECT CASE WHEN EXISTS (
         SELECT 1
         FROM ${this.q.subjectRole} ur
         JOIN ${this.q.rolePermission} rp ON rp.role_id = ur.role_id
         JOIN ${this.q.permissions} p ON p.id = rp.permission_id
         WHERE ur.subject_type = ? AND ur.subject_id = ? AND p.name = ? AND ${tenant.sql}
       ) OR EXISTS (
         SELECT 1
         FROM ${this.q.subjectPermission} up
         JOIN ${this.q.permissions} p ON p.id = up.permission_id
         WHERE up.subject_type = ? AND up.subject_id = ? AND p.name = ?
       ) THEN 1 ELSE 0 END AS hit`,
      [
        user.type,
        this.subjectId(user.id),
        permission,
        ...tenant.bindings,
        user.type,
        this.subjectId(user.id),
        permission,
      ],
      opts,
    );
    return Number(rows[0]?.hit ?? 0) === 1;
  }

  async listRoles(opts?: StoreOptions): Promise<string[]> {
    await this.ready(opts);
    const rows = await this.query(`SELECT name FROM ${this.q.roles} ORDER BY name`, [], opts);
    return rows.map((r) => r.name as string);
  }

  async listPermissions(opts?: StoreOptions): Promise<string[]> {
    await this.ready(opts);
    const rows = await this.query(`SELECT name FROM ${this.q.permissions} ORDER BY name`, [], opts);
    return rows.map((r) => r.name as string);
  }

  async listRoleRecords(opts?: StoreOptions): Promise<RoleRecord[]> {
    await this.ready(opts);
    const rows = await this.query(
      `SELECT name, created_at, updated_at FROM ${this.q.roles} ORDER BY name`,
      [],
      opts,
    );
    return rows.map(timestampedRecord);
  }

  async listPermissionRecords(opts?: StoreOptions): Promise<PermissionRecord[]> {
    await this.ready(opts);
    const rows = await this.query(
      `SELECT name, created_at, updated_at FROM ${this.q.permissions} ORDER BY name`,
      [],
      opts,
    );
    return rows.map(timestampedRecord);
  }

  async getRolePermissions(roleName: string, opts?: StoreOptions): Promise<string[]> {
    await this.ready(opts);
    const roleId = await this.findRoleId(roleName, opts);
    if (!roleId) return [];
    const rows = await this.query(
      `SELECT p.name AS name
       FROM ${this.q.rolePermission} rp
       JOIN ${this.q.permissions} p ON p.id = rp.permission_id
       WHERE rp.role_id = ?
       ORDER BY p.name`,
      [roleId],
      opts,
    );
    return rows.map((r) => r.name as string);
  }

  async getPermissionsForRoles(
    roleNames: readonly string[],
    opts?: StoreOptions,
  ): Promise<Record<string, string[]>> {
    const names = [...new Set(roleNames)];
    const out: Record<string, string[]> = {};
    if (names.length === 0) return out;
    await this.ready(opts);
    const rows = await this.query(
      `SELECT r.name AS role, p.name AS permission
       FROM ${this.q.roles} r
       LEFT JOIN ${this.q.rolePermission} rp ON rp.role_id = r.id
       LEFT JOIN ${this.q.permissions} p ON p.id = rp.permission_id
       WHERE r.name IN (${names.map(() => '?').join(', ')})`,
      names,
      opts,
    );
    for (const row of rows) {
      const role = row.role as string;
      let list = out[role];
      if (!list) {
        list = [];
        out[role] = list;
      }
      if (row.permission != null) list.push(row.permission as string);
    }
    for (const list of Object.values(out)) list.sort();
    return out;
  }
}
