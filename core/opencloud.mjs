// Roblox Open Cloud: upload images as decals, publish place files and read or
// change DataStores, with an API key from the Creator Dashboard. The key stays
// in the encrypted vault and is added to requests here; the model never sees it.
import { createHash } from 'node:crypto';

const API = 'https://apis.roblox.com';
const ID = /^\d{1,20}$/;

export function cleanOpenCloud(input = {}) {
  const creatorType = input.creatorType === 'group' ? 'group' : 'user';
  const creatorId = String(input.creatorId || '').trim();
  if (creatorId && !ID.test(creatorId)) throw new Error('The creator ID is the number in your Roblox profile or group link.');
  return { creatorType, creatorId };
}
export function cleanPlace(input = {}) {
  const universeId = String(input.universeId || '').trim(); const placeId = String(input.placeId || '').trim();
  if ((universeId && !ID.test(universeId)) || (placeId && !ID.test(placeId))) throw new Error('Universe and place IDs are numbers (Creator Dashboard → your experience).');
  return { universeId, placeId };
}

const SCOPES = { upload: 'asset:read and asset:write', publish: 'universe-places:write', datastore: 'universe-datastores.objects (read, write or list)' };

export class OpenCloud {
  constructor({ vault, settings, fetchFn = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) { Object.assign(this, { vault, settings, fetchFn, sleep }); }
  key() { let key = null; try { key = this.vault.getConnection('opencloud').headers?.['x-api-key']; } catch { /* Not set. */ } if (!key) throw new Error('Add a Roblox Open Cloud API key in Connections first.'); return key; }
  connected() { try { return Boolean(this.vault.getConnection('opencloud').headers?.['x-api-key']); } catch { return false; } }
  setKey(key) {
    const value = String(key || '').trim();
    if (!value) { this.vault.removeConnection('opencloud'); return; }
    if (value.length < 20 || value.length > 2000 || /\s/.test(value)) throw new Error('Paste the API key from Creator Dashboard → Open Cloud → API Keys.');
    this.vault.setConnection('opencloud', { headers: { 'x-api-key': value } });
  }
  async request(url, { method = 'GET', headers = {}, body, purpose, signal } = {}) {
    const response = await this.fetchFn(url, { method, headers: { 'x-api-key': this.key(), ...headers }, body, signal: signal || AbortSignal.timeout(60000) });
    const text = await response.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 300) }; }
    if (!response.ok) {
      const detail = data?.message || data?.errors?.[0]?.message || data?.error || `HTTP ${response.status}`;
      if (response.status === 401 || response.status === 403) throw new Error(`Roblox refused the request: ${detail}. Check the API key has the ${SCOPES[purpose] || 'needed'} permission for this experience or creator, and that its IP restrictions allow this computer.`);
      if (response.status === 429) throw new Error('Roblox is rate limiting these requests. Wait a minute and try again.');
      throw new Error(`Roblox Open Cloud: ${detail}`);
    }
    return data;
  }
  /** Uploads a PNG as a Decal and waits for Roblox to finish processing it. */
  async uploadImage({ png, name, description = '', signal }) {
    const { creatorType, creatorId } = cleanOpenCloud(this.settings().openCloud);
    if (!creatorId) throw new Error('Set who owns uploads (your user ID or a group ID) in Connections → Roblox Open Cloud.');
    if (!Buffer.isBuffer(png) || png.length > 20_000_000) throw new Error('Images must be PNG files under 20 MB.');
    const form = new FormData();
    form.append('request', JSON.stringify({ assetType: 'Decal', displayName: String(name).slice(0, 50), description: String(description).slice(0, 1000), creationContext: { creator: creatorType === 'group' ? { groupId: creatorId } : { userId: creatorId } } }));
    form.append('fileContent', new Blob([png], { type: 'image/png' }), 'image.png');
    let operation = await this.request(`${API}/assets/v1/assets`, { method: 'POST', body: form, purpose: 'upload', signal });
    for (let i = 0; !operation.done && i < 30; i++) {
      await this.sleep(Math.min(1000 * (i + 1), 5000));
      operation = await this.request(`${API}/assets/v1/${operation.path || `operations/${operation.operationId}`}`, { purpose: 'upload', signal });
    }
    if (!operation.done) throw new Error('Roblox is still processing the upload. Check Creator Dashboard in a minute.');
    if (operation.error) throw new Error(`Roblox rejected the upload: ${operation.error.message || 'moderation or format problem'}.`);
    const assetId = String(operation.response?.assetId || operation.response?.path?.split('/').pop() || '');
    if (!ID.test(assetId)) throw new Error('Roblox did not return an asset ID.');
    return { decalId: assetId, moderation: operation.response?.moderationResult?.moderationState || null, url: `https://create.roblox.com/store/asset/${assetId}` };
  }
  /** Publishes (or saves) a .rbxl/.rbxlx file as a new version of the place. */
  async publishPlace({ universeId, placeId, file, xml, versionType = 'Saved', signal }) {
    if (!ID.test(String(universeId)) || !ID.test(String(placeId))) throw new Error('Set the universe and place IDs for this project first.');
    if (!['Saved', 'Published'].includes(versionType)) throw new Error('Choose Saved or Published.');
    const data = await this.request(`${API}/universes/v1/${universeId}/places/${placeId}/versions?versionType=${versionType}`, { method: 'POST', headers: { 'Content-Type': xml ? 'application/xml' : 'application/octet-stream' }, body: file, purpose: 'publish', signal });
    return { versionNumber: data?.versionNumber ?? null, versionType };
  }
  async datastore({ universeId, action, store, key, scope = 'global', prefix = '', value, signal }) {
    if (!ID.test(String(universeId))) throw new Error('Set the universe ID for this project first.');
    const base = `${API}/datastores/v1/universes/${universeId}/standard-datastores`;
    const q = params => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString();
    if (action === 'list_stores') return { stores: (await this.request(`${base}?${q({ limit: 100, prefix })}`, { purpose: 'datastore', signal }))?.datastores?.map(d => d.name) || [] };
    if (typeof store !== 'string' || !store || store.length > 50) throw new Error('Name the DataStore.');
    if (action === 'list_keys') return { keys: (await this.request(`${base}/datastore/entries?${q({ datastoreName: store, scope, prefix, limit: 100 })}`, { purpose: 'datastore', signal }))?.keys?.map(k => k.key) || [] };
    if (typeof key !== 'string' || !key || key.length > 50) throw new Error('Name the entry key.');
    const entry = `${base}/datastore/entries/entry?${q({ datastoreName: store, entryKey: key, scope })}`;
    if (action === 'get') { try { return { key, value: await this.request(entry, { purpose: 'datastore', signal }) }; } catch (error) { if (/NOT_FOUND|not found|HTTP 404/i.test(error.message)) return { key, value: null, missing: true }; throw error; } }
    if (action === 'set') {
      const body = JSON.stringify(value === undefined ? null : value); if (body.length > 4_000_000) throw new Error('The value is over 4 MB.');
      await this.request(entry, { method: 'POST', headers: { 'Content-Type': 'application/json', 'content-md5': createHash('md5').update(body).digest('base64') }, body, purpose: 'datastore', signal });
      return { key, saved: true };
    }
    if (action === 'delete') { await this.request(entry, { method: 'DELETE', purpose: 'datastore', signal }); return { key, deleted: true }; }
    throw new Error('Unknown DataStore action.');
  }
}

