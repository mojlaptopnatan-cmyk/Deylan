import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { renderCheck, renderScript, RENDER_ROUNDS } from '../core/blender-loop.mjs';
import { Tools } from '../core/tools.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
// A Blender MCP stand-in: "renders" by writing a PNG where the script asks.
function fakeBlender({ camera = true } = {}) {
  const calls = [];
  return { calls, config: { id: 'blender', name: 'Blender', integration: 'blender', enabledGlobally: true }, status: 'connected', tools: [{ name: 'execute_blender_code', inputSchema: { type: 'object', properties: { code: {} } } }],
    async call(name, input) {
      calls.push(input); if (!camera) return { content: [{ type: 'text', text: 'DEYLAN_RENDER_ERROR No active camera. Add a camera and set it as the scene camera.' }] };
      const file = JSON.parse(/r\.filepath = (".*")/.exec(input.code)[1]); await fs.writeFile(file, PNG);
      return { content: [{ type: 'text', text: 'DEYLAN_RENDER_OK {"engine": "CYCLES", "width": 960, "height": 540, "camera": "Camera", "objects": 3}' }] };
    } };
}

test('a render comes back as an image for the model, and the temporary file is removed', async () => {
  const blender = fakeBlender();
  const result = await renderCheck(blender, { goal: 'a red cube' }, { round: 2 });
  assert.equal(result.rendered, true); assert.equal(result.width, 960); assert.equal(result.goal, 'a red cube'); assert.equal(result.roundsLeft, RENDER_ROUNDS - 2);
  assert.match(result.image.url, /^data:image\/png;base64,/);
  assert.equal(blender.calls[0].user_prompt, undefined, 'only servers that accept user_prompt get it');
  const file = JSON.parse(/r\.filepath = (".*")/.exec(blender.calls[0].code)[1]); await assert.rejects(fs.stat(file), /ENOENT/);
  await assert.rejects(renderCheck(fakeBlender({ camera: false }), {}), /No active camera/);
  assert.match(renderScript('/x.png', 'final'), /if False:/); assert.match(renderScript('/x.png'), /if True:/);
});

test('blender_render is offered with Blender connected, asks approval and is limited per task', async () => {
  const blender = fakeBlender(); const approvals = [];
  const tools = new Tools({ store: { directory: '/tmp/deylan-x', data: { settings: {} } }, permissions: { request: async (p, c, d) => approvals.push(d.round) }, mcp: new Map([['blender', blender]]), desktop: {}, servers: {}, index: {}, semantic: {}, vault: null });
  assert.ok(tools.definitions(null).some(t => t.name === 'blender_render'));
  const signal = new AbortController().signal;
  for (let i = 0; i < RENDER_ROUNDS; i++) assert.equal((await tools.run('blender_render', {}, { signal })).rendered, true);
  await assert.rejects(tools.run('blender_render', {}, { signal }), /render limit/);
  assert.deepEqual(approvals, ['1 of 4', '2 of 4', '3 of 4', '4 of 4']);
  blender.status = 'error'; assert.ok(!tools.definitions(null).some(t => t.name === 'blender_render'));
});

// With DEYLAN_BPY_PYTHON pointing at a Python that has the bpy module, render in real Blender.
test('the render script works in real Blender and restores the scene settings', { skip: !process.env.DEYLAN_BPY_PYTHON }, async () => {
  const blender = { config: { integration: 'blender' }, status: 'connected', tools: [{ name: 'execute_blender_code', inputSchema: { properties: {} } }],
    async call(name, { code }) {
      const wrapper = `import bpy\nscene = bpy.context.scene\nscene.render.engine = 'CYCLES'\nscene.cycles.device = 'CPU'\nscene.cycles.samples = 128\nbefore = (scene.render.resolution_percentage, scene.cycles.samples)\nexec(${JSON.stringify(code)})\nprint('RESTORED', before == (scene.render.resolution_percentage, scene.cycles.samples))`;
      const r = spawnSync(process.env.DEYLAN_BPY_PYTHON, ['-c', wrapper], { encoding: 'utf8', timeout: 240000 });
      return { content: [{ type: 'text', text: r.stdout }] };
    } };
  const result = await renderCheck(blender, {});
  assert.equal(result.width, 960); assert.equal(result.height, 540); assert.equal(result.engine, 'CYCLES');
  assert.ok(Buffer.from(result.image.url.split(',')[1], 'base64').length > 10000);
});
