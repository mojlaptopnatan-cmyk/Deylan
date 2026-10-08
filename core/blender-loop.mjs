// Blender render loop. blender_render renders the scene's camera through the
// Blender MCP server's execute_blender_code, saves a PNG on this computer and
// returns it as an image, so the model can look at the result, change the scene
// and render again (a few approved rounds per task). Render settings the tool
// lowers for a quick preview are put back afterwards.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const RENDER_ROUNDS = 4;
export const RENDER_TOOL = {
  name: 'blender_render',
  description: 'Render the Blender scene from its active camera and look at the image. Use after changing a scene to check it matches what the user asked (shapes, materials, lighting, framing); then fix with Blender tools and render again. "preview" is quick (lower resolution and samples); "final" uses the scene\'s own settings. Limited rounds per task.',
  schema: { type: 'object', additionalProperties: false, required: [], properties: {
    quality: { type: 'string', enum: ['preview', 'final'], description: 'Default preview' },
    goal: { type: 'string', description: 'What the render should show, to compare against' },
  } },
};

/** The connected Blender MCP client that can run Python, or null. */
export function blenderClient(mcp) {
  for (const client of mcp.values()) if (client.config?.integration === 'blender' && client.status === 'connected' && client.healthReady !== false && client.tools.some(t => t.name === 'execute_blender_code')) return client;
  return null;
}

/** Python that renders to `file` and restores every setting it changed. */
export function renderScript(file, quality = 'preview') {
  const preview = quality !== 'final';
  return `
import bpy, json
scene = bpy.context.scene
r = scene.render
if scene.camera is None:
    print("DEYLAN_RENDER_ERROR No active camera. Add a camera and set it as the scene camera.")
else:
    saved = (r.filepath, r.resolution_percentage, r.image_settings.file_format, getattr(scene.cycles, "samples", None) if hasattr(scene, "cycles") else None, getattr(scene.eevee, "taa_render_samples", None) if hasattr(scene, "eevee") else None)
    try:
        if ${preview ? 'True' : 'False'}:
            # Longest side at most 960 pixels.
            r.resolution_percentage = max(10, min(r.resolution_percentage, int(96000 / max(r.resolution_x, r.resolution_y, 1))))
            if r.engine == "CYCLES" and saved[3]: scene.cycles.samples = min(saved[3], 32)
            if saved[4]: scene.eevee.taa_render_samples = min(saved[4], 16)
        r.filepath = ${JSON.stringify(file)}
        r.image_settings.file_format = "PNG"
        bpy.ops.render.render(write_still=True)
        width = int(r.resolution_x * r.resolution_percentage / 100); height = int(r.resolution_y * r.resolution_percentage / 100)
        print("DEYLAN_RENDER_OK " + json.dumps({"engine": r.engine, "width": width, "height": height, "camera": scene.camera.name, "objects": len(scene.objects)}))
    finally:
        r.filepath, r.resolution_percentage, r.image_settings.file_format = saved[0], saved[1], saved[2]
        if saved[3] is not None: scene.cycles.samples = saved[3]
        if saved[4] is not None: scene.eevee.taa_render_samples = saved[4]
`.trim();
}

const text = result => (result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');

export async function renderCheck(client, args, { signal, round = 1, directory = os.tmpdir() } = {}) {
  const file = path.join(directory, `deylan-render-${randomUUID()}.png`); const started = Date.now();
  try {
    const result = await client.call('execute_blender_code', { code: renderScript(file, args.quality), ...(args.goal && client.tools.find(t => t.name === 'execute_blender_code')?.inputSchema?.properties?.user_prompt ? { user_prompt: String(args.goal).slice(0, 500) } : {}) }, signal, 600000);
    const output = text(result);
    const error = /DEYLAN_RENDER_ERROR (.*)/.exec(output)?.[1];
    if (error) throw new Error(error);
    if (result.isError || !/DEYLAN_RENDER_OK/.test(output)) throw new Error(`Blender could not render: ${output.slice(0, 600) || 'no output'}`);
    let info = {}; try { info = JSON.parse(/DEYLAN_RENDER_OK (\{.*\})/.exec(output)[1]); } catch {}
    const png = await fs.readFile(file);
    if (png.length > 11_000_000) throw new Error('The render is too large to look at; use quality "preview".');
    return {
      rendered: true, quality: args.quality === 'final' ? 'final' : 'preview', ...info, seconds: Math.round((Date.now() - started) / 1000), round, roundsLeft: Math.max(0, RENDER_ROUNDS - round),
      ...(args.goal ? { goal: String(args.goal).slice(0, 500) } : {}),
      image: { url: `data:image/png;base64,${png.toString('base64')}`, name: 'Blender render' },
      next: round < RENDER_ROUNDS ? 'Compare the image with the goal. If something is off (shape, material, lighting, framing), change the scene and render again; otherwise report what the render shows.' : 'No render rounds are left for this task. Report what the render shows and what still differs.',
    };
  } finally { await fs.rm(file, { force: true }); }
}
