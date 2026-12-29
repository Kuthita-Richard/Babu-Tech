import {
  LEVEL_CAPABILITIES,
  LEVEL_REACH,
  type ActionDef,
  type Assignment,
  type Catalog,
  type RecordRule,
  type Resource,
  type Role,
  type Subject,
} from './model.ts';

/** The layer that said no, ordered from outermost to innermost. A deeper layer means the request got further. */
export const LAYERS = [
  'subject',
  'action',
  'module',
  'capability',
  'grant',
  'scope',
  'ownership',
  'record_rule',
  'limit',
] as const;
export type Layer = (typeof LAYERS)[number];

export interface Step {
  roleId: string;
  allowed: boolean;
  layer: Layer | 'allowed';
  reason: string;
}

export interface Decision {
  allowed: boolean;
  layer: Layer | 'allowed';
  reason: string;
  /** One line per role the person holds, so a refusal can be explained and debugged. */
  trace: readonly Step[];
}

export interface Context {
  catalog: Catalog;
  roles: Readonly<Record<string, Role>>;
  now: Date;
}

const deny = (layer: Layer, reason: string, trace: readonly Step[] = []): Decision => ({
  allowed: false,
  layer,
  reason,
  trace,
});
const depth = (layer: Layer | 'allowed') => (layer === 'allowed' ? LAYERS.length : LAYERS.indexOf(layer));

export const isCurrent = (a: Assignment, now: Date): boolean =>
  (a.validFrom === undefined || a.validFrom <= now) && (a.validTo === undefined || now < a.validTo);

function ruleFails(rule: RecordRule, resource: Resource): string | null {
  switch (rule.kind) {
    case 'status_in':
      return resource.status !== undefined && rule.statuses.includes(resource.status)
        ? null
        : 'status is outside this role';
    case 'line_in':
      return resource.line !== undefined && rule.lines.includes(resource.line)
        ? null
        : 'business line is outside this role';
    case 'amount_at_most':
      return resource.amountMinor !== undefined && resource.amountMinor <= rule.maxMinor
        ? null
        : 'amount is above what this role may see';
  }
}

function evaluate(
  subject: Subject,
  assignment: Assignment,
  role: Role,
  def: ActionDef,
  resource: Resource | undefined,
  actionId: string,
  coarse: boolean,
): Step {
  const step = (layer: Layer | 'allowed', reason: string): Step => ({
    roleId: role.id,
    allowed: layer === 'allowed',
    layer,
    reason,
  });
  const level = role.levels[def.module] ?? 'none';
  if (level === 'none') return step('module', `no access to ${def.module}`);
  if (!LEVEL_CAPABILITIES[level].includes(def.capability))
    return step('capability', `${level} cannot ${def.capability}`);
  if (def.sensitive && !role.grants.includes(actionId)) return step('grant', `${actionId} is not granted`);
  if (coarse) return step('allowed', 'allowed at module level');

  if (resource) {
    const { branchId, line } = assignment.scope;
    if (branchId !== undefined && resource.branchId !== branchId)
      return step('scope', 'record is outside the assigned branch');
    if (line !== undefined && resource.line !== line)
      return step('scope', 'record is outside the assigned business line');
    if (LEVEL_REACH[level] === 'own' && !def.creates) {
      const mine = resource.ownerId === subject.id || resource.assigneeId === subject.id;
      if (!mine) return step('ownership', 'level only reaches own or assigned records');
    }
    for (const rule of role.recordRules[def.module] ?? []) {
      const failed = ruleFails(rule, resource);
      if (failed) return step('record_rule', failed);
    }
  }
  if (def.limited) {
    const limit = role.limits[actionId];
    if (limit === undefined) return step('limit', 'no limit is set for this role, which means not allowed');
    if (resource?.amountMinor === undefined) return step('limit', 'an amount is required to check the limit');
    if (resource.amountMinor > limit) return step('limit', "amount is above this role's limit");
  }
  return step('allowed', 'allowed');
}

/**
 * The coarse question: could this person EVER do this action? Checks the person, module level, capability and named grant, and
 * nothing about a particular record. Routes use it to refuse early and to tell a screen what to show; the record-level question
 * (scope, ownership, limits) is still asked with `decide` once the record is known.
 */
export const permits = (subject: Subject, actionId: string, ctx: Context): Decision =>
  decide(subject, actionId, undefined, ctx, { coarse: true });

/**
 * Every check runs here, on the server, in order: person, action, module, capability, named grant, scope, ownership,
 * record rules, amount limit. Allowed if ANY current assignment passes all of them; otherwise the refusal names the
 * furthest layer reached and the trace lists each role.
 */
export function decide(
  subject: Subject,
  actionId: string,
  resource: Resource | undefined,
  ctx: Context,
  options: { coarse?: boolean } = {},
): Decision {
  if (!subject.active) return deny('subject', 'the account is not active');
  if (!Object.hasOwn(ctx.catalog.actions, actionId)) return deny('action', `unknown action ${actionId}`);
  const def = ctx.catalog.actions[actionId] as ActionDef;
  const current = subject.assignments.filter((a) => isCurrent(a, ctx.now));
  if (current.length === 0) return deny('module', 'no current role');

  const trace: Step[] = [];
  for (const assignment of current) {
    const role = Object.hasOwn(ctx.roles, assignment.roleId) ? ctx.roles[assignment.roleId] : undefined;
    if (!role) {
      trace.push({ roleId: assignment.roleId, allowed: false, layer: 'module', reason: 'unknown role' });
      continue;
    }
    const step = evaluate(subject, assignment, role, def, resource, actionId, options.coarse === true);
    trace.push(step);
    if (step.allowed) return { allowed: true, layer: 'allowed', reason: 'allowed', trace };
  }
  const furthest = trace.reduce((best, s) => (depth(s.layer) > depth(best.layer) ? s : best));
  return { allowed: false, layer: furthest.layer, reason: furthest.reason, trace };
}
