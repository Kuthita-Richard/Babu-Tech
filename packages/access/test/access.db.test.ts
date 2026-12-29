import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATALOG, decide, type Resource } from '@co/policy';
import { PG, makeTestDatabase, outcome, tryStatement } from '@co/sql/testing';
import { PolicyDirectory, loadPolicyData, loadSubject, saveRole } from '../src/index.ts';
import { NOW, ROLES } from '../../policy/test/fixtures.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
const q = (sql: string, params: unknown[] = []) => db.owner.query(sql, params);

async function person(email: string, active = true): Promise<string> {
  const { rows } = await q(
    `INSERT INTO staff (email, display_name, active, deactivated_at) VALUES ($1, $1, $2, $3) RETURNING id`,
    [email, active, active ? null : new Date()],
  );
  return rows[0].id;
}
const roleId = async (key: string) =>
  (await q('SELECT id FROM roles WHERE key = $1', [key])).rows[0].id as string;
let system: string;
const give = (
  staff: string,
  key: string,
  extra: { branch?: string; line?: string; from?: Date; to?: Date; by?: string } = {},
) =>
  q(
    'INSERT INTO staff_roles (staff_id, role_id, branch_id, line, valid_from, valid_to, granted_by) SELECT $1, id, $3, $4, $5, $6, $7 FROM roles WHERE key = $2',
    [
      staff,
      key,
      extra.branch ?? null,
      extra.line ?? null,
      extra.from ?? null,
      extra.to ?? null,
      extra.by ?? system,
    ],
  );

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'main', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  for (const role of Object.values(ROLES)) await saveRole(db.owner, role);
  system = await person('system@internal.invalid', false); // the bootstrap granter, never able to sign in
});
afterAll(() => db.drop());

describe('stored roles behave exactly like the in-memory ones', () => {
  it('round-trips levels, grants, limits (as bigint), field groups and record rules', async () => {
    const { roles, problems } = await loadPolicyData(db.owner);
    expect(problems).toEqual([]);
    for (const [key, original] of Object.entries(ROLES)) {
      const loaded = roles[key]!;
      expect(loaded.levels).toEqual(original.levels);
      expect([...loaded.grants].sort()).toEqual([...original.grants].sort());
      expect(loaded.limits).toEqual(original.limits);
      expect([...loaded.fieldGroups].sort()).toEqual([...original.fieldGroups].sort());
      expect(loaded.recordRules).toEqual(original.recordRules);
    }
  });

  it('gives the same decision for every role and action', async () => {
    const { roles } = await loadPolicyData(db.owner);
    const resources: Resource[] = [
      { ownerId: 'p', amountMinor: 1n, branchId: 'b', status: 'past_due', line: 'loans' },
      { ownerId: 'other', amountMinor: 999_999_999n },
      {},
    ];
    for (const key of Object.keys(ROLES))
      for (const action of Object.keys(CATALOG.actions))
        for (const res of resources) {
          const who = { id: 'p', active: true, assignments: [{ roleId: key, scope: {} }] };
          const a = decide(who, action, res, { catalog: CATALOG, roles: ROLES, now: NOW });
          const b = decide(who, action, res, { catalog: CATALOG, roles, now: NOW });
          expect(b.allowed, `${key} ${action}`).toBe(a.allowed);
        }
  });

  it('leaves out, and reports, a role whose stored data does not fit the catalog (it grants nothing)', async () => {
    const { rows } = await q("INSERT INTO roles (key, name) VALUES ('typo_role', 'typo') RETURNING id");
    await q("INSERT INTO role_levels VALUES ($1, 'loanz', 'manager')", [rows[0].id]);
    const { roles, problems } = await loadPolicyData(db.owner);
    expect(roles.typo_role).toBeUndefined();
    expect(problems.join()).toContain('unknown module loanz');
    await q("DELETE FROM roles WHERE key = 'typo_role'");
  });

  it('rejects nonsense directly at the table', async () => {
    const id = await roleId('accountant');
    const bad = [
      ["INSERT INTO role_levels VALUES ($1, 'finance', 'god')", [id]],
      ["INSERT INTO role_limits VALUES ($1, 'loans.approve', -1)", [id]],
      [
        'INSERT INTO role_record_rules (role_id, module, rule) VALUES ($1, \'loans\', \'{"kind":"anything"}\')',
        [id],
      ],
      [
        'INSERT INTO role_record_rules (role_id, module, rule) VALUES ($1, \'loans\', \'{"kind":"amount_at_most","maxMinor":"-5"}\')',
        [id],
      ],
      ["INSERT INTO roles (key, name) VALUES ('Bad Key', 'x')", []],
    ] as const;
    for (const [sql, params] of bad)
      expect(outcome(await tryStatement(db.owner, sql, [...params])), sql).toBe(PG.CHECK);
  });
});

