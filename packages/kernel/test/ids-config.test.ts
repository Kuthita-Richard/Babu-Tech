import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  UUID_PATTERN,
  choice,
  describeConfig,
  flag,
  fixedClock,
  integer,
  list,
  loadConfig,
  optional,
  secretBytes,
  secretText,
  text,
  uuidv7,
  web,
} from '../src/index.ts';

describe('uuidv7', () => {
  it('has the right version and variant bits and a valid shape', () => {
    for (let i = 0; i < 200; i++) {
      const id = uuidv7();
      expect(id).toMatch(UUID_PATTERN);
      expect(id[14]).toBe('7');
      expect('89ab').toContain(id[19]);
    }
  });

  it('never goes backwards, even for thousands in one millisecond or when the clock steps back', () => {
    const base = 1_900_000_000_000;
    const ids = [
      ...Array.from({ length: 3000 }, () => uuidv7(base)),
      ...Array.from({ length: 100 }, () => uuidv7(base - 5000)),
      uuidv7(base + 1),
    ];
    const sorted = [...ids].sort();
    expect(ids.slice(0, 3100)).toEqual(sorted.slice(0, 3100));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('carries the time in the first 48 bits', () => {
    const t = 1_950_000_000_123;
    const hex = uuidv7(t).replace(/-/g, '').slice(0, 12);
    expect(parseInt(hex, 16)).toBeGreaterThanOrEqual(t);
    expect(parseInt(hex, 16)).toBeLessThanOrEqual(t + 1);
  });
});

describe('fixed clock', () => {
  it('moves only when told, and hands out copies', () => {
    const clock = fixedClock('2030-01-01T00:00:00Z');
    const a = clock.now();
    a.setFullYear(1999);
    expect(clock.now().getUTCFullYear()).toBe(2030);
    clock.advance(1000);
    expect(clock.now().toISOString()).toBe('2030-01-01T00:00:01.000Z');
  });
});

const spec = {
  DATABASE_URL: web({
    doc: 'Main database',
    protocols: ['postgres:', 'postgresql:'],
    example: 'postgres://user:pass@localhost/main',
  }),
  PORT: integer({ doc: 'HTTP port', default: 4000, min: 1, max: 65535 }),
  PEPPER: secretBytes({ doc: 'Hash key', minBytes: 32 }),
  API_TOKEN: optional(secretText({ doc: 'Token', min: 12 })),
  MODE: choice({ doc: 'Mode', values: ['dev', 'prod'] as const, default: 'dev' }),
  STRICT: flag({ doc: 'Strict mode', default: false }),
  ORIGINS: optional(list({ doc: 'Origins', itemPattern: /^https?:\/\// })),
  NAME: optional(text({ doc: 'Service name', min: 3, max: 10 })),
};
const goodEnv = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  PEPPER: Buffer.alloc(32, 1).toString('base64'),
};

describe('configuration', () => {
  it('loads typed values, applying defaults and leaving optional ones undefined', () => {
    const c = loadConfig(spec, {
      ...goodEnv,
      PORT: '8080',
      STRICT: 'true',
      ORIGINS: 'https://a.com, http://b.com',
    });
    expect(c.PORT).toBe(8080);
    expect(c.STRICT).toBe(true);
    expect(c.MODE).toBe('dev');
    expect(c.ORIGINS).toEqual(['https://a.com', 'http://b.com']);
    expect(c.API_TOKEN).toBeUndefined();
    expect(c.PEPPER.length).toBe(32);
  });

  it('reports every problem at once, not just the first', () => {
    try {
      loadConfig(spec, {
        PORT: '99999',
        PEPPER: 'AAAA',
        MODE: 'staging',
        STRICT: 'yes',
        DATABASE_URL: 'mysql://x',
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const problems = (e as ConfigError).problems.join('\n');
      for (const name of ['PORT', 'PEPPER', 'MODE', 'STRICT', 'DATABASE_URL'])
        expect(problems).toContain(name);
      expect((e as ConfigError).problems).toHaveLength(5);
    }
  });

  it('never echoes a secret, in any failure', () => {
    const secret = 'super-secret-value-123';
    try {
      loadConfig(spec, { ...goodEnv, API_TOKEN: 'short' });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain('short');
    }
    try {
      loadConfig(spec, {
        DATABASE_URL: 'postgres://u:p@h/d',
        PEPPER: Buffer.from(secret).toString('base64'),
      });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain(secret);
      expect((e as Error).message).not.toContain(Buffer.from(secret).toString('base64'));
    }
  });

  it('treats an empty value as missing, and rejects wrong formats and bounds', () => {
    expect(() => loadConfig(spec, { ...goodEnv, DATABASE_URL: '' })).toThrow(/DATABASE_URL is required/);
    expect(() => loadConfig(spec, { ...goodEnv, NAME: 'ab' })).toThrow(/at least 3/);
    expect(() => loadConfig(spec, { ...goodEnv, NAME: 'abcdefghijkl' })).toThrow(/at most 10/);
    expect(() => loadConfig(spec, { ...goodEnv, ORIGINS: 'ftp://x' })).toThrow(/wrong format/);
    expect(() => loadConfig(spec, { ...goodEnv, PORT: '12.5' })).toThrow(/whole number/);
    expect(() => loadConfig(spec, { ...goodEnv, PORT: '0' })).toThrow(/at least 1/);
  });

  it('generates the .env example from the same description, with secrets marked', () => {
    const doc = describeConfig(spec);
    expect(doc).toContain('DATABASE_URL=postgres://user:pass@localhost/main');
    expect(doc).toContain('# Hash key (required, secret)');
    expect(doc).toContain('# PORT=');
    expect(doc).toContain('default: 4000');
    expect(doc).not.toContain('super-secret');
  });
});
