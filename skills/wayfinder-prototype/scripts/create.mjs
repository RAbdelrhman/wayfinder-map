#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

try {
  const { values, positionals } = parseArgs({ options: { source: { type: 'string' }, mobile: { type: 'boolean' } }, allowPositionals: true });
  const [slug] = positionals;
  if (positionals.length !== 1 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'canvas' || slug.length > 80) {
    throw new Error('Use a descriptive lowercase task ID or <number>-<task-id>.');
  }
  const number = /^(\d+)(?:-|$)/.exec(slug)?.[1];
  if (number && (!/^[1-9]\d*$/.test(number) || !Number.isSafeInteger(Number(number)))) throw new Error('Invalid GitHub issue number.');
  const own = dirname(fileURLToPath(import.meta.url));
  const bundled = join(own, '..', 'assets');
  const source = resolve(values.source ?? (existsSync(bundled) ? bundled : join(own, '..', '..', '..')));
  const generator = join(source, 'scripts', 'create-canvas.mjs');
  const files = ['index.html', 'canvas.css', 'canvas.js', 'device.js', 'kit/kit.js', 'README.md', 'tools/check.mjs', 'tools/serve.mjs'];
  const engine = join(source, 'prototypes', 'canvas');
  if (![generator, ...files.map(name => join(engine, name))].every(name => existsSync(name))) {
    throw new Error('Pass --source with the path to your trusted Wayfinder checkout.');
  }
  const cwd = realpathSync(process.cwd());
  const prototypes = join(cwd, 'prototypes');
  if (!existsSync(prototypes)) mkdirSync(prototypes);
  if (realpathSync(prototypes) !== prototypes) throw new Error('Refusing to write through a prototypes symlink.');
  const shared = join(prototypes, 'canvas');
  if (!existsSync(shared)) {
    mkdirSync(shared);
    for (const folder of ['kit', 'tools']) mkdirSync(join(shared, folder));
    for (const name of files) copyFileSync(join(engine, name), join(shared, name));
  }
  if (realpathSync(shared) !== shared || files.some(name => realpathSync(join(shared, name)) !== join(shared, name))) {
    throw new Error('The shared canvas runtime must be inside this checkout.');
  }
  const options = [...(number ? ['--ticket', number] : []), ...(values.mobile ? ['--mobile'] : [])];
  execFileSync(process.execPath, [generator, slug, ...options], { stdio: 'inherit', windowsHide: true });
  if (values.mobile && !existsSync(join(cwd, 'src', 'ui', 'styles.css'))) {
    const page = join(prototypes, slug, 'variants', 'phone.html');
    const html = readFileSync(page, 'utf8').replace('<link rel="stylesheet" href="../../../src/ui/styles.css">', '<style>body{margin:0}</style>');
    writeFileSync(page, html);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
