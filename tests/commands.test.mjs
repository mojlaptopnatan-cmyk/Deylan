import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { BUILTIN_COMMANDS, allCommands, parseCommand, expandCommand, cleanCommand } from '../core/commands.mjs';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

test('commands parse, expand and validate', () => {
  const commands = allCommands([{ name: 'balance', description: 'x', prompt: 'Check economy in {input}' }, { name: 'style', prompt: 'Use our style guide.' }]);
  assert.deepEqual(parseCommand('/fix attempt to index nil', commands).input, 'attempt to index nil');
  assert.equal(parseCommand('/nope hi', commands), null); assert.equal(parseCommand('hello /fix', commands), null);
  const fix = BUILTIN_COMMANDS.find(c => c.name === 'fix');
  assert.match(expandCommand(fix, 'nil Coins'), /root cause[\s\S]*\n\nnil Coins$/);
  assert.doesNotMatch(expandCommand(BUILTIN_COMMANDS.find(c => c.name === 'playtest'), ''), /Focus/, 'empty optional input is dropped');
  assert.equal(expandCommand(parseCommand('/balance Shop.lua', commands).command, 'Shop.lua'), 'Check economy in Shop.lua');
  assert.equal(expandCommand(commands.find(c => c.name === 'style'), 'and be brief'), 'Use our style guide.\n\nand be brief');
  assert.equal(cleanCommand({ name: '/My-Cmd', prompt: 'p' }).name, 'my-cmd');
  assert.throws(() => cleanCommand({ name: 'fix', prompt: 'p' }), /built-in/); assert.throws(() => cleanCommand({ name: 'bad name', prompt: 'p' }), /lowercase/);
  assert.ok(BUILTIN_COMMANDS.every(c => c.description && c.example && (c.kind === 'action' || c.prompt)), 'every command is explained with an example');
});

test('custom commands are saved, renamed and removed', async t => {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  await s.rpc('saveCommand', { command: { name: 'balance', description: 'Economy check', prompt: 'Check {input}' } });
  await assert.rejects(s.rpc('saveCommand', { command: { name: 'balance', prompt: 'x' } }), /already exists/);
  await s.rpc('saveCommand', { command: { name: 'economy', prompt: 'Check {input} twice' }, previousName: 'balance' });
  assert.deepEqual(s.state().settings.commands.map(c => [c.name, c.prompt]), [['economy', 'Check {input} twice']]);
  await s.rpc('removeCommand', { name: 'economy' }); assert.deepEqual(s.state().settings.commands, []);
});
