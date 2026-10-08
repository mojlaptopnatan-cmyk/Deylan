// Image generation for game assets: icons, decals, textures and concept art.
// Uses the user's own Gemini or OpenAI API key (Gemini first). Images are saved
// into the project (or Deylan's own folder outside projects) as PNG files and
// shown in the chat, and the model gets the picture back to check it.
import fs from 'node:fs/promises';
import path from 'node:path';

export const IMAGE_TOOL = {
  name: 'generate_image',
  description: 'Generate an image for the game or scene: an icon, a decal or sprite, a seamless texture, or concept art. Saves a PNG in the project (assets/generated/ by default) and shows it. Describe subject, style, colours and background clearly. For Roblox, the user imports the PNG in Studio (Asset Manager or a Decal); for Blender, use the saved path in an Image Texture node.',
  schema: { type: 'object', additionalProperties: false, required: ['prompt'], properties: {
    prompt: { type: 'string', description: 'What to draw, in detail' },
    kind: { type: 'string', enum: ['icon', 'decal', 'texture', 'concept'], description: 'icon/decal: single object, centred; texture: seamless tiling; concept: full scene' },
    shape: { type: 'string', enum: ['square', 'landscape', 'portrait'], description: 'Default square' },
    transparent: { type: 'boolean', description: 'Transparent background (icons and decals)' },
    path: { type: 'string', description: 'Where to save in the project, ending in .png (optional)' },
  } },
};

const STYLE = {
  icon: 'A single centred game icon, clean readable silhouette, no text, no border, no watermark.',
  decal: 'A single centred game decal or sprite, crisp edges, no text, no watermark.',
  texture: 'A seamless tiling texture that repeats without visible edges, evenly lit, viewed straight on, no objects in front, no text.',
  concept: 'Game concept art.',
};
const SIZES = { square: '1024x1024', landscape: '1536x1024', portrait: '1024x1536' };
const RATIOS = { square: '1:1', landscape: '3:2', portrait: '2:3' };
const GEMINI_IMAGE_MODELS = ['gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview', 'gemini-2.0-flash-preview-image-generation'];

/** Which key image generation will use, or null. */
export function imageProvider(vault) { const keys = vault.status(); return keys.gemini ? 'gemini' : keys.openai ? 'openai' : null; }

export function fullPrompt({ prompt, kind = 'concept', transparent }) {
  return [STYLE[kind] || STYLE.concept, String(prompt).trim(), transparent ? 'Transparent background.' : ''].filter(Boolean).join(' ');
}

const slug = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image';
export const isPNG = buffer => buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

/** Asks the provider for one image; returns { buffer, mimeType, model }. */
export async function generate({ providers, vault, args, signal }) {
  const provider = imageProvider(vault);
  if (!provider) throw new Error('Image generation needs a Gemini or OpenAI API key. Add one in Settings → Accounts (a ChatGPT or Claude sign-in alone cannot make images).');
  const prompt = fullPrompt(args); const shape = SIZES[args.shape] ? args.shape : 'square';
  if (provider === 'openai') {
    const data = await providers.request('openai', '/v1/images/generations', { model: 'gpt-image-1', prompt, size: SIZES[shape], n: 1, output_format: 'png', ...(args.transparent ? { background: 'transparent' } : {}) }, signal);
    const b64 = data.data?.[0]?.b64_json; if (!b64) throw new Error('OpenAI returned no image.');
    return { buffer: Buffer.from(b64, 'base64'), mimeType: 'image/png', model: 'gpt-image-1', provider };
  }
  let lastError;
  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      const data = await providers.request('gemini', `/v1beta/models/${model}:generateContent`, {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: RATIOS[shape] } },
      }, signal);
      const part = (data.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
      if (!part) { const reason = data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason; throw new Error(reason ? `Gemini did not make the image (${reason}). Try wording it differently.` : 'Gemini returned no image.'); }
      return { buffer: Buffer.from(part.inlineData.data, 'base64'), mimeType: part.inlineData.mimeType || 'image/png', model, provider };
    } catch (error) {
      lastError = error;
      // Try the next model name only when this one does not exist for the account.
      if (signal?.aborted || !/\b404\b|not found|is not supported|unknown model/i.test(error.message)) throw error;
    }
  }
  throw lastError;
}

/** Generates and saves the image; returns the tool result with the picture attached. */
export async function generateImage({ providers, vault, args, project, tools, directory, signal }) {
  if (typeof args.prompt !== 'string' || !args.prompt.trim() || args.prompt.length > 4000) throw new Error('Describe the image in under 4,000 characters.');
  const image = await generate({ providers, vault, args, signal });
  if (image.buffer.length > 20_000_000) throw new Error('The generated image is too large.');
  const extension = image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType === 'image/webp' ? 'webp' : 'png';
  const name = `${slug(args.prompt)}-${Date.now().toString(36)}.${extension}`;
  let file; let relative = null; let undo = null;
  if (project) {
    relative = typeof args.path === 'string' && args.path.trim() ? args.path.trim().replace(/\.(png|jpe?g|webp)$/i, '') + `.${extension}` : `assets/generated/${name}`;
    file = await tools.file(project, relative, signal);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const recovery = await tools.backup(file);
    await fs.writeFile(file, image.buffer);
    undo = { kind: recovery ? 'edited' : 'created', file, path: relative, recovery, after: (await import('./undo.mjs')).hashText(image.buffer) };
  } else {
    await fs.mkdir(directory, { recursive: true }); file = path.join(directory, name); await fs.writeFile(file, image.buffer);
  }
  return {
    generated: true, saved: relative || file, provider: image.provider, model: image.model, bytes: image.buffer.length,
    image: { url: `data:${image.mimeType};base64,${image.buffer.toString('base64')}`, name: relative || name },
    next: 'Look at the image. If it does not match the request, generate again with a clearer prompt. Tell the user where it was saved and how to use it.',
    ...(undo ? { __undo: undo } : {}),
  };
}