describe('who holds what', () => {
  it('loads a person with scopes and windows', async () => {
    const id = await person('clerk@example.test');
    await give(id, 'fleet_clerk', {
      branch: 'kisumu',
      from: new Date('2030-01-01'),
      to: new Date('2031-01-01'),
    });
    await give(id, 'accountant', { line: 'car_hire' });
    const s = (await loadSubject(db.owner, id))!;
    expect(s.active).toBe(true);
    expect(s.assignments).toHaveLength(2);
    expect(s.assignments.find((a) => a.roleId === 'fleet_clerk')).toMatchObject({
      scope: { branchId: 'kisumu' },
      validFrom: new Date('2030-01-01'),
      validTo: new Date('2031-01-01'),
    });
    expect(s.assignments.find((a) => a.roleId === 'accountant')?.scope).toEqual({ line: 'car_hire' });
  });

  it('a person with no roles loads with none, an unknown id is null, and a deactivated person is inactive', async () => {
    expect((await loadSubject(db.owner, await person('new@example.test')))?.assignments).toEqual([]);
    expect(await loadSubject(db.owner, '00000000-0000-0000-0000-000000000000')).toBeNull();
    const gone = await person('gone@example.test', false);
    expect((await loadSubject(db.owner, gone))?.active).toBe(false);
  });

  it('deactivating stamps the time itself, and reactivating clears it', async () => {
    const id = await person('flip@example.test');
    await q('UPDATE staff SET active = false WHERE id = $1', [id]);
    expect(
      (await q('SELECT deactivated_at FROM staff WHERE id = $1', [id])).rows[0].deactivated_at,
    ).toBeInstanceOf(Date);
    await q('UPDATE staff SET active = true WHERE id = $1', [id]);
    expect(
      (await q('SELECT deactivated_at FROM staff WHERE id = $1', [id])).rows[0].deactivated_at,
    ).toBeNull();
  });

  it('refuses a duplicate or badly formed email, and a self-grant', async () => {
    await person('dup@example.test');
    expect(
      outcome(
        await tryStatement(
          db.owner,
          "INSERT INTO staff (email, display_name) VALUES ('dup@example.test', 'x')",
        ),
      ),
    ).toBe(PG.UNIQUE);
    expect(
      outcome(
        await tryStatement(
          db.owner,
          "INSERT INTO staff (email, display_name) VALUES ('Upper@Example.test', 'x')",
        ),
      ),
    ).toBe(PG.CHECK);
    expect(
      outcome(
        await tryStatement(db.owner, "INSERT INTO staff (email, display_name) VALUES ('no-at-sign', 'x')"),
      ),
    ).toBe(PG.CHECK);
    const me = await person('me@example.test');
    expect(
      outcome(
        await tryStatement(
          db.owner,
          'INSERT INTO staff_roles (staff_id, role_id, granted_by) VALUES ($1, $2, $1)',
          [me, await roleId('owner')],
        ),
      ),
    ).toBe(PG.CHECK);
  });
});

