import { isCurrent, type Context } from './decide.ts';
import type { Subject } from './model.ts';

export const MASK = '[hidden]';

/** True when any current role of the person carries the field group. */
export function canViewFieldGroup(subject: Subject, group: string, ctx: Context): boolean {
  if (!subject.active) return false;
  return subject.assignments.some((a) => {
    if (!isCurrent(a, ctx.now)) return false;
    const role = Object.hasOwn(ctx.roles, a.roleId) ? ctx.roles[a.roleId] : undefined;
    return role?.fieldGroups.includes(group) ?? false;
  });
}

/**
 * Returns a copy with every field of every group the person may not see replaced by a marker. It masks by field name
 * across the whole record, including nested objects and lists, so a sensitive value cannot slip out one level down.
 */
export function maskRecord<T>(record: T, subject: Subject, ctx: Context): T {
  const hidden = new Set<string>();
  for (const [group, fields] of Object.entries(ctx.catalog.fieldGroups)) {
    if (!canViewFieldGroup(subject, group, ctx)) for (const f of fields) hidden.add(f);
  }
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof Uint8Array)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hidden.has(k) ? MASK : walk(v)]));
    }
    return value;
  };
  return walk(record) as T;
}
