import { CURRENCY_DECIMALS, type CurrencyCode, MoneyError, parseMoney } from '@co/kernel';

/**
 * A form is data: its fields, their kinds and limits. One description validates input on the server, and can be sent to a screen
 * to draw the form, so the two can never disagree. Validation never echoes a submitted value back (an error says where and why only).
 */
export type FieldDef = (
  | { kind: 'text'; min?: number; max?: number; pattern?: string }
  | { kind: 'integer'; min?: number; max?: number }
  | { kind: 'money'; currency: CurrencyCode; min?: string; max?: string }
  | { kind: 'choice'; options: readonly string[] }
  | { kind: 'date' }
  | { kind: 'datetime' }
  | { kind: 'uuid' }
  | { kind: 'email' }
  | { kind: 'phone' }
  | { kind: 'boolean' }
) & { label: string; required?: boolean; help?: string };

export type Rule = { kind: 'after'; field: string; than: string };

export interface Form {
  id: string;
  version: number;
  title: string;
  fields: Readonly<Record<string, FieldDef>>;
  rules?: readonly Rule[];
}

export type FormError = {
  path: string;
  code:
    | 'required'
    | 'unknown_field'
    | 'wrong_type'
    | 'too_short'
    | 'too_long'
    | 'too_small'
    | 'too_large'
    | 'bad_format'
    | 'not_an_option'
    | 'bad_range'
    | 'not_object';
};
export type FormResult =
  { ok: true; value: Record<string, string | number | boolean> } | { ok: false; errors: FormError[] };

const MAX_STRING = 20_000;

/** One place decides what an email or phone number looks like, so sign-in and forms always agree. Null means not valid. */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/.test(email) ? email : null;
}
export function normalizePhone(raw: string): string | null {
  const phone = raw.replace(/[\s\-().]/g, '');
  return /^\+[1-9][0-9]{7,14}$/.test(phone) ? phone : null;
}

function realDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function checkField(
  def: FieldDef,
  raw: unknown,
): { value: string | number | boolean } | { code: FormError['code'] } {
  switch (def.kind) {
    case 'boolean':
      return typeof raw === 'boolean' ? { value: raw } : { code: 'wrong_type' };
    case 'integer': {
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) return { code: 'wrong_type' };
      if (def.min !== undefined && raw < def.min) return { code: 'too_small' };
      if (def.max !== undefined && raw > def.max) return { code: 'too_large' };
      return { value: raw };
    }
    default:
      break;
  }
  if (typeof raw !== 'string') return { code: 'wrong_type' };
  if (raw.length > MAX_STRING) return { code: 'too_long' };
  switch (def.kind) {
    case 'text': {
      const text = raw.trim();
      if (text.length < (def.min ?? 1)) return { code: 'too_short' };
      if (text.length > (def.max ?? 500)) return { code: 'too_long' };
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return { code: 'bad_format' };
      if (def.pattern && !new RegExp(def.pattern).test(text)) return { code: 'bad_format' };
      return { value: text };
    }
    case 'choice':
      return def.options.includes(raw) ? { value: raw } : { code: 'not_an_option' };
    case 'date':
      return realDate(raw) ? { value: raw } : { code: 'bad_format' };
    case 'datetime': {
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(raw))
        return { code: 'bad_format' };
      const t = new Date(raw);
      return Number.isNaN(t.getTime()) || !realDate(raw.slice(0, 10))
        ? { code: 'bad_format' }
        : { value: t.toISOString() };
    }
    case 'uuid':
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(raw)
        ? { value: raw }
        : { code: 'bad_format' };
    case 'email': {
      const email = normalizeEmail(raw);
      return email ? { value: email } : { code: 'bad_format' };
    }
    case 'phone': {
      const phone = normalizePhone(raw);
      return phone ? { value: phone } : { code: 'bad_format' };
    }
    case 'money': {
      try {
        const m = parseMoney(raw, def.currency);
        if (m.minor < 0n) return { code: 'too_small' };
        if (def.min !== undefined && m.minor < parseMoney(def.min, def.currency).minor)
          return { code: 'too_small' };
        if (def.max !== undefined && m.minor > parseMoney(def.max, def.currency).minor)
          return { code: 'too_large' };
        const decimals = CURRENCY_DECIMALS[def.currency];
        const whole = (m.minor / 10n ** BigInt(decimals)).toString();
        const frac =
          decimals > 0 ? `.${(m.minor % 10n ** BigInt(decimals)).toString().padStart(decimals, '0')}` : '';
        return { value: whole + frac }; // normalised, e.g. "5000" becomes "5000.00"
      } catch (error) {
        if (error instanceof MoneyError) return { code: 'bad_format' };
        throw error;
      }
    }
    default:
      return { code: 'wrong_type' };
  }
}

/**
 * Checks input against a form. `partial` is for drafts: required fields may be missing, but anything present must still be valid.
 * Fields the form does not define are refused, including `__proto__` and `constructor`, so nothing unexpected is ever stored.
 */
export function validate(form: Form, input: unknown, options: { partial?: boolean } = {}): FormResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input))
    return { ok: false, errors: [{ path: '', code: 'not_object' }] };
  const errors: FormError[] = [];
  const value: Record<string, string | number | boolean> = {};
  const given = input as Record<string, unknown>;
  const names = Object.keys(given);
  for (const name of names)
    if (!Object.hasOwn(form.fields, name)) errors.push({ path: name, code: 'unknown_field' });
  for (const [name, def] of Object.entries(form.fields)) {
    const present =
      Object.hasOwn(given, name) && given[name] !== undefined && given[name] !== null && given[name] !== '';
    if (!present) {
      if (def.required && !options.partial) errors.push({ path: name, code: 'required' });
      continue;
    }
    const result = checkField(def, given[name]);
    if ('code' in result) errors.push({ path: name, code: result.code });
    else value[name] = result.value;
  }
  for (const rule of form.rules ?? []) {
    const a = value[rule.field];
    const b = value[rule.than];
    if (typeof a === 'string' && typeof b === 'string' && !(a > b))
      errors.push({ path: rule.field, code: 'bad_range' });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

/** What a screen needs to draw the form. Contains no logic, so it can be sent as JSON. */
export function describe(form: Form) {
  return {
    id: form.id,
    version: form.version,
    title: form.title,
    fields: Object.entries(form.fields).map(([name, def]) => ({ name, ...def })),
    rules: form.rules ?? [],
  };
}

export { FORMS, isLine, type LineId } from './lines.ts';
