import { describe, expect, it } from 'vitest';
import {
  CATALOG,
  MASK,
  LEVEL_CAPABILITIES,
  LEVEL_IDS,
  canViewFieldGroup,
  conflictsIfAssigned,
  decide,
  findConflicts,
  isDistinctChecker,
  maskRecord,
  permits,
  validateCatalog,
  validateRoles,
  type Role,
  type Subject,
} from '../src/index.ts';
import { NOW, ROLES, ctx, person } from './fixtures.ts';

describe('field masking (AC-03)', () => {
  const customer = {
    name: 'Ann',
    idNumber: '12345678',
    dateOfBirth: '1990-01-01',
    contacts: [{ phone: '+254700', kraPin: 'A00' }],
    nested: { deep: { idDocumentId: 'doc-1' } },
    balance: 5n,
    when: new Date('2030-01-01'),
  };

  it('hides sensitive fields everywhere in the record for a role without the group', () => {
    const masked = maskRecord(customer, person('p', ['accountant']), ctx());
    expect(masked).toMatchObject({
      name: 'Ann',
      idNumber: MASK,
      dateOfBirth: MASK,
      contacts: [{ phone: '+254700', kraPin: MASK }],
      nested: { deep: { idDocumentId: MASK } },
      balance: 5n,
    });
    expect(masked.when).toBeInstanceOf(Date);
    expect(JSON.stringify(masked, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(
      '12345678',
    );
  });

  it('shows them to a role that carries the group, and never mutates the original', () => {
    const copy = structuredClone(customer);
    expect(maskRecord(customer, person('p', ['loans_manager']), ctx()).idNumber).toBe('12345678');
    maskRecord(customer, person('p', ['accountant']), ctx());
    expect(customer).toEqual(copy);
  });

  it('hides everything from an inactive person, one with no current role, or an expired role', () => {
    expect(maskRecord(customer, person('p', ['loans_manager'], false), ctx()).idNumber).toBe(MASK);
    expect(maskRecord(customer, person('p', []), ctx()).idNumber).toBe(MASK);
    const expired: Subject = person('p', [
      { roleId: 'loans_manager', scope: {}, validTo: new Date(NOW.getTime() - 1) },
    ]);
    expect(canViewFieldGroup(expired, 'kyc', ctx())).toBe(false);
  });

  it('is independent per group', () => {
    const rec = { idNumber: 'x', salary: 100 };
    expect(maskRecord(rec, person('p', ['loans_manager']), ctx())).toEqual({ idNumber: 'x', salary: MASK });
  });
});

describe('separation of duties (AC-05)', () => {
  const rules = [
    { roleA: 'access_admin', roleB: 'owner', why: 'one person must not both change and approve access' },
    { roleA: 'accountant', roleB: 'loans_manager', why: 'ledger and lending' },
  ];
  it('finds held pairs in either order and refuses the assignment that would create one', () => {
    expect(findConflicts(['owner', 'access_admin'], rules)).toHaveLength(1);
    expect(findConflicts(['owner'], rules)).toHaveLength(0);
    expect(conflictsIfAssigned(['loans_manager'], 'accountant', rules)).toHaveLength(1);
    expect(conflictsIfAssigned(['loan_officer'], 'accountant', rules)).toHaveLength(0);
  });
  it('maker and checker must be different people', () => {
    expect(isDistinctChecker('a', 'b')).toBe(true);
    expect(isDistinctChecker('a', 'a')).toBe(false);
  });
});

describe('configuration checks', () => {
  it('the built-in catalog is consistent', () => {
    expect(validateCatalog(CATALOG)).toEqual([]);
  });
  it('flags a broken catalog', () => {
    const broken = {
      ...CATALOG,
      actions: {
        'loans.x': { module: 'nope', capability: 'read' as const },
        'wrong.id': { module: 'loans', capability: 'read' as const },
        'loans.y': { module: 'loans', capability: 'read' as const, limited: true },
        'loans.z': { module: 'loans', capability: 'read' as const, fieldGroup: 'zzz' },
      },
    };
    expect(validateCatalog(broken)).toHaveLength(5);
  });
  it('accepts the sample roles and flags every kind of typo', () => {
    expect(validateRoles(Object.values(ROLES), CATALOG)).toEqual([]);
    const bad: Role[] = [
      {
        id: 'x',
        name: 'x',
        levels: { loanz: 'manager', loans: 'god' as never },
        grants: ['loans.nope'],
        limits: { 'loans.nope': -1n },
        fieldGroups: ['secret'],
        recordRules: { nowhere: [] },
      },
      { id: 'x', name: 'dup', levels: {}, grants: [], limits: {}, fieldGroups: [], recordRules: {} },
    ];
    expect(validateRoles(bad, CATALOG).length).toBeGreaterThanOrEqual(8);
  });
});

/** A small seeded generator, so a failure can be reproduced exactly. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

describe('invariants that must hold for ANY role data (randomised, seeded)', () => {
  const r = rng(20260101);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  const actions = Object.keys(CATALOG.actions);
  const randomRole = (i: number): Role => ({
    id: `r${i}`,
    name: `r${i}`,
    levels: Object.fromEntries(CATALOG.modules.map((m) => [m, pick(LEVEL_IDS)])),
    grants: actions.filter(() => r() < 0.4),
    limits: Object.fromEntries(
      actions.filter(() => r() < 0.5).map((a) => [a, BigInt(Math.floor(r() * 1000))]),
    ),
    fieldGroups: Object.keys(CATALOG.fieldGroups).filter(() => r() < 0.5),
    recordRules: {},
  });
  const randomResource = () => ({
    ownerId: pick(['p', 'q']),
    assigneeId: pick(['p', 'q', undefined as unknown as string]),
    branchId: pick(['a', 'b']),
    line: pick(['loans', 'car_hire']),
    status: pick(['open', 'past_due']),
    amountMinor: BigInt(Math.floor(r() * 1500)),
  });

  it('300 random roles: nothing is ever allowed that the level and grants do not permit', () => {
    for (let i = 0; i < 300; i++) {
      const role = randomRole(i);
      const roles = { [role.id]: role };
      const who: Subject = {
        id: 'p',
        active: true,
        assignments: [{ roleId: role.id, scope: r() < 0.5 ? {} : { branchId: 'a' } }],
      };
      for (const action of actions) {
        const def = CATALOG.actions[action]!;
        const res = randomResource();
        const d = decide(who, action, res, ctx(roles));
        if (!d.allowed) continue;
        const level = role.levels[def.module]!;
        expect(level, `${role.id} ${action}`).not.toBe('none');
        expect(LEVEL_CAPABILITIES[level]).toContain(def.capability);
        if (def.sensitive) expect(role.grants).toContain(action);
        if (def.limited) expect(res.amountMinor).toBeLessThanOrEqual(role.limits[action]!);
        if (def.capability === 'approve') expect(level).toBe('manager'); // admin never approves business items
        if (who.assignments[0]!.scope.branchId) expect(res.branchId).toBe('a');
      }
    }
  });

  it('adding a second role can only widen what is allowed, never narrow it', () => {
    for (let i = 0; i < 150; i++) {
      const a = randomRole(1),
        b = randomRole(2);
      const roles = { [a.id]: a, [b.id]: b };
      const one: Subject = { id: 'p', active: true, assignments: [{ roleId: a.id, scope: {} }] };
      const two: Subject = {
        id: 'p',
        active: true,
        assignments: [
          { roleId: a.id, scope: {} },
          { roleId: b.id, scope: {} },
        ],
      };
      for (const action of actions) {
        const res = randomResource();
        if (decide(one, action, res, ctx(roles)).allowed)
          expect(decide(two, action, res, ctx(roles)).allowed, action).toBe(true);
      }
    }
  });

  it('an inactive person is refused every action under any role data', () => {
    for (let i = 0; i < 100; i++) {
      const role = randomRole(i);
      const who: Subject = { id: 'p', active: false, assignments: [{ roleId: role.id, scope: {} }] };
      for (const action of actions)
        expect(decide(who, action, randomResource(), ctx({ [role.id]: role })).allowed).toBe(false);
    }
  });

  it('time never matters outside the window: the same request an hour before the window opens is refused', () => {
    const role = { ...ROLES.owner!, id: 'tmp' };
    const who: Subject = {
      id: 'p',
      active: true,
      assignments: [{ roleId: 'tmp', scope: {}, validFrom: new Date(NOW.getTime() + 3_600_000) }],
    };
    for (const action of actions)
      expect(decide(who, action, { amountMinor: 1n, ownerId: 'p' }, ctx({ tmp: role })).allowed).toBe(false);
  });
});

describe('the coarse question: could this person ever do this?', () => {
  it('answers at module level, ignoring the record, and still refuses without module, capability or grant', () => {
    const c = ctx();
    const clerk = person('c', ['fleet_clerk']);
    expect(permits(clerk, 'car_hire.update_team', c).allowed).toBe(true); // no record needed
    expect(permits(clerk, 'car_hire.approve_refund', c)).toMatchObject({
      allowed: false,
      layer: 'capability',
    });
    expect(permits(clerk, 'loans.view', c)).toMatchObject({ allowed: false, layer: 'module' });
    expect(permits(person('m', ['fleet_manager']), 'car_hire.approve_refund', c).allowed).toBe(true); // limited, but a limit needs an amount: asked later
    const noGrant = { ...ROLES, fleet_manager: { ...ROLES.fleet_manager!, grants: [] } };
    expect(permits(person('m', ['fleet_manager']), 'car_hire.approve_refund', ctx(noGrant))).toMatchObject({
      allowed: false,
      layer: 'grant',
    });
    expect(permits(person('x', ['fleet_clerk'], false), 'car_hire.update_team', c)).toMatchObject({
      allowed: false,
      layer: 'subject',
    });
    expect(permits(person('x', []), 'car_hire.view', c).allowed).toBe(false);
  });

  it('is only ever more permissive than the full decision, never less (a refusal here is a refusal there)', () => {
    const c = ctx();
    for (const role of Object.keys(ROLES))
      for (const action of Object.keys(CATALOG.actions)) {
        const who = person('p', [role]);
        const full = decide(
          who,
          action,
          { ownerId: 'p', amountMinor: 1n, branchId: 'b', status: 'past_due', line: 'loans' },
          c,
        );
        if (full.allowed) expect(permits(who, action, c).allowed, `${role} ${action}`).toBe(true);
      }
  });

  it('reauth marks exactly the actions that move money or change access', () => {
    const flagged = Object.entries(CATALOG.actions)
      .filter(([, d]) => d.reauth)
      .map(([id]) => id)
      .sort();
    expect(flagged).toEqual([
      'admin.approve_access_change',
      'admin.manage_roles',
      'admin.manage_users',
      'car_hire.approve_refund',
      'finance.adjust',
      'finance.reverse',
      'loans.disburse',
      'loans.write_off',
    ]);
    expect(validateCatalog(CATALOG)).toEqual([]);
  });
});
