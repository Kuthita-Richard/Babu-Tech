import { createPool } from '@co/sql';
import { parseTrustProxy } from '@co/web';
import { buildCustomerApi, type WebhookProvider } from './app.ts';
import { AuthService, ConsoleNotifier, type Notifier } from './auth.ts';
import { ConfigError } from '@co/kernel';
import { readConfig } from './config.ts';

let config: ReturnType<typeof readConfig>;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : String(error));
  process.exit(1);
}

// No SMS or email provider exists yet. The console notifier is for development, so a production start without a real one fails on
// purpose, instead of silently sending nothing.
let notifier: Notifier;
if (config.DEV_PRINT_CODES) notifier = new ConsoleNotifier();
else {
  console.error(
    'No notification provider is configured. For development set DEV_PRINT_CODES=true (not allowed in production).',
  );
  process.exit(1);
}

const webhooks: Record<string, WebhookProvider> = {};
// The M-Pesa adapter is added with the payments work, after reading the provider's current callback format. Until then the
// key is accepted by config but no provider is registered, so every callback gets the same 404.
void config.WEBHOOK_MPESA_KEY;

const pool = createPool({ connectionString: config.DATABASE_URL, applicationName: 'customer-api', max: 20 });
const app = await buildCustomerApi({
  pool,
  auth: new AuthService(pool, notifier, {
    pepper: config.AUTH_PEPPER,
    sessionSeconds: config.SESSION_DAYS * 86_400,
    idleSeconds: config.SESSION_IDLE_HOURS * 3600,
  }),
  webhooks,
  trustProxy: parseTrustProxy(config.TRUST_PROXY),
  logger: { level: config.NODE_ENV === 'production' ? 'info' : 'debug' },
});
await app.listen({ host: config.HOST, port: config.PORT });
let stopping = false;
const stop = async () => {
  if (stopping) return; // a second signal must not close the pool twice
  stopping = true;
  await app.close();
  await pool.end();
  console.log('stopped cleanly');
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
