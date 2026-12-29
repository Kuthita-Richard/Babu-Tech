import { describe, expect, it } from 'vitest';
import { CATALOG, decide, type Resource } from '../src/index.ts';
import { NOW, ROLES, ctx, person } from './fixtures.ts';

const can = (who: ReturnType<typeof person>, action: string, resource?: Resource, c = ctx()) =>
  decide(who, action, resource, c);

describe('layers, in order', () => {
  it('denies everything to a new person with no role (AC-06)', () => {
    const nobody = person('p', []);
    for (const action of Object.keys(CATALOG.actions))
      expect(can(nobody, action).allowed, action).toBe(false);
  });

  it('denies an inactive person even with strong roles, and an unknown action even for the owner', () => {
    expect(can(person('p', ['owner'], false), 'loans.view')).toMatchObject({
      allowed: false,
      layer: 'subject',
    });
    expect(can(person('p', ['owner']), 'loans.teleport')).toMatchObject({ allowed: false, layer: 'action' });
    expect(can(person('p', ['owner']), '__proto__')).toMatchObject({ allowed: false, layer: 'action' });
    expect(can(person('p', ['owner']), 'constructor')).toMatchObject({ allowed: false, layer: 'action' });
  });

  it('stops at the module when the role has none', () => {
    expect(can(person('p', ['loan_officer']), 'car_hire.view')).toMatchObject({
      allowed: false,
      layer: 'module',
    });
  });

  it('stops at capability: a viewer cannot write, an officer cannot approve, an admin cannot approve business items', () => {
    expect(can(person('p', ['accountant']), 'loans.update', { ownerId: 'p' })).toMatchObject({
      allowed: false,
      layer: 'capability',
    });
    expect(
      can(person('p', ['loan_officer']), 'loans.approve', { ownerId: 'p', amountMinor: 1n }),
    ).toMatchObject({ allowed: false, layer: 'capability' });
    expect(can(person('p', ['access_admin']), 'admin.approve_access_change')).toMatchObject({
      allowed: false,
      layer: 'capability',
    });
  });

  it('stops at a named grant for sensitive actions', () => {
    // A manager of the module still needs the action named in the role.
    expect(
      can(person('p', ['fleet_manager']), 'car_hire.approve_refund', { amountMinor: 1_000n }).allowed,
    ).toBe(true);
    const noGrant = { ...ROLES, fleet_manager: { ...ROLES.fleet_manager!, grants: [] } };
    expect(
      can(person('p', ['fleet_manager']), 'car_hire.approve_refund', { amountMinor: 1_000n }, ctx(noGrant)),
    ).toMatchObject({ allowed: false, layer: 'grant' });
  });
});

describe('record scope and ownership', () => {
  it('an officer (own) reaches only records they own or are assigned', () => {
    const lo = person('lo', ['loan_officer']);
    expect(can(lo, 'loans.update', { ownerId: 'lo' }).allowed).toBe(true);
    expect(can(lo, 'loans.update', { assigneeId: 'lo', ownerId: 'someone' }).allowed).toBe(true);
    expect(can(lo, 'loans.update', { ownerId: 'someone' })).toMatchObject({
      allowed: false,
      layer: 'ownership',
    });
    expect(can(lo, 'loans.view', { ownerId: 'someone' })).toMatchObject({
      allowed: false,
      layer: 'ownership',
    });
    expect(can(lo, 'loans.update', {})).toMatchObject({ allowed: false, layer: 'ownership' });
  });

  it('creating needs no existing owner', () => {
    expect(can(person('lo', ['loan_officer']), 'loans.create', { branchId: 'b1' }).allowed).toBe(true);
  });

  it('a branch scope limits a team officer to that branch, and fails closed when the record has no branch', () => {
    const clerk = person('c', [{ roleId: 'fleet_clerk', scope: { branchId: 'kisumu' } }]);
    expect(can(clerk, 'car_hire.update_team', { branchId: 'kisumu' }).allowed).toBe(true);
    expect(can(clerk, 'car_hire.update_team', { branchId: 'nairobi' })).toMatchObject({
      allowed: false,
      layer: 'scope',
    });
    expect(can(clerk, 'car_hire.update_team', {})).toMatchObject({ allowed: false, layer: 'scope' });
    expect(can(clerk, 'car_hire.update_team', { branchId: undefined } as never)).toMatchObject({
      allowed: false,
      layer: 'scope',
    });
  });

  it('a business-line scope works the same way', () => {
    const p = person('c', [{ roleId: 'accountant', scope: { line: 'car_hire' } }]);
    expect(can(p, 'finance.view', { line: 'car_hire' }).allowed).toBe(true);
    expect(can(p, 'finance.view', { line: 'loans' })).toMatchObject({ allowed: false, layer: 'scope' });
  });

  it('record rules narrow further (collections sees only past-due loans)', () => {
    const co = person('co', ['collections_officer']);
    expect(can(co, 'loans.update', { ownerId: 'co', status: 'past_due' }).allowed).toBe(true);
    expect(can(co, 'loans.update', { ownerId: 'co', status: 'current' })).toMatchObject({
      allowed: false,
      layer: 'record_rule',
    });
    expect(can(co, 'loans.update', { ownerId: 'co' })).toMatchObject({
      allowed: false,
      layer: 'record_rule',
    });
  });
});

