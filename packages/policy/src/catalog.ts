import type { Catalog } from './model.ts';

/**
 * Every action the system can check, defined once. A route names an action from this table, so the list of what the
 * system can do (and what is sensitive) is one reviewable place, not scattered through the code.
 */
export const CATALOG: Catalog = {
  modules: [
    'customers',
    'loans',
    'car_hire',
    'services',
    'finance',
    'corporate',
    'reports',
    'admin',
    'audit',
  ],
  fieldGroups: {
    kyc: ['idNumber', 'idDocumentId', 'dateOfBirth', 'kraPin'],
    staff_private: ['salary', 'staffNationalId', 'bankAccount'],
  },
  actions: {
    'customers.view': { module: 'customers', capability: 'read' },
    'customers.create': { module: 'customers', capability: 'write_own', creates: true },
    'customers.update': { module: 'customers', capability: 'write_own' },
    'customers.view_kyc': { module: 'customers', capability: 'read', sensitive: true, fieldGroup: 'kyc' },

    'loans.view': { module: 'loans', capability: 'read' },
    'loans.create': { module: 'loans', capability: 'write_own', creates: true },
    'loans.update': { module: 'loans', capability: 'write_own' },
    'loans.update_team': { module: 'loans', capability: 'write_team' },
    'loans.approve': { module: 'loans', capability: 'approve', limited: true },
    'loans.disburse': {
      module: 'loans',
      capability: 'approve',
      sensitive: true,
      limited: true,
      reauth: true,
    },
    'loans.write_off': {
      module: 'loans',
      capability: 'approve',
      sensitive: true,
      limited: true,
      reauth: true,
    },

    'car_hire.view': { module: 'car_hire', capability: 'read' },
    'car_hire.create': { module: 'car_hire', capability: 'write_own', creates: true },
    'car_hire.update': { module: 'car_hire', capability: 'write_own' },
    'car_hire.update_team': { module: 'car_hire', capability: 'write_team' },
    // Adding vehicles and changing rates changes what customers are charged, so it is a manager-level action, not a clerk's.
    'car_hire.manage_fleet': { module: 'car_hire', capability: 'approve', creates: true },
    'car_hire.approve_refund': {
      module: 'car_hire',
      capability: 'approve',
      sensitive: true,
      limited: true,
      reauth: true,
    },

    'services.view': { module: 'services', capability: 'read' },
    'services.create': { module: 'services', capability: 'write_own', creates: true },
    'services.update': { module: 'services', capability: 'write_own' },
    'services.approve_proposal': { module: 'services', capability: 'approve', limited: true },

    'finance.view': { module: 'finance', capability: 'read' },
    'finance.post': { module: 'finance', capability: 'write_team', creates: true },
    'finance.adjust': {
      module: 'finance',
      capability: 'approve',
      sensitive: true,
      limited: true,
      reauth: true,
    },
    'finance.reverse': {
      module: 'finance',
      capability: 'approve',
      sensitive: true,
      limited: true,
      reauth: true,
    },

    'corporate.view': { module: 'corporate', capability: 'read' },
    'corporate.update': { module: 'corporate', capability: 'write_team' },

    'reports.view': { module: 'reports', capability: 'read' },
    'reports.export': { module: 'reports', capability: 'read', sensitive: true },

    'admin.view': { module: 'admin', capability: 'read' },
    'admin.manage_users': { module: 'admin', capability: 'configure', reauth: true },
    'admin.manage_roles': { module: 'admin', capability: 'configure', reauth: true },
    'admin.approve_access_change': { module: 'admin', capability: 'approve', sensitive: true, reauth: true },

    'audit.view': { module: 'audit', capability: 'read' },
  },
};
