import type pg from 'pg';
import {
  CATALOG,
  type Assignment,
  type Context,
  type LevelId,
  type RecordRule,
  type Role,
  type SodRule,
  type Subject,
  validateRoles,
} from '@co/policy';

/** Anything that can run a query: a pool, a client, a transaction. */
export type Queryable = Pick<pg.Pool, 'query'>;

export interface PolicyData {
  roles: Record<string, Role>;
  conflicts: SodRule[];
  /** Roles left out because their stored data does not fit the catalog. They grant nothing until fixed. */
  problems: string[];
}

/** Reads every role and conflict. Role id in the engine is the stable key (loan_officer), never the row's uuid. */
export async function loadPolicyData(db: Queryable): Promise<PolicyData> {
  // One at a time: the caller may hand over a single connection, which cannot run queries side by side.
  const roles = await db.query<{ id: string; key: string; name: string }>('SELECT id, key, name FROM roles');
  const levels = await db.query<{ role_id: string; module: string; level: LevelId }>(
    'SELECT role_id, module, level FROM role_levels',
  );
  const grants = await db.query<{ role_id: string; action: string }>(
    'SELECT role_id, action FROM role_grants',
  );
  const limits = await db.query<{ role_id: string; action: string; max_minor: string }>(
    'SELECT role_id, action, max_minor FROM role_limits',
  );
  const groups = await db.query<{ role_id: string; field_group: string }>(
    'SELECT role_id, field_group FROM role_field_groups',
  );
  const rules = await db.query<{
    role_id: string;
    module: string;
    rule: { kind: string; statuses?: string[]; lines?: string[]; maxMinor?: string };
  }>('SELECT role_id, module, rule FROM role_record_rules');
  const conflicts = await db.query<{ a: string; b: string; why: string }>(
    'SELECT ra.key AS a, rb.key AS b, c.why FROM sod_conflicts c JOIN roles ra ON ra.id = c.role_a JOIN roles rb ON rb.id = c.role_b',
  );

  interface Draft {
    id: string;
    name: string;
    levels: Record<string, LevelId>;
    grants: string[];
    limits: Record<string, bigint>;
    fieldGroups: string[];
    recordRules: Record<string, RecordRule[]>;
  }
  const byId = new Map<string, Draft>();
  for (const r of roles.rows)
    byId.set(r.id, {
      id: r.key,
      name: r.name,
      levels: {},
      grants: [],
      limits: {},
      fieldGroups: [],
      recordRules: {},
    });
  const mutable = (id: string) => byId.get(id) as Draft;
  for (const x of levels.rows) mutable(x.role_id).levels[x.module] = x.level;
  for (const x of grants.rows) mutable(x.role_id).grants.push(x.action);
  for (const x of limits.rows) mutable(x.role_id).limits[x.action] = BigInt(x.max_minor);
  for (const x of groups.rows) mutable(x.role_id).fieldGroups.push(x.field_group);
  for (const x of rules.rows) {
    const rule: RecordRule | null =
      x.rule.kind === 'status_in'
        ? { kind: 'status_in', statuses: x.rule.statuses ?? [] }
        : x.rule.kind === 'line_in'
          ? { kind: 'line_in', lines: x.rule.lines ?? [] }
          : x.rule.kind === 'amount_at_most'
            ? { kind: 'amount_at_most', maxMinor: BigInt(x.rule.maxMinor ?? '0') }
            : null;
    if (rule) (mutable(x.role_id).recordRules[x.module] ??= []).push(rule);
  }

  const out: Record<string, Role> = {};
  const problems: string[] = [];
  for (const role of byId.values()) {
    const issues = validateRoles([role], CATALOG);
    if (issues.length > 0) problems.push(...issues);
    else out[role.id] = role;
  }
  return {
    roles: out,
    conflicts: conflicts.rows.map((c) => ({ roleA: c.a, roleB: c.b, why: c.why })),
    problems,
  };
}

