// Creates the next numbered log entry from the template: pnpm log "short name"
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../docs/log/', import.meta.url).pathname;
const name = process.argv.slice(2).join(' ').trim();
if (!name) {
  console.error('Give the entry a short name: pnpm log "customer api"');
  process.exit(2);
}
const slug = name
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '');
const last =
  readdirSync(dir)
    .filter((f) => /^\d{4}-.*\.md$/.test(f))
    .map((f) => Number(f.slice(0, 4)))
    .sort((a, b) => b - a)[0] ?? 0;
const number = String(last + 1).padStart(4, '0');
const body = readFileSync(join(dir, 'TEMPLATE.md'), 'utf8').replace('# NNNN: Title', `# ${number}: ${name}`);
writeFileSync(join(dir, `${number}-${slug}.md`), body);
console.log(`created docs/log/${number}-${slug}.md. Add it to docs/log/README.md.`);