describe('amount limits', () => {
  const mgr = person('m', ['loans_manager']);
  it('allows up to the limit, refuses above it, refuses when no amount is given', () => {
    expect(can(mgr, 'loans.approve', { amountMinor: 50_000_00n }).allowed).toBe(true);
    expect(can(mgr, 'loans.approve', { amountMinor: 50_000_01n })).toMatchObject({
      allowed: false,
      layer: 'limit',
    });
    expect(can(mgr, 'loans.approve', {})).toMatchObject({ allowed: false, layer: 'limit' });
    expect(can(mgr, 'loans.approve', undefined)).toMatchObject({ allowed: false, layer: 'limit' });
  });
  it('no limit set means refused, never unlimited', () => {
    const noLimit = { ...ROLES, loans_manager: { ...ROLES.loans_manager!, limits: {} } };
    expect(can(mgr, 'loans.approve', { amountMinor: 1n }, ctx(noLimit))).toMatchObject({
      allowed: false,
      layer: 'limit',
    });
  });
  it('a zero limit allows only zero', () => {
    const zero = { ...ROLES, loans_manager: { ...ROLES.loans_manager!, limits: { 'loans.approve': 0n } } };
    expect(can(mgr, 'loans.approve', { amountMinor: 0n }, ctx(zero)).allowed).toBe(true);
    expect(can(mgr, 'loans.approve', { amountMinor: 1n }, ctx(zero)).allowed).toBe(false);
  });
  it('the disbursing role needs both the grant and the limit', () => {
    expect(can(mgr, 'loans.disburse', { amountMinor: 10_000_00n }).allowed).toBe(true);
    expect(can(person('x', ['owner']), 'loans.write_off', { amountMinor: 10n }).allowed).toBe(true);
    expect(can(mgr, 'loans.write_off', { amountMinor: 1n })).toMatchObject({
      allowed: false,
      layer: 'grant',
    });
  });
});

describe('separation of duties and access administration', () => {
  it('the access administrator cannot approve loans, post to the ledger or approve their own access (AC-09)', () => {
    const admin = person('a', ['access_admin']);
    expect(can(admin, 'admin.manage_roles').allowed).toBe(true);
    expect(can(admin, 'admin.manage_users').allowed).toBe(true);
    for (const action of [
      'loans.approve',
      'loans.disburse',
      'finance.post',
      'finance.adjust',
      'admin.approve_access_change',
      'loans.view',
      'customers.view',
    ])
      expect(can(admin, action, { amountMinor: 1n, ownerId: 'a' }).allowed, action).toBe(false);
  });
  it('only the owner approves access changes (AC-08 needs two owners to exist, checked elsewhere)', () => {
    expect(can(person('o', ['owner']), 'admin.approve_access_change').allowed).toBe(true);
    for (const role of Object.keys(ROLES).filter((r) => r !== 'owner'))
      expect(can(person('p', [role]), 'admin.approve_access_change').allowed, role).toBe(false);
  });
  it('the auditor reads everything but changes nothing', () => {
    const aud = person('a', ['auditor']);
    for (const [action, def] of Object.entries(CATALOG.actions)) {
      const r = can(aud, action, { amountMinor: 1n, ownerId: 'a' });
      expect(r.allowed, action).toBe(def.capability === 'read' && !def.sensitive && def.module !== 'admin'); // no admin module for the auditor
    }
  });
});

describe('validity windows and several roles', () => {
  const window = (validFrom?: Date, validTo?: Date) =>
    person('p', [
      {
        roleId: 'accountant',
        scope: {},
        ...(validFrom ? { validFrom } : {}),
        ...(validTo ? { validTo } : {}),
      },
    ]);
  const before = new Date(NOW.getTime() - 1000),
    after = new Date(NOW.getTime() + 1000);

  it('a role works only inside its dates; the end is exclusive', () => {
    expect(can(window(before, after), 'finance.view').allowed).toBe(true);
    expect(can(window(after, undefined), 'finance.view').allowed).toBe(false);
    expect(can(window(undefined, before), 'finance.view').allowed).toBe(false);
    expect(can(window(undefined, NOW), 'finance.view').allowed).toBe(false);
    expect(can(window(NOW, undefined), 'finance.view').allowed).toBe(true);
  });

  it('holding two roles allows what either allows, and the trace explains each', () => {
    const both = person('p', ['loan_officer', 'fleet_clerk']);
    expect(can(both, 'car_hire.update_team', { branchId: 'b' }).allowed).toBe(true);
    expect(can(both, 'loans.update', { ownerId: 'p' }).allowed).toBe(true);
    const denied = can(both, 'finance.post', {});
    expect(denied.allowed).toBe(false);
    expect(denied.trace.map((t) => t.roleId).sort()).toEqual(['fleet_clerk', 'loan_officer']);
  });

  it('a scoped second role does not widen the first', () => {
    const p = person('p', [
      { roleId: 'fleet_clerk', scope: { branchId: 'a' } },
      { roleId: 'fleet_clerk', scope: { branchId: 'b' } },
    ]);
    expect(can(p, 'car_hire.update_team', { branchId: 'a' }).allowed).toBe(true);
    expect(can(p, 'car_hire.update_team', { branchId: 'b' }).allowed).toBe(true);
    expect(can(p, 'car_hire.update_team', { branchId: 'c' }).allowed).toBe(false);
  });

  it('an unknown role id grants nothing and does not break the others', () => {
    const p = person('p', ['ghost', 'accountant']);
    expect(can(p, 'finance.view').allowed).toBe(true);
    expect(can(person('p', ['ghost']), 'finance.view').allowed).toBe(false);
    expect(can(person('p', ['__proto__']), 'finance.view').allowed).toBe(false);
  });

  it('reports the furthest layer reached when every role refuses', () => {
    const p = person('p', ['loan_officer', 'loans_manager']);
    expect(can(p, 'loans.approve', { amountMinor: 999_999_99n })).toMatchObject({
      allowed: false,
      layer: 'limit',
    });
  });
});