export const OPENCLOUD_TOOLS = [
  { name: 'opencloud_upload_image', description: 'Upload a PNG from the project to Roblox as a Decal with Open Cloud, so it can be used in the game. Returns the decal ID (and the image ID when Roblox Studio is connected).', schema: { type: 'object', properties: { path: { type: 'string', description: 'Project-relative PNG path' }, name: { type: 'string', description: 'Asset name on Roblox' } }, required: ['path', 'name'], additionalProperties: false } },
  { name: 'opencloud_publish_place', description: 'Publish or save a .rbxl/.rbxlx place file from the project as a new version of the project\'s Roblox place. Published versions go live for players.', schema: { type: 'object', properties: { path: { type: 'string', description: 'Project-relative .rbxl or .rbxlx path' }, versionType: { type: 'string', enum: ['Saved', 'Published'] } }, required: ['path', 'versionType'], additionalProperties: false } },
  { name: 'opencloud_datastore', description: "Read or change the live game's DataStores (player data) through Open Cloud. list_stores, list_keys and get read; set and delete change live data and always ask first.", schema: { type: 'object', properties: { action: { type: 'string', enum: ['list_stores', 'list_keys', 'get', 'set', 'delete'] }, store: { type: 'string' }, key: { type: 'string' }, prefix: { type: 'string' }, scope: { type: 'string' }, value: { description: 'JSON value for set' } }, required: ['action'], additionalProperties: false } },
];
