// No bundler needed: copy the plain-JavaScript sources into dist/ (the installed runtime layout).
import { cpSync, lstatSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
if (existsSync(dist)) {
  if (lstatSync(dist).isSymbolicLink()) throw new Error('Refusing to replace a symlinked dist/.');
  if (existsSync(join(dist, 'data'))) throw new Error('Refusing to delete dist/ because it contains data/.');
  rmSync(dist, { recursive: true });
}
mkdirSync(dist);
for (const file of ['main.js', 'backend.cjs', 'core.cjs', 'styles.css', 'corporate-finance.json']) cpSync(join(root, 'src', file), join(dist, file));
cpSync(join(root, 'manifest.json'), join(dist, 'manifest.json'));
console.log('Built', dist);
