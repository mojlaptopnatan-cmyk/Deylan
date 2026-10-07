import { build } from 'esbuild';
import fs from 'node:fs/promises';
await fs.mkdir('dist', { recursive: true });
await build({ entryPoints: ['ui/App.jsx'], bundle: true, outfile: 'dist/app.js', minify: true, format: 'iife', target: 'chrome140', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
// Design tokens and component styles are bundled into one stylesheet.
await build({ entryPoints: ['ui/styles/index.css'], bundle: true, outfile: 'dist/styles.css', minify: true, target: 'chrome140', logLevel: 'warning' });
await fs.copyFile('ui/index.html', 'dist/index.html');
await fs.copyFile('assets/icon.svg', 'dist/icon.svg');
console.log('Built the Deylan interface.');
