/**
 * Reproducible benchmark for @adonis-agora/authz (LucidPermissionStore +
 * AuthzService) against a real Postgres. Compares a baseline worktree with the
 * branch worktree using the same script:
 *
 *   PG_HOST=127.0.0.1 PG_PORT=55432 PG_USER=postgres PG_PASSWORD=postgres \
 *   PG_DATABASE=authz_bench node bench/authz.mjs --compare /path/to/baseline /path/to/branch
 *
 * Deterministic numbers: SQL statements counted from the Lucid/Knex `query`
 * event (every rawQuery is one statement). Wall clock: interleaved 3-way
 * (baseline default, branch default, branch explicit cache:{ttl,maxEntries})
 * with >= 5 rounds, median [min-max] of requests/sec and SQL statements/request.
 */
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, '..');
const AGORA_CONTEXT_ACCESSOR = Symbol.for('@agora/context:accessor');

const PG = {
  host: process.env.PG_HOST ?? '127.0.0.1',
  port: Number(process.env.PG_PORT ?? 5432),
  user: process.env.PG_USER ?? 'postgres',
  password: process.env.PG_PASSWORD ?? 'postgres',
  database: process.env.PG_DATABASE ?? 'authz_bench',
};

function parseArgs(argv) {
  const out = { roots: [], rounds: 5, requests: 100, mode: 'all' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--compare') out.roots = [argv[++i], argv[++i]];
    else if (arg === '--rounds') out.rounds = Number(argv[++i]);
    else if (arg === '--requests') out.requests = Number(argv[++i]);
    else if (arg === '--mode') out.mode = argv[++i];
  }
  if (out.roots.length === 0) out.roots = [process.env.BENCH_ROOT ?? DEFAULT_ROOT];
  return out;
}

function requireFrom(root, specifier) {
  const req = createRequire(join(root, 'packages/core/package.json'));
  return req.resolve(specifier);
}

async function importFrom(root, specifier) {
  return import(pathToFileURL(requireFrom(root, specifier)).href);
}

async function createDatabase(root) {
  const { Database } = await importFrom(root, '@adonisjs/lucid/database');
  const { AppFactory } = await importFrom(root, '@adonisjs/core/factories/app');
  const { Emitter } = await importFrom(root, '@adonisjs/core/events');
  const { LoggerFactory } = await importFrom(root, '@adonisjs/core/factories/logger');
  const app = new AppFactory().create(new URL('./', import.meta.url), () => {});
  const logger = new LoggerFactory().create();
  const emitter = new Emitter(app);
  return new Database(
    {
      connection: 'primary',
      connections: {
        primary: {
          client: 'pg',
          connection: {
            host: PG.host,
            port: PG.port,
            user: PG.user,
            password: PG.password,
            database: PG.database,
          },
        },
      },
    },
    logger,
    emitter,
  );
}

async function loadRoot(root) {
  await importFrom(root, 'reflect-metadata');
  const mod = await import(pathToFileURL(join(root, 'packages/core/dist/src/index.js')).href);
  return { AuthzService: mod.AuthzService, LucidPermissionStore: mod.LucidPermissionStore };
}

async function setupData(root, db, tables) {
  const { LucidPermissionStore } = await loadRoot(root);
  const store = new LucidPermissionStore(db, { tables });
  await store.ensureSchema();
  const roles = ['editor', 'viewer', 'admin'];
  const perms = Array.from({ length: 20 }, (_, i) => `posts.resource${i}.read`);
  await store.syncRolePermissions('editor', perms);
  await store.syncRolePermissions('viewer', perms.slice(0, 5));
  await store.syncRolePermissions('admin', ['posts.*', 'users.*']);
  for (let u = 1; u <= 10; u++) {
    await store.assignRole({ type: 'user', id: String(u) }, u === 1 ? 'editor' : roles[u % 3]);
  }
  await store.giveSubjectPermission({ type: 'user', id: '1' }, 'reports.export');
  return { store, roles, perms };
}

function makeUsers() {
  return Array.from({ length: 10 }, (_, i) => ({ type: 'user', id: String(i + 1) }));
}

