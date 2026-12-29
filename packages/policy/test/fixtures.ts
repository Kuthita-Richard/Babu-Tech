import { CATALOG, type Context, type LevelId, type Role, type Subject } from '../src/index.ts';

/** Illustrative roles after the table in the requirements (7.4). The real list comes from the company [CONFIRM]. */
const role = (id: string, levels: Record<string, LevelId>, extra: Partial<Role> = {}): Role => ({
  id,
  name: id,
  levels,
  grants: [],
  limits: {},
  fieldGroups: [],
  recordRules: {},
  ...extra,
});

export const ROLES: Record<string, Role> = Object.fromEntries(
  [
    role(
      'loan_officer',
      { customers: 'officer_own', loans: 'officer_own', reports: 'officer_own' },
      { limits: {} },
    ),
    role(
      'collections_officer',
      { customers: 'viewer', loans: 'officer_own', reports: 'officer_own' },
      {
        recordRules: { loans: [{ kind: 'status_in', statuses: ['past_due', 'in_collection'] }] },
      },
    ),
    role(
      'loans_manager',
      { customers: 'officer_team', loans: 'manager', finance: 'viewer', reports: 'manager' },
      {
        grants: ['loans.disburse', 'customers.view_kyc'],
        limits: { 'loans.approve': 50_000_00n, 'loans.disburse': 50_000_00n },
        fieldGroups: ['kyc'],
      },
    ),
    role('fleet_clerk', {
      customers: 'officer_team',
      car_hire: 'officer_team',
      finance: 'viewer',
      reports: 'officer_own',
    }),
    role(
      'fleet_manager',
      {
        customers: 'officer_team',
        car_hire: 'manager',
        finance: 'viewer',
        corporate: 'viewer',
        reports: 'manager',
      },
      {
        grants: ['car_hire.approve_refund'],
        limits: { 'car_hire.approve_refund': 20_000_00n },
      },
    ),
    role('accountant', {
      customers: 'viewer',
      loans: 'viewer',
      car_hire: 'viewer',
      services: 'viewer',
      finance: 'officer_team',
      reports: 'viewer',
    }),
    role(
      'finance_manager',
      {
        customers: 'viewer',
        loans: 'viewer',
        car_hire: 'viewer',
        services: 'viewer',
        finance: 'manager',
        corporate: 'viewer',
        reports: 'viewer',
      },
      {
        grants: ['finance.adjust', 'finance.reverse', 'reports.export'],
        limits: { 'finance.adjust': 100_000_00n, 'finance.reverse': 100_000_00n },
      },
    ),
    role(
      'owner',
      {
        customers: 'viewer',
        loans: 'manager',
        car_hire: 'manager',
        services: 'manager',
        finance: 'manager',
        corporate: 'manager',
        reports: 'viewer',
        admin: 'manager',
      },
      {
        grants: [
          'loans.disburse',
          'loans.write_off',
          'car_hire.approve_refund',
          'finance.adjust',
          'finance.reverse',
          'admin.approve_access_change',
          'reports.export',
          'customers.view_kyc',
        ],
        limits: {
          'loans.approve': 1_000_000_00n,
          'loans.disburse': 1_000_000_00n,
          'loans.write_off': 1_000_000_00n,
          'car_hire.approve_refund': 1_000_000_00n,
          'finance.adjust': 1_000_000_00n,
          'finance.reverse': 1_000_000_00n,
          'services.approve_proposal': 1_000_000_00n,
        },
        fieldGroups: ['kyc'],
      },
    ),
    role('access_admin', { admin: 'admin' }),
    role('auditor', {
      customers: 'viewer',
      loans: 'viewer',
      car_hire: 'viewer',
      services: 'viewer',
      finance: 'viewer',
      corporate: 'viewer',
      reports: 'viewer',
      audit: 'viewer',
    }),
  ].map((r) => [r.id, r]),
);

export const NOW = new Date('2030-06-15T12:00:00Z');
export const ctx = (roles: Record<string, Role> = ROLES, now = NOW): Context => ({
  catalog: CATALOG,
  roles,
  now,
});

export const person = (id: string, roleIds: string[] | Subject['assignments'], active = true): Subject => ({
  id,
  active,
  assignments: roleIds.map((r) => (typeof r === 'string' ? { roleId: r, scope: {} } : r)),
});
