/**
 * The permission model as data. Nothing here knows about a particular company: roles, limits and conflicts are
 * rows an administrator edits, and the actions are the ones the code actually implements (see catalog.ts).
 */

/** What a person can do inside a module is set by their level there. */
export type Capability = 'read' | 'write_own' | 'write_team' | 'approve' | 'configure';
export type LevelId = 'none' | 'viewer' | 'officer_own' | 'officer_team' | 'manager' | 'admin';

/** Which capabilities each level carries. Admin configures a module but does not approve business transactions. */
export const LEVEL_CAPABILITIES: Readonly<Record<LevelId, readonly Capability[]>> = {
  none: [],
  viewer: ['read'],
  officer_own: ['read', 'write_own'],
  officer_team: ['read', 'write_own', 'write_team'],
  manager: ['read', 'write_own', 'write_team', 'approve'],
  admin: ['read', 'configure'],
};

/** How far a level can see and edit: only records the person owns or is assigned, or everything within their scope. */
export const LEVEL_REACH: Readonly<Record<LevelId, 'none' | 'own' | 'scope'>> = {
  none: 'none',
  viewer: 'scope',
  officer_own: 'own',
  officer_team: 'scope',
  manager: 'scope',
  admin: 'scope',
};

export const LEVEL_IDS = Object.keys(LEVEL_CAPABILITIES) as LevelId[];

export interface ActionDef {
  module: string;
  capability: Capability;
  /** Needs the action to be named in the role, on top of the module level. For exports, KYC, refunds, disbursement. */
  sensitive?: boolean;
  /** Creating a new record: there is no owner yet, so ownership is not checked. */
  creates?: boolean;
  /** An amount limit applies. A role with no limit set for it is refused: no limit never means unlimited. */
  limited?: boolean;
  /** Reading this reveals a masked field group. */
  fieldGroup?: string;
  /** Needs the person to have proved themselves at the gateway recently, on top of everything else. For money movement and access changes. */
  reauth?: boolean;
}

export interface Catalog {
  modules: readonly string[];
  actions: Readonly<Record<string, ActionDef>>;
  /** Field groups: which fields are hidden unless the role carries the group. */
  fieldGroups: Readonly<Record<string, readonly string[]>>;
}

export type RecordRule =
  | { kind: 'status_in'; statuses: readonly string[] }
  | { kind: 'line_in'; lines: readonly string[] }
  | { kind: 'amount_at_most'; maxMinor: bigint };

export interface Role {
  id: string;
  name: string;
  levels: Readonly<Record<string, LevelId>>;
  /** Named sensitive actions this role may perform. */
  grants: readonly string[];
  /** Largest amount (minor units) per action. */
  limits: Readonly<Record<string, bigint>>;
  fieldGroups: readonly string[];
  /** Extra row filters per module, all of which must pass. */
  recordRules: Readonly<Record<string, readonly RecordRule[]>>;
}

export interface Assignment {
  roleId: string;
  scope: { branchId?: string; line?: string };
  validFrom?: Date;
  validTo?: Date;
}

export interface Subject {
  id: string;
  active: boolean;
  assignments: readonly Assignment[];
}

/** The facts about the record being touched. Missing facts that a rule needs make the rule fail, never pass. */
export interface Resource {
  ownerId?: string;
  assigneeId?: string;
  branchId?: string;
  line?: string;
  status?: string;
  amountMinor?: bigint;
}

export interface SodRule {
  roleA: string;
  roleB: string;
  why: string;
}
