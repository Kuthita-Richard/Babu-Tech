import type { Catalog, Role, SodRule } from './model.ts';

/** Pairs of roles in `held` that the rules say nobody may hold together. */
export function findConflicts(held: readonly string[], rules: readonly SodRule[]): SodRule[] {
  const set = new Set(held);
  return rules.filter((r) => set.has(r.roleA) && set.has(r.roleB));
}

/** What would be refused if `candidate` were added to the roles a person already holds. */
export const conflictsIfAssigned = (
  held: readonly string[],
  candidate: string,
  rules: readonly SodRule[],
): SodRule[] => findConflicts([...held, candidate], rules);

/**
 * Maker-checker: the person who prepared something cannot be the person who approves it, and the approver needs
 * approve-level authority themselves (checked separately with decide()).
 */
export const isDistinctChecker = (makerId: string, checkerId: string): boolean => makerId !== checkerId;

/** Checks a set of roles against the catalog, so a typo in an administrator's edit is found before it is saved. */
export function validateRoles(roles: readonly Role[], catalog: Catalog): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const role of roles) {
    if (ids.has(role.id)) problems.push(`role id ${role.id} is used twice`);
    ids.add(role.id);
    for (const [module, level] of Object.entries(role.levels)) {
      if (!catalog.modules.includes(module)) problems.push(`${role.name}: unknown module ${module}`);
      if (!['none', 'viewer', 'officer_own', 'officer_team', 'manager', 'admin'].includes(level))
        problems.push(`${role.name}: unknown level ${level} for ${module}`);
    }
    for (const g of role.grants)
      if (!Object.hasOwn(catalog.actions, g)) problems.push(`${role.name}: grants unknown action ${g}`);
    for (const [a, limit] of Object.entries(role.limits)) {
      if (!Object.hasOwn(catalog.actions, a)) problems.push(`${role.name}: limit on unknown action ${a}`);
      if (limit < 0n) problems.push(`${role.name}: negative limit on ${a}`);
    }
    for (const g of role.fieldGroups)
      if (!Object.hasOwn(catalog.fieldGroups, g)) problems.push(`${role.name}: unknown field group ${g}`);
    for (const m of Object.keys(role.recordRules))
      if (!catalog.modules.includes(m)) problems.push(`${role.name}: record rule for unknown module ${m}`);
  }
  return problems;
}

/** Rejects a catalog that contradicts itself: an action naming a missing module, or an id that does not start with its module. */
export function validateCatalog(catalog: Catalog): string[] {
  const problems: string[] = [];
  for (const [id, def] of Object.entries(catalog.actions)) {
    if (!catalog.modules.includes(def.module)) problems.push(`${id}: unknown module ${def.module}`);
    if (!id.startsWith(`${def.module}.`)) problems.push(`${id}: id must start with "${def.module}."`);
    if (def.fieldGroup && !Object.hasOwn(catalog.fieldGroups, def.fieldGroup))
      problems.push(`${id}: unknown field group ${def.fieldGroup}`);
    if (def.limited && def.capability !== 'approve')
      problems.push(`${id}: only approve actions carry an amount limit`);
  }
  return problems;
}