describe('separation of duties inside the database (AC-05)', () => {
  async function conflict(a: string, b: string, why: string) {
    const [x, y] = [await roleId(a), await roleId(b)].sort();
    await q('INSERT INTO sod_conflicts VALUES ($1,$2,$3)', [x, y, why]);
  }

  it('refuses a second role that conflicts with one already held, in either order', async () => {
    await conflict('access_admin', 'owner', 'whoever changes access must not approve it');
    const p1 = await person('p1@example.test');
    await give(p1, 'access_admin');
    expect(
      outcome(
        await tryStatement(
          db.owner,
          'INSERT INTO staff_roles (staff_id, role_id, granted_by) SELECT $1, id, $3 FROM roles WHERE key = $2',
          [p1, 'owner', system],
        ),
      ),
    ).toBe(PG.INTEGRITY);
    const p2 = await person('p2@example.test');
    await give(p2, 'owner');
    expect(
      outcome(
        await tryStatement(
          db.owner,
          'INSERT INTO staff_roles (staff_id, role_id, granted_by) SELECT $1, id, $3 FROM roles WHERE key = $2',
          [p2, 'access_admin', system],
        ),
      ),
    ).toBe(PG.INTEGRITY);
  });

  it('allows the same two roles for two different people, and after the first role has ended', async () => {
    const [a, b] = [await person('a@example.test'), await person('b@example.test')];
    await give(a, 'access_admin');
    await give(b, 'owner');
    const c = await person('c@example.test');
    await give(c, 'access_admin', { from: new Date('2020-01-01'), to: new Date('2021-01-01') }); // long over
    await give(c, 'owner');
    expect((await loadSubject(db.owner, c))?.assignments).toHaveLength(2);
  });

  it('cannot be dodged by editing an existing assignment into a conflict', async () => {
    const p = await person('edit@example.test');
    await give(p, 'access_admin');
    await give(p, 'auditor');
    expect(
      outcome(
        await tryStatement(
          db.owner,
          "UPDATE staff_roles SET role_id = (SELECT id FROM roles WHERE key = 'owner') WHERE staff_id = $1 AND role_id = (SELECT id FROM roles WHERE key = 'auditor')",
          [p],
        ),
      ),
    ).toBe(PG.INTEGRITY);
  });

  it('a conflict pair must be stored once, smaller id first', async () => {
    const [x, y] = [await roleId('auditor'), await roleId('fleet_clerk')].sort();
    expect(
      outcome(await tryStatement(db.owner, "INSERT INTO sod_conflicts VALUES ($1, $2, 'backwards')", [y, x])),
    ).toBe(PG.CHECK);
  });
});

describe('privileges', () => {
  async function as(role: string, sql: string) {
    await db.owner.query('BEGIN');
    try {
      await db.owner.query(`SET LOCAL ROLE ${role}`);
      const r = await db.owner
        .query('SAVEPOINT s')
        .then(() => db.owner.query(sql))
        .then(
          () => 'ok',
          (e: { code: string }) => e.code,
        );
      return r;
    } finally {
      await db.owner.query('ROLLBACK');
    }
  }
  it('the reporter only reads; the worker only reads access data; the office edits', async () => {
    expect(await as('co_main_reporter', 'SELECT * FROM staff')).toBe('ok');
    expect(await as('co_main_reporter', "UPDATE staff SET display_name = 'x'")).toBe(PG.DENIED);
    expect(await as('co_main_worker', "UPDATE staff SET display_name = 'x'")).toBe(PG.DENIED);
    expect(await as('co_main_worker', 'DELETE FROM staff_roles')).toBe(PG.DENIED);
    expect(await as('co_main_office', 'UPDATE staff SET display_name = display_name')).toBe('ok');
    expect(await as('co_main_office', 'DELETE FROM staff')).toBe(PG.DENIED); // people are deactivated, never deleted
    expect(await as('co_main_office', 'DELETE FROM staff_roles')).toBe(PG.DENIED); // role history is kept: end it with valid_to
  });
});

describe('the cached directory', () => {
  it('serves cached role data until invalidated, but reads a person fresh every time', async () => {
    let t = 1_000;
    const dir = new PolicyDirectory(db.owner, { ttlMs: 10_000, now: () => t });
    const first = await dir.data();
    await saveRole(db.owner, { ...ROLES.accountant!, name: 'Accountant (renamed)' });
    expect((await dir.data()).roles.accountant?.name).toBe(first.roles.accountant?.name); // still cached
    t += 10_001;
    expect((await dir.data()).roles.accountant?.name).toBe('Accountant (renamed)'); // expired
    await saveRole(db.owner, { ...ROLES.accountant!, name: 'accountant' });
    dir.invalidate();
    expect((await dir.data()).roles.accountant?.name).toBe('accountant');

    const id = await person('fresh@example.test');
    expect((await dir.subject(id))?.assignments).toEqual([]);
    await give(id, 'auditor');
    expect((await dir.subject(id))?.assignments).toHaveLength(1); // no cache for people
  });

  it('shares one load among simultaneous callers', async () => {
    let calls = 0;
    const counting = {
      query: ((...args: Parameters<typeof db.owner.query>) => (
        calls++,
        db.owner.query(...args)
      )) as typeof db.owner.query,
    };
    const dir = new PolicyDirectory(counting, { ttlMs: 0 });
    await Promise.all(Array.from({ length: 20 }, () => dir.data()));
    expect(calls).toBeLessThanOrEqual(7 * 2); // one load (7 queries), not twenty
  });
});
