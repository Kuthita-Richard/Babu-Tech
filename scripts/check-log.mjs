// Fails when the build log has a numbering gap, an entry without the required sections, or an entry missing from the index.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../docs/log/', import.meta.url).pathname;
const REQUIRED = [
  '## Summary',
  '## Why',
  '## What changed',
  '## How it works',
  '## Decisions and alternatives',
  '## Research',
  '## Problems found and how they were solved',
  '## Tests and mutation checks',
  '## How to verify',
  '## Known gaps and next steps',
];
const files = readdirSync(dir)
  .filter((f) => /^\d{4}-.+\.md$/.test(f))
  .sort();
const index = readFileSync(join(dir, 'README.md'), 'utf8');
const problems = [];

files.forEach((file, i) => {
  if (Number(file.slice(0, 4)) !== i + 1)
    problems.push(
      `${file}: numbers must run 0001, 0002, ... without gaps (expected ${String(i + 1).padStart(4, '0')})`,
    );
  const text = readFileSync(join(dir, file), 'utf8');
  const number = file.slice(0, 4);
  if (!text.startsWith(`# ${number}: `))
    problems.push(`${file}: the first line must be "# ${number}: <title>"`);
  for (const heading of REQUIRED)
    if (!text.includes(`\n${heading}\n`)) problems.push(`${file}: missing section "${heading}"`);
  if (!/\*\*Release:\*\*/.test(text) || !/\*\*Status:\*\*/.test(text))
    problems.push(`${file}: needs Release and Status lines`);
  if (!index.includes(`(${file})`)) problems.push(`${file}: not listed in docs/log/README.md`);
  if (/\b(19|20)\d{2}-\d{2}-\d{2}\b/.test(text.replace(/`[^`]*`/g, '')))
    problems.push(`${file}: contains a calendar date (the log uses releases, not dates)`);
});
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`log ok (${files.length} entries)`);
