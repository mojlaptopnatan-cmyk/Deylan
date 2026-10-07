import { build } from 'esbuild';
await build({ entryPoints: ['app/main.mjs'], bundle: true, outfile: 'app/main.cjs',
  format: 'cjs', platform: 'node', target: 'node22', external: ['electron'],
  // Minified for a smaller package and faster start; names are kept for readable errors.
  minify: true, keepNames: true, legalComments: 'none',
  sourcemap: false, logLevel: 'warning',
  // import.meta is empty in a CommonJS bundle; fail the build instead of crashing at launch.
  logOverride: { 'empty-import-meta': 'error' } });
console.log('Built the synchronous Deylan main process.');
