// SVG to PNG in the main process (icons for Roblox, project files and the
// agent), with resvg compiled to WebAssembly: no browser or GPU needed.
import fs from 'node:fs/promises';
import path from 'node:path';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

let wasmPath = path.resolve('node_modules/@resvg/resvg-wasm/index_bg.wasm');
let ready = null;
/** The packaged app keeps the WebAssembly next to its main bundle. */
export function setRasterWasm(file) { wasmPath = file; }

export async function rasterize(svg, size = 512) {
  if (!Number.isInteger(size) || size < 16 || size > 2048) throw new Error('Choose a size from 16 to 2048 pixels.');
  ready ||= fs.readFile(wasmPath).then(initWasm).catch(error => { ready = null; throw error; });
  await ready;
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: size }, font: { loadSystemFonts: false } }).render();
  try { return Buffer.from(image.asPng()); } finally { image.free?.(); }
}
