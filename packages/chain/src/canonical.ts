/**
 * One exact byte sequence for any value, so two machines always hash the same record the same way.
 *  - object keys are sorted; no spaces
 *  - bigint, Date and bytes carry a type tag, so the string "5" and the number 5n can never produce the same bytes
 *  - things with no single meaning (undefined, NaN, Infinity, cycles, class instances) are refused, not guessed at
 *  - a plain object may not use the key "$", which is reserved for the tags, so data cannot imitate a tag
 */
export class CanonicalError extends Error {}

export function canonical(value: unknown): string {
  return encode(value, new Set());
}

function encode(value: unknown, seen: Set<object>): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new CanonicalError('numbers must be finite');
      return Object.is(value, -0) ? '0' : JSON.stringify(value);
    case 'bigint':
      return `{"$":"bigint","v":"${value.toString()}"}`;
    case 'undefined':
      throw new CanonicalError('undefined has no canonical form; use null or leave the key out');
    case 'object':
      break;
    default:
      throw new CanonicalError(`${typeof value} cannot be hashed`);
  }
  const obj = value as object;
  if (seen.has(obj)) throw new CanonicalError('cycles cannot be hashed');
  if (obj instanceof Date) {
    if (Number.isNaN(obj.getTime())) throw new CanonicalError('invalid date');
    return `{"$":"date","v":"${obj.toISOString()}"}`;
  }
  if (obj instanceof Uint8Array) return `{"$":"bytes","v":"${Buffer.from(obj).toString('hex')}"}`;
  seen.add(obj);
  try {
    if (Array.isArray(obj)) return `[${obj.map((item) => encode(item, seen)).join(',')}]`;
    const proto = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null)
      throw new CanonicalError('only plain objects can be hashed');
    const keys = Object.keys(obj).sort();
    if (keys.includes('$')) throw new CanonicalError('the key "$" is reserved');
    return `{${keys.map((k) => `${JSON.stringify(k)}:${encode((obj as Record<string, unknown>)[k], seen)}`).join(',')}}`;
  } finally {
    seen.delete(obj);
  }
}
