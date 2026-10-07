import { build } from 'esbuild';
await build({ entryPoints: ['app/main.mjs'], bundle: true, outfile: 'app/main.cjs',
  format: 'cjs', platform: 'node', target: 'node22', external: ['electron'],
  sourcemap: false, logLevel: 'warning',
  // import.meta is empty in a CommonJS bundle; fail the build instead of crashing at launch.
  logOverride: { 'empty-import-meta': 'error' } });
console.log('Built the synchronous Deylan main process.');
