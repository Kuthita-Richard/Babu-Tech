import { PolicyDirectory } from '@co/access';
import { createGatewayVerifier, remoteKeys } from '@co/gateway';
import { ConfigError } from '@co/kernel';
import { createPool } from '@co/sql';
import { StaffSessions } from '@co/staff';
import { parseTrustProxy } from '@co/web';
import { buildOfficeApi } from './app.ts';
import { databaseAudit } from './audit.ts';
import { readConfig } from './config.ts';

let config: ReturnType<typeof readConfig>;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : String(error));
  process.exit(1);
}

const main = createPool({
  connectionString: config.MAIN_DATABASE_URL,
  applicationName: 'office-api',
  max: 20,
});
const auditPool = createPool({
  connectionString: config.AUDIT_DATABASE_URL,
  applicationName: 'office-api-audit',
  max: 5,
});

const app = await buildOfficeApi({
  main,
  staff: new StaffSessions(main, {
    idleSeconds: config.SESSION_IDLE_MINUTES * 60,
    absoluteSeconds: config.SESSION_ABSOLUTE_HOURS * 3600,
    reauthWindowSeconds: config.REAUTH_WINDOW_MINUTES * 60,
  }),
  verifyGateway: createGatewayVerifier({
    issuer: config.GATEWAY_ISSUER,
    audience: config.GATEWAY_AUDIENCE,
    keys: remoteKeys(config.GATEWAY_ISSUER, config.GATEWAY_JWKS_URL),
  }),
  directory: new PolicyDirectory(main),
  audit: databaseAudit(auditPool),
  production: config.NODE_ENV === 'production',
  allowedOrigins: config.OFFICE_ORIGINS,
  trustProxy: parseTrustProxy(config.TRUST_PROXY),
  logger: { level: config.NODE_ENV === 'production' ? 'info' : 'debug' },
});
await app.listen({ host: config.HOST, port: config.PORT });
let stopping = false;
const stop = async () => {
  if (stopping) return; // a second signal must not close the pools twice
  stopping = true;
  await app.close();
  await Promise.all([main.end(), auditPool.end()]);
  console.log('stopped cleanly');
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
