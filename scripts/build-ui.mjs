import { build } from 'esbuild';
import fs from 'node:fs/promises';
await fs.mkdir('dist', { recursive: true });
await build({ entryPoints: ['ui/App.jsx'], bundle: true, outfile: 'dist/app.js', minify: true, format: 'iife', target: 'chrome140', define: { 'process.env.NODE_ENV': '"production"' } });
await fs.copyFile('ui/index.html', 'dist/index.html');
await fs.copyFile('ui/styles.css', 'dist/styles.css');
await fs.copyFile('assets/icon.svg', 'dist/icon.svg');
console.log('Built the Deylan interface.');
