import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const app = join(import.meta.dirname, '..');

it('builds as static files, and advertises no loans unless the licence is recorded', () => {
  const build = (extra: Record<string, string>) => {
    execFileSync(process.execPath, [join(app, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], {
      cwd: app,
      stdio: 'ignore',
      env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production', ...extra },
    });
    return readFileSync(join(app, 'out', 'index.html'), 'utf8');
  };
  expect(build({ LOANS_LICENSED: 'true' })).toContain('/new/loan');
  const page = build({});
  expect(page).toContain('Request a car');
  expect(page).not.toMatch(/loan/i);
}, 120_000);
