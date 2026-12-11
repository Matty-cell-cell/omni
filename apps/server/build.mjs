// Bundles the server into dist/ for production: `npm run build`, then `npm start`.
// Dependencies stay in node_modules (several are native); the workspace's own TypeScript is bundled.
import { build } from 'esbuild';
import { cp, readFile, rm } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@omni/'));

await rm('dist', { recursive: true, force: true });
await build({
  entryPoints: { index: 'src/index.ts', migrate: 'src/db/migrate-cli.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external,
  // Bundled CommonJS helpers expect `require`.
  banner: { js: "import { createRequire as __omniRequire } from 'node:module'; const require = __omniRequire(import.meta.url);" },
  logLevel: 'info',
});
// migrate() reads .sql files next to the running script.
await cp('src/db/migrations', 'dist/migrations', { recursive: true });
console.log('built dist/ (index.js, migrate.js, migrations/)');
