/**
 * Settings come from the environment and are described once, as data. That one description does four jobs:
 * it reads and checks the values, reports every problem together (not just the first), documents each setting,
 * and generates the .env example file, so the three can never disagree.
 */

export interface Field<T> {
  readonly doc: string;
  /** Hidden from every message. Secrets are never echoed back, even in an error. */
  readonly secret: boolean;
  readonly required: boolean;
  readonly example: string;
  readonly parse: (raw: string) => T;
  readonly fallback?: T;
}

export class ConfigError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.problems = problems;
  }
}

class Invalid extends Error {}
const bad = (message: string): never => {
  throw new Invalid(message);
};

interface Common<T> {
  doc: string;
  example?: string;
  default?: T;
}

const make = <T>(opts: Common<T>, parse: (raw: string) => T, secret = false, example = ''): Field<T> => ({
  doc: opts.doc,
  secret,
  required: opts.default === undefined,
  example: opts.example ?? example,
  parse,
  ...(opts.default !== undefined ? { fallback: opts.default } : {}),
});

export const text = (opts: Common<string> & { min?: number; max?: number; pattern?: RegExp }) =>
  make(opts, (raw) => {
    if (raw.length < (opts.min ?? 1)) return bad(`must be at least ${opts.min ?? 1} characters`);
    if (opts.max !== undefined && raw.length > opts.max) return bad(`must be at most ${opts.max} characters`);
    if (opts.pattern && !opts.pattern.test(raw)) return bad('has the wrong format');
    return raw;
  });

export const integer = (opts: Common<number> & { min?: number; max?: number }) =>
  make(opts, (raw) => {
    if (!/^-?\d+$/.test(raw)) return bad('must be a whole number');
    const n = Number(raw);
    if (!Number.isSafeInteger(n)) return bad('is too large');
    if (opts.min !== undefined && n < opts.min) return bad(`must be at least ${opts.min}`);
    if (opts.max !== undefined && n > opts.max) return bad(`must be at most ${opts.max}`);
    return n;
  });

export const flag = (opts: Common<boolean>) =>
  make(opts, (raw) => {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return bad('must be "true" or "false"');
  });

export const choice = <const V extends string>(opts: Common<V> & { values: readonly V[] }) =>
  make<V>(
    opts,
    (raw) => (opts.values.includes(raw as V) ? (raw as V) : bad(`must be one of: ${opts.values.join(', ')}`)),
    false,
    opts.values[0],
  );

export const web = (opts: Common<string> & { protocols?: readonly string[] }) =>
  make(opts, (raw) => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return bad('must be a full address such as https://example.com');
    }
    const allowed = opts.protocols ?? ['http:', 'https:'];
    return allowed.includes(url.protocol)
      ? raw.replace(/\/$/, '')
      : bad(`must start with ${allowed.join(' or ')}`);
  });

export const list = (opts: Common<string[]> & { itemPattern?: RegExp }) =>
  make(opts, (raw) => {
    const items = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (opts.itemPattern && items.some((i) => !opts.itemPattern?.test(i)))
      return bad('has an entry in the wrong format');
    return items;
  });

/** Random key material, base64 encoded. Checked for length in bytes, and never printed. */
export const secretBytes = (opts: Common<Buffer> & { minBytes: number }) =>
  make(
    opts,
    (raw) => {
      const bytes = Buffer.from(raw, 'base64');
      return bytes.length >= opts.minBytes
        ? bytes
        : bad(`must decode to at least ${opts.minBytes} bytes of base64`);
    },
    true,
    'generate with: openssl rand -base64 32',
  );

export const secretText = (opts: Common<string> & { min?: number }) =>
  make(
    opts,
    (raw) => (raw.length >= (opts.min ?? 8) ? raw : bad(`must be at least ${opts.min ?? 8} characters`)),
    true,
    'replace-me',
  );

/** Marks a setting as not needed: it loads as undefined when absent, and its type says so. */
export const optional = <T>(field: Field<T>): Field<T | undefined> => ({ ...field, required: false });

export type Spec = Record<string, Field<unknown>>;
export type Loaded<S extends Spec> = { [K in keyof S]: S[K] extends Field<infer T> ? T : never };

/** Reads the environment against the description. Every problem is reported at once. */
export function loadConfig<S extends Spec>(spec: S, env: Record<string, string | undefined>): Loaded<S> {
  const problems: string[] = [];
  const out: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(spec)) {
    const raw = env[name];
    if (raw === undefined || raw === '') {
      if (field.fallback !== undefined) out[name] = field.fallback;
      else if (field.required) problems.push(`${name} is required: ${field.doc}`);
      else out[name] = undefined;
      continue;
    }
    try {
      out[name] = field.parse(raw);
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      problems.push(`${name} ${error.message}${field.secret ? '' : ` (got "${raw.slice(0, 40)}")`}`);
    }
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return out as Loaded<S>;
}

/** The .env example, produced from the same description. */
export function describeConfig(spec: Spec): string {
  return Object.entries(spec)
    .map(([name, f]) => {
      const note = f.required
        ? 'required'
        : f.fallback !== undefined
          ? `default: ${String(f.fallback)}`
          : 'optional';
      return `# ${f.doc} (${note}${f.secret ? ', secret' : ''})\n${f.required ? '' : '# '}${name}=${f.example}`;
    })
    .join('\n\n');
}
