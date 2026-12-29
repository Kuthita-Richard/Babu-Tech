import { writeFileSync } from 'node:fs';
import { describeConfig } from '@co/kernel';
import { spec } from '../src/config.ts';

writeFileSync(
  new URL('../.env.example', import.meta.url),
  `# Generated from src/config.ts. Do not edit by hand.\n\n${describeConfig(spec)}\n`,
);
console.log('wrote .env.example');
