import { ConfigError } from '@co/kernel';
import { createPool } from '@co/sql';
import { readConfig } from './config.ts';
import { runImporter } from './importer.ts';
import { syncCatalogue } from './catalogue.ts';
import { runProjector } from './projector.ts';

let config: ReturnType<typeof readConfig>;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : String(error));
  process.exit(1);
}

const front = createPool({
  connectionString: config.FRONT_DATABASE_URL,
  applicationName: 'worker-front',
  max: 5,
});
const main = createPool({
  connectionString: config.MAIN_DATABASE_URL,
  applicationName: 'worker-main',
  max: 5,
});
const log = (message: string, fields: Record<string, unknown> = {}) =>
  process.stdout.write(`${JSON.stringify({ level: 'info', message, ...fields })}\n`);

let stopping = false;
const stop = () => {
  stopping = true;
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

// Several copies may run at once: every step is idempotent, so they cannot do harm, only share the work.
while (!stopping) {
  try {
    const imported = await runImporter({ front, main, log });
    const projected = await runProjector({ front, main, log });
    await syncCatalogue({ front, main });
    if (
      imported.imported +
        imported.rejected +
        imported.failed.length +
        projected.processed +
        projected.failed >
      0
    )
      log('pass', { imported, projected });
  } catch (error) {
    log('pass failed', { code: (error as { code?: string }).code, kind: (error as Error).name });
  }
  for (let i = 0; i < config.POLL_SECONDS * 10 && !stopping; i++)
    await new Promise((r) => setTimeout(r, 100));
}
await Promise.all([front.end(), main.end()]);