/** A person and the roles they hold, as the engine wants them. Null when the person does not exist. */
export async function loadSubject(db: Queryable, staffId: string): Promise<Subject | null> {
  const { rows } = await db.query<{
    active: boolean;
    key: string | null;
    branch_id: string | null;
    line: string | null;
    valid_from: Date | null;
    valid_to: Date | null;
  }>(
    `SELECT s.active, r.key, sr.branch_id, sr.line, sr.valid_from, sr.valid_to
       FROM staff s LEFT JOIN staff_roles sr ON sr.staff_id = s.id LEFT JOIN roles r ON r.id = sr.role_id
      WHERE s.id = $1`,
    [staffId],
  );
  const first = rows[0];
  if (!first) return null;
  const assignments: Assignment[] = rows
    .filter((r) => r.key !== null)
    .map((r) => ({
      roleId: r.key as string,
      scope: {
        ...(r.branch_id !== null ? { branchId: r.branch_id } : {}),
        ...(r.line !== null ? { line: r.line } : {}),
      },
      ...(r.valid_from ? { validFrom: r.valid_from } : {}),
      ...(r.valid_to ? { validTo: r.valid_to } : {}),
    }));
  return { id: staffId, active: first.active, assignments };
}

/** Role definitions change rarely, so they are cached briefly. A person's roles are read every time, so a revoked role stops working at once. */
export class PolicyDirectory {
  private cached: { at: number; data: PolicyData } | undefined;
  private loading: Promise<PolicyData> | undefined;
  private readonly db: Queryable;
  private readonly options: { ttlMs?: number; now?: () => number };

  constructor(db: Queryable, options: { ttlMs?: number; now?: () => number } = {}) {
    this.db = db;
    this.options = options;
  }

  invalidate(): void {
    this.cached = undefined;
  }

  async data(): Promise<PolicyData> {
    const now = (this.options.now ?? Date.now)();
    if (this.cached && now - this.cached.at < (this.options.ttlMs ?? 30_000)) return this.cached.data;
    this.loading ??= loadPolicyData(this.db).finally(() => {
      this.loading = undefined;
    });
    const data = await this.loading;
    this.cached = { at: now, data };
    return data;
  }

  async context(clockNow: Date): Promise<Context> {
    return { catalog: CATALOG, roles: (await this.data()).roles, now: clockNow };
  }

  subject(staffId: string) {
    return loadSubject(this.db, staffId);
  }
}

/** Writes a role and everything under it, replacing what was there. For seeding and for the admin screens. */
export async function saveRole(client: pg.ClientBase, role: Role): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO roles (key, name) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [role.id, role.name],
  );
  const id = (rows[0] as { id: string }).id;
  for (const table of ['role_levels', 'role_grants', 'role_limits', 'role_field_groups', 'role_record_rules'])
    await client.query(`DELETE FROM ${table} WHERE role_id = $1`, [id]);
  for (const [module, level] of Object.entries(role.levels))
    await client.query('INSERT INTO role_levels VALUES ($1,$2,$3)', [id, module, level]);
  for (const g of role.grants) await client.query('INSERT INTO role_grants VALUES ($1,$2)', [id, g]);
  for (const [a, max] of Object.entries(role.limits))
    await client.query('INSERT INTO role_limits VALUES ($1,$2,$3)', [id, a, max.toString()]);
  for (const g of role.fieldGroups)
    await client.query('INSERT INTO role_field_groups VALUES ($1,$2)', [id, g]);
  for (const [module, rules] of Object.entries(role.recordRules))
    for (const rule of rules) {
      const json =
        rule.kind === 'amount_at_most' ? { kind: rule.kind, maxMinor: rule.maxMinor.toString() } : rule;
      await client.query('INSERT INTO role_record_rules (role_id, module, rule) VALUES ($1,$2,$3)', [
        id,
        module,
        JSON.stringify(json),
      ]);
    }
  return id;
}
