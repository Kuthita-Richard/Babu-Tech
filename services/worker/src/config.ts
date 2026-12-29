import { choice, integer, loadConfig, web, type Loaded } from '@co/kernel';

export const spec = {
  NODE_ENV: choice({
    doc: 'Environment',
    values: ['development', 'production', 'test'] as const,
    default: 'development',
  }),
  FRONT_DATABASE_URL: web({
    doc: 'Front database, as the worker login (member of co_front_worker)',
    protocols: ['postgres:', 'postgresql:'],
    example: 'postgres://svc_worker:password@localhost:5432/co_front',
  }),
  MAIN_DATABASE_URL: web({
    doc: 'Main database, as the worker login (member of co_main_worker)',
    protocols: ['postgres:', 'postgresql:'],
    example: 'postgres://svc_worker:password@localhost:5432/co_main',
  }),
  POLL_SECONDS: integer({ doc: 'How often to look for new work', default: 2, min: 1, max: 300 }),
} as const;

export type Config = Loaded<typeof spec>;
export const readConfig = (env: Record<string, string | undefined>): Config => loadConfig(spec, env);
