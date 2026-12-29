// Fails when a package imports something its rules in boundaries.json do not allow.
// Plain text scanning of import lines: no parser, no dependency, and it reads the same rules a human reads.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rules = JSON.parse(readFileSync(new URL('../boundaries.json', import.meta.url), 'utf8'));
const root = new URL('..', import.meta.url).pathname;
const walk = (dir) =>
  readdirSync(dir).flatMap((f) =>
    statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)],
  );
const IMPORT =
  /(?:^|\n)\s*(?:import|export)\s[^'"\n]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

const problems = [];
const known = Object.keys(rules.allow);
const services = rules.services ?? {};
for (const pkg of readdirSync(join(root, 'packages'))) {
  if (!known.includes(pkg)) problems.push(`packages/${pkg} has no entry in boundaries.json`);
}
for (const pkg of known) {
  let files = [];
  try {
    files = walk(join(root, 'packages', pkg, 'src')).filter((f) => f.endsWith('.ts'));
  } catch {
    problems.push(`packages/${pkg}/src is missing`);
  }
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2];
      const rel = file.slice(root.length);
      const workspace = /^@co\/([a-z0-9-]+)/.exec(spec);
      if (workspace) {
        const target = workspace[1];
        if (target !== pkg && !rules.allow[pkg].includes(target))
          problems.push(`${rel}: ${pkg} may not import @co/${target}`);
      }
      if (
        rules.pure.packages.includes(pkg) &&
        rules.pure.forbiddenImports.some((bad) => spec === bad || spec.startsWith(`${bad}/`))
      )
        problems.push(`${rel}: ${pkg} must stay pure and cannot import ${spec}`);
    }
  }
}
for (const svc of readdirSync(join(root, 'services'))) {
  if (!Object.hasOwn(services, svc)) problems.push(`services/${svc} has no entry in boundaries.json`);
}
for (const [svc, allowed] of Object.entries(services)) {
  let files = [];
  try {
    files = walk(join(root, 'services', svc, 'src')).filter((f) => f.endsWith('.ts'));
  } catch {
    problems.push(`services/${svc}/src is missing`);
  }
  for (const file of files) {
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const spec = m[1] ?? m[2];
      const workspace = /^@co\/([a-z0-9-]+)/.exec(spec);
      if (workspace && !allowed.includes(workspace[1]))
        problems.push(`${file.slice(root.length)}: ${svc} may not import @co/${workspace[1]}`);
    }
  }
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`boundaries ok (${known.length} packages, ${Object.keys(services).length} services)`);
