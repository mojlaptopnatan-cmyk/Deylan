import { app, desktopCapturer, screen } from 'electron';
import path from 'node:path';
import { runProcess } from '../core/process.mjs';

export class Desktop {
  async screenshot() {
    const display = screen.getPrimaryDisplay();
    const width = Math.min(1920, Math.round(display.size.width * display.scaleFactor));
    const height = Math.round(width * display.size.height / display.size.width);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
    const source = sources.find(s => s.display_id === String(display.id));
    if (!source || source.thumbnail.isEmpty()) throw new Error('Screen capture is unavailable.');
    const size = source.thumbnail.getSize(); this.lastCapture = { width: size.width, height: size.height, at: Date.now() };
    return { image: { url: source.thumbnail.toDataURL() }, coordinates: { width: size.width, height: size.height, display: 'primary', origin: 'top-left' } };
  }
  async action(args, signal) {
    if (process.platform !== 'win32') throw new Error('Computer control is implemented for Windows only.');
    if (!this.lastCapture || Date.now() - this.lastCapture.at > 120000) throw new Error('Capture a fresh desktop screenshot before an action.');
    const capture = this.lastCapture;
    const validPoint = (x, y) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < capture.width && y < capture.height;
    if (['click', 'double_click', 'right_click', 'scroll', 'drag'].includes(args.action) && !validPoint(args.x, args.y)) throw new Error('Coordinates are outside the captured primary display.');
    if (args.action === 'drag' && !validPoint(args.endX, args.endY)) throw new Error('Drag destination is outside the captured display.');
    if (args.action === 'type' && (typeof args.text !== 'string' || args.text.length > 10000)) throw new Error('Text input limit is 10,000 characters.');
    const payload = Buffer.from(JSON.stringify({ ...args, captureWidth: capture.width, captureHeight: capture.height })).toString('base64');
    // External programs cannot read Electron's virtual ASAR filesystem.
    const script = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', 'integrations', 'desktop-action.ps1') : path.join(app.getAppPath(), 'integrations', 'desktop-action.ps1');
    const result = await runProcess('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', path.resolve(script), '-Payload', payload], { signal, timeout: 15000 });
    if (result.exitCode !== 0) throw new Error(`Windows input failed: ${result.stderr || result.stdout}`);
    this.lastCapture = null; return { performed: args.action, stdout: result.stdout };
  }
}
