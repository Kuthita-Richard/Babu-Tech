import {
  choice,
  flag,
  integer,
  loadConfig,
  optional,
  secretBytes,
  secretText,
  text,
  web,
  type Loaded,
} from '@co/kernel';

/** Every setting, described once. This also generates .env.example (see scripts/gen-env.mjs), so the two cannot drift apart. */
export const spec = {
  NODE_ENV: choice({
    doc: 'Environment',
    values: ['development', 'production', 'test'] as const,
    default: 'development',
  }),
  HOST: text({ doc: 'Address to listen on', default: '0.0.0.0' }),
  PORT: integer({ doc: 'Port to listen on', default: 4001, min: 1, max: 65535 }),
  DATABASE_URL: web({
    doc: 'Front database, as the customer API login (member of co_front_customer)',
    protocols: ['postgres:', 'postgresql:'],
    example: 'postgres://svc_customer_api:password@localhost:5432/co_front',
  }),
  AUTH_PEPPER: secretBytes({
    doc: 'Key for hashing codes, destinations and browser details. Never reuse across environments',
    minBytes: 32,
  }),
  TRUST_PROXY: optional(
    text({
      doc: 'Addresses or ranges of the proxies allowed to report the client address, comma separated. Never "true"',
      example: '10.0.0.5',
    }),
  ),
  SESSION_DAYS: integer({ doc: 'Longest a sign-in lasts', default: 7, min: 1, max: 30 }),
  SESSION_IDLE_HOURS: integer({
    doc: 'A sign-in ends after this long unused',
    default: 24,
    min: 1,
    max: 168,
  }),
  DEV_PRINT_CODES: flag({
    doc: 'Development only: print sign-in codes to the console. Refused in production',
    default: false,
  }),
  WEBHOOK_MPESA_KEY: optional(
    secretText({
      doc: 'Secret path segment for the M-Pesa callback URL (not signed by the provider: see the payments notes)',
      min: 24,
    }),
  ),
} as const;

export type Config = Loaded<typeof spec>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const config = loadConfig(spec, env);
  if (config.NODE_ENV === 'production' && config.DEV_PRINT_CODES)
    throw new Error('DEV_PRINT_CODES must not be set in production.');
  return config;
}
