import { spawn } from 'node:child_process';

export function commandSpec(command, args, platform = process.platform) {
  if (typeof command !== 'string' || !command || !Array.isArray(args) || args.some(a => typeof a !== 'string')) throw new Error('Invalid executable or arguments.');
  if (platform !== 'win32' || !/^(?:npx|npm|npx\.cmd|npm\.cmd)$/i.test(command)) return { command, args };
  // Only known npm batch entry points use cmd. Reject shell syntax in arguments.
  if (args.some(a => /[&|<>^%!"\r\n]/.test(a))) throw new Error('npm batch arguments cannot contain shell syntax. Use a direct executable for this server.');
  const executable = command.toLowerCase().replace(/\.cmd$/, '') + '.cmd';
  return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"${executable} ${args.map(a => '"' + a + '"').join(' ')}"`] };
}
export function runProcess(command, args, { cwd, signal, timeout = 45000, maxBytes = 1000000, env = process.env, input, onStdout } = {}) {
  signal?.throwIfAborted();
  const spec = commandSpec(command, args);
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, { cwd, env, shell: false, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(input); }
    let stdout = ''; let stderr = ''; let bytes = 0; let settled = false;
    const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(result); };
    const stop = () => {
      if (process.platform === 'win32' && child.pid) {
        // Only terminate this app's child and its descendants.
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }); killer.on('error', () => child.kill());
      } else child.kill('SIGKILL');
    };
    const abort = () => { stop(); finish(new Error('Command cancelled.')); };
    const timer = setTimeout(() => { stop(); finish(new Error('Command timed out. Its process was stopped.')); }, timeout);
    const collect = (chunk, stream) => {
      bytes += chunk.length;
      if (bytes > maxBytes) { stop(); finish(new Error('Command output exceeded the limit.')); return; }
      if (stream === 'stdout') { const text = chunk.toString(); stdout += text; onStdout?.(text); } else stderr += chunk.toString();
    };
    child.stdout.on('data', c => collect(c, 'stdout')); child.stderr.on('data', c => collect(c, 'stderr'));
    child.on('error', e => finish(new Error(`Cannot launch ${command}: ${e.message}`)));
    child.on('close', code => finish(null, { exitCode: code, stdout, stderr }));
    signal?.addEventListener('abort', abort, { once: true });
  });
}
