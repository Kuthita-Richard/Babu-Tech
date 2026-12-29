import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConfigError, describeConfig } from '@co/kernel';
import { readConfig, spec } from '../src/config.ts';

const good = {
  DATABASE_URL: 'postgres://svc:pw@localhost:5432/co_front',
  AUTH_PEPPER: Buffer.alloc(32, 7).toString('base64'),
};

describe('service configuration', () => {
  it('loads with defaults and typed values', () => {
    const c = readConfig(good);
    expect(c).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4001,
      SESSION_DAYS: 7,
      SESSION_IDLE_HOURS: 24,
      DEV_PRINT_CODES: false,
    });
    expect(c.AUTH_PEPPER.length).toBe(32);
    expect(c.TRUST_PROXY).toBeUndefined();
  });

  it('names every problem and never prints a secret', () => {
    const secret = 'super-secret-pepper-value';
    try {
      readConfig({
        DATABASE_URL: 'mysql://nope',
        AUTH_PEPPER: Buffer.from(secret).toString('base64'),
        PORT: '70000',
        SESSION_DAYS: '90',
        NODE_ENV: 'staging',
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as Error).message;
      for (const name of ['DATABASE_URL', 'AUTH_PEPPER', 'PORT', 'SESSION_DAYS', 'NODE_ENV'])
        expect(msg).toContain(name);
      expect(msg).not.toContain(secret);
      expect(msg).not.toContain(Buffer.from(secret).toString('base64'));
    }
  });

  it('refuses development settings in production', () => {
    expect(() => readConfig({ ...good, NODE_ENV: 'production', DEV_PRINT_CODES: 'true' })).toThrow(
      /DEV_PRINT_CODES/,
    );
    expect(readConfig({ ...good, NODE_ENV: 'production' }).NODE_ENV).toBe('production');
  });

  it('refuses a short pepper and a short webhook key', () => {
    expect(() => readConfig({ ...good, AUTH_PEPPER: Buffer.alloc(16).toString('base64') })).toThrow(
      /AUTH_PEPPER/,
    );
    expect(() => readConfig({ ...good, WEBHOOK_MPESA_KEY: 'short' })).toThrow(/WEBHOOK_MPESA_KEY/);
  });

  it('the checked-in .env.example is exactly what the description generates, and contains every setting', () => {
    const file = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    expect(file).toBe(`# Generated from src/config.ts. Do not edit by hand.\n\n${describeConfig(spec)}\n`);
    for (const name of Object.keys(spec)) expect(file).toContain(name);
    expect(file).toContain('AUTH_PEPPER=generate with: openssl rand -base64 32'); // a how-to, never a real key
  });
});
