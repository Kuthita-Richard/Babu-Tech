import { choice, integer, list, loadConfig, optional, text, web, type Loaded } from '@co/kernel';

export const spec = {
  NODE_ENV: choice({
    doc: 'Environment',
    values: ['development', 'production', 'test'] as const,
    default: 'development',
  }),
  HOST: text({
    doc: 'Address to listen on. The back office should only be reachable through the gateway',
    default: '127.0.0.1',
  }),
  PORT: integer({ doc: 'Port to listen on', default: 4002, min: 1, max: 65535 }),
  MAIN_DATABASE_URL: web({
    doc: 'Main database, as the office login (member of co_main_office)',
    protocols: ['postgres:', 'postgresql:'],
    example: 'postgres://svc_office:password@localhost:5432/co_main',
  }),
  AUDIT_DATABASE_URL: web({
    doc: 'Audit database, as the audit writer login (member of co_audit_writer)',
    protocols: ['postgres:', 'postgresql:'],
    example: 'postgres://svc_audit_writer:password@localhost:5432/co_audit',
  }),
  GATEWAY_ISSUER: web({
    doc: 'The gateway team address that issues identity tokens',
    protocols: ['https:'],
    example: 'https://yourteam.cloudflareaccess.com',
  }),
  GATEWAY_AUDIENCE: text({
    doc: 'The gateway application tag (audience) tokens must be minted for',
    min: 20,
    example: 'replace-with-the-application-audience-tag',
  }),
  GATEWAY_JWKS_URL: optional(
    web({
      doc: 'Where the gateway publishes its signing keys. Defaults to <issuer>/cdn-cgi/access/certs',
      protocols: ['https:', 'http:'],
    }),
  ),
  OFFICE_ORIGINS: list({
    doc: 'Exact origins of the office pages, comma separated. State-changing requests from anywhere else are refused',
    itemPattern: /^https?:\/\/[^/]+$/,
    example: 'https://office.example.com',
  }),
  TRUST_PROXY: optional(
    text({
      doc: 'Addresses or ranges of the proxies allowed to report the client address, comma separated. Never "true"',
      example: '10.0.0.5',
    }),
  ),
  SESSION_IDLE_MINUTES: integer({
    doc: 'A session ends after this long unused',
    default: 15,
    min: 1,
    max: 240,
  }),
  SESSION_ABSOLUTE_HOURS: integer({
    doc: 'A session ends this long after it opened, whatever happens',
    default: 8,
    min: 1,
    max: 24,
  }),
  REAUTH_WINDOW_MINUTES: integer({
    doc: 'How recent a gateway sign-in must be for money movement and access changes',
    default: 5,
    min: 1,
    max: 30,
  }),
} as const;

export type Config = Loaded<typeof spec>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const config = loadConfig(spec, env);
  if (config.NODE_ENV === 'production' && config.OFFICE_ORIGINS.some((o) => !o.startsWith('https://')))
    throw new Error('OFFICE_ORIGINS must all be https:// in production.');
  // Signing keys fetched over plain HTTP could be swapped on the way, and then anyone could be any member of staff.
  if (config.NODE_ENV === 'production' && config.GATEWAY_JWKS_URL?.startsWith('http://'))
    throw new Error('GATEWAY_JWKS_URL must be https:// in production.');
  return config;
}