const CHECKS = [
  'posts.resource0.read',
  'posts.resource1.read',
  'posts.resource2.read',
  'posts.resource3.read',
  'posts.resource4.read',
  'posts.resource5.read',
  'posts.resource6.read',
  'posts.resource7.read',
  'reports.export',
  'posts.resource19.read',
];

function makeCounter(db) {
  const state = { count: 0 };
  const knex = db.connection().getWriteClient();
  knex.on('query', () => {
    state.count += 1;
  });
  return {
    reset() {
      state.count = 0;
    },
    get value() {
      return state.count;
    },
  };
}

function makeService(rootMod, store, cacheOption) {
  const options = { store };
  if (cacheOption) options.cache = cacheOption;
  return new rootMod.AuthzService(options);
}

function enterRequest() {
  const store = {};
  globalThis[AGORA_CONTEXT_ACCESSOR] = { get: () => store };
  return store;
}

function leaveRequest() {
  delete globalThis[AGORA_CONTEXT_ACCESSOR];
}

async function countScenario(name, fn) {
  return { name, ...(await fn()) };
}

async function measureCounts(root, db, tables, cacheOption) {
  const rootMod = await loadRoot(root);
  const counter = makeCounter(db);
  const { store } = await setupData(root, db, tables);
  const users = makeUsers();
  const results = {};

  // Inside a request scope: 200 requests x 10 checks, one user.
  {
    const service = makeService(rootMod, store, cacheOption);
    counter.reset();
    const start = process.hrtime.bigint();
    for (let r = 0; r < 200; r++) {
      enterRequest();
      const user = users[0];
      for (const permission of CHECKS) await service.can(user, permission);
      leaveRequest();
    }
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    results['in-request: 200 requests x 10 can()'] = {
      queries: counter.value,
      queriesPerRequest: Number((counter.value / 200).toFixed(3)),
      elapsedMs: Number(elapsed.toFixed(2)),
    };
  }

  // Outside a request scope: 3 sequential can() calls, fresh service (cold).
  {
    const service = makeService(rootMod, store, cacheOption);
    counter.reset();
    const start = process.hrtime.bigint();
    for (let i = 0; i < 3; i++) await service.can(users[0], CHECKS[i]);
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    results['outside-request: 3 can() (cold service)'] = {
      queries: counter.value,
      elapsedMs: Number(elapsed.toFixed(2)),
    };
  }

  // Outside a request scope: 30 sequential can() calls (warm steady state).
  {
    const service = makeService(rootMod, store, cacheOption);
    await service.can(users[0], CHECKS[0]);
    counter.reset();
    const start = process.hrtime.bigint();
    for (let i = 0; i < 30; i++) await service.can(users[0], CHECKS[i % CHECKS.length]);
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    results['outside-request: 30 can() (warm)'] = {
      queries: counter.value,
      elapsedMs: Number(elapsed.toFixed(2)),
    };
  }

  // canMany: 10 checks in one call, cold then warm.
  {
    const service = makeService(rootMod, store, cacheOption);
    const requests = CHECKS.map((permission) => ({ permission }));
    counter.reset();
    await service.canMany(users[1], requests);
    const cold = counter.value;
    counter.reset();
    await service.canMany(users[1], requests);
    const warm = counter.value;
    results['canMany: 10 checks (cold / warm)'] = { coldQueries: cold, warmQueries: warm };
  }

  // Role checks share the same cache.
  {
    const service = makeService(rootMod, store, cacheOption);
    await service.hasRole(users[0], 'editor');
    counter.reset();
    const start = process.hrtime.bigint();
    for (let i = 0; i < 30; i++) await service.hasRole(users[0], i % 2 ? 'editor' : 'admin');
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    results['outside-request: 30 hasRole() (warm)'] = {
      queries: counter.value,
      elapsedMs: Number(elapsed.toFixed(2)),
    };
  }

  // Store mutation through the built-in store: a cached service must not serve stale reads.
  {
    const service = makeService(rootMod, store, cacheOption);
    const target = { type: 'user', id: '10' }; // viewer in setupData
    const permission = `posts.mutated.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
    const before = await service.can(target, permission); // warms a negative entry
    await store.givePermissionToRole('viewer', permission); // built-in store mutation
    counter.reset();
    const allowed = await service.can(target, permission);
    results['after store mutation: can() sees new grant'] = {
      allowedBefore: before,
      allowedAfter: allowed,
      queriesAfterMutation: counter.value,
    };
  }

  return results;
}

async function wallWorkload(rootMod, service, users, requests) {
  const start = process.hrtime.bigint();
  for (let r = 0; r < requests; r++) {
    enterRequest();
    const user = users[r % users.length];
    for (let i = 0; i < 5; i++) await service.can(user, CHECKS[i]);
    leaveRequest();
  }
  const elapsedNs = Number(process.hrtime.bigint() - start);
  return {
    requests,
    elapsedMs: elapsedNs / 1e6,
    requestsPerSec: requests / (elapsedNs / 1e9),
    usPerRequest: elapsedNs / 1e3 / requests,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function summarize(rounds) {
  const summary = (arr) => ({
    median: Number(median(arr).toFixed(2)),
    min: Number(Math.min(...arr).toFixed(2)),
    max: Number(Math.max(...arr).toFixed(2)),
  });
  return {
    requestsPerSec: summary(rounds.map((r) => r.requestsPerSec)),
    usPerRequest: summary(rounds.map((r) => r.usPerRequest)),
    queriesPerRequest: summary(rounds.map((r) => r.queriesPerRequest)),
  };
}

async function runWallCompare(rootA, rootB, db, tables, rounds, requests) {
  const modA = await loadRoot(rootA);
  const modB = await loadRoot(rootB);
  const { store } = await setupData(rootA, db, tables);
  const users = makeUsers();
  const counter = makeCounter(db);
  const configs = [
    { name: 'baseline default', mod: modA, service: makeService(modA, store, undefined) },
    { name: 'branch default', mod: modB, service: makeService(modB, store, undefined) },
    {
      name: 'branch explicit cache',
      mod: modB,
      service: makeService(modB, store, { ttl: 30000, maxEntries: 10000 }),
    },
  ];
  // Warm the opt-in cache (and all connections) before timed rounds.
  for (const cfg of configs) {
    await wallWorkload(cfg.mod, cfg.service, users, requests);
    counter.reset();
  }
  const results = configs.map(() => []);
  for (let round = 0; round < rounds; round++) {
    const order = [0, 1, 2].map((i) => (i + round) % 3);
    for (const idx of order) {
      const cfg = configs[idx];
      counter.reset();
      const run = await wallWorkload(cfg.mod, cfg.service, users, requests);
      const queries = counter.value;
      results[idx].push({
        ...run,
        queriesPerRequest: queries / requests,
      });
    }
  }
  return configs.map((cfg, idx) => ({ name: cfg.name, ...summarize(results[idx]) }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const branchRoot = args.roots[args.roots.length - 1];
  const db = await createDatabase(branchRoot);
  const tables = {
    roles: `bench_${process.pid}_roles`,
    permissions: `bench_${process.pid}_permissions`,
    rolePermission: `bench_${process.pid}_role_permission`,
    subjectRole: `bench_${process.pid}_subject_role`,
    subjectPermission: `bench_${process.pid}_subject_permission`,
  };
  try {
    await db.rawQuery('SELECT 1');
    const output = { postgres: `${PG.host}:${PG.port}/${PG.database}`, roots: args.roots };
    if (args.mode !== 'wall') {
      output.counts = [];
      for (const root of args.roots) {
        output.counts.push({
          root,
          default: await measureCounts(root, db, tables, undefined),
          'explicit cache': await measureCounts(root, db, tables, {
            ttl: 30000,
            maxEntries: 10000,
          }),
        });
      }
    }
    if (args.mode !== 'counts' && args.roots.length === 2) {
      output.wall = await runWallCompare(
        args.roots[0],
        args.roots[1],
        db,
        tables,
        args.rounds,
        args.requests,
      );
    }
    console.log(JSON.stringify(output, null, 2));
  } finally {
    for (const table of [
      tables.subjectPermission,
      tables.subjectRole,
      tables.rolePermission,
      tables.permissions,
      tables.roles,
    ]) {
      await db.rawQuery(`DROP TABLE IF EXISTS ${table}`).catch(() => {});
    }
    await db.manager.closeAll();
  }
}

await main();
