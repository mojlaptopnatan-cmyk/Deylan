import { build } from 'esbuild';
await build({ entryPoints: ['app/main.mjs'], bundle: true, outfile: 'app/main.cjs',
  format: 'cjs', platform: 'node', target: 'node22', external: ['electron'],
  sourcemap: false, logLevel: 'warning' });
console.log('Built the synchronous Deylan main process.');
