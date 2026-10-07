import fs from 'node:fs';
import path from 'node:path';

export const PROVIDERS = ['openai', 'anthropic', 'gemini', 'ollama'];
/** Providers that run on this computer and need no key. */
export const LOCAL_PROVIDERS = ['ollama'];
/** Providers with browser sign-in through an official agent (Codex, Claude Code, Gemini CLI). */
export const SUBSCRIPTION_PROVIDERS = ['openai', 'anthropic', 'gemini'];
export const PROVIDER_NAMES = { openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Gemini', ollama: 'Ollama' };
export function checkProvider(provider) {
  if (!PROVIDERS.includes(provider)) throw new Error('Unknown provider.');
}
export class Vault {
  constructor(directory, crypto) { this.file = path.join(directory, 'credentials.enc.json'); this.crypto = crypto; }
  records() { return fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {}; }
  status() { const records = this.records(); return Object.fromEntries(PROVIDERS.filter(p => !LOCAL_PROVIDERS.includes(p)).map(p => [p, Boolean(records[p])])); }
  available() {
    if (!this.crypto.isEncryptionAvailable()) return false;
    return process.platform !== 'linux' || !this.crypto.getSelectedStorageBackend || this.crypto.getSelectedStorageBackend() !== 'basic_text';
  }
  set(provider, secret) {
    checkProvider(provider);
    if (typeof secret !== 'string' || secret.trim().length < 10 || secret.length > 4096 || /[\r\n]/.test(secret)) throw new Error('Enter a valid API key.');
    if (!this.available()) throw new Error('A secure operating-system key store is unavailable. No key was saved.');
    const records = this.records();
    records[provider] = this.crypto.encryptString(secret.trim()).toString('base64');
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(records), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }
  get(provider) {
    checkProvider(provider);
    const encrypted = this.records()[provider];
    if (!encrypted) throw new Error(`Connect ${PROVIDER_NAMES[provider]} in Settings first.`);
    if (!this.available()) throw new Error('The secure operating-system key store is unavailable.');
    return this.crypto.decryptString(Buffer.from(encrypted, 'base64'));
  }
  remove(provider) {
    checkProvider(provider); const records = this.records(); delete records[provider];
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(records), { mode: 0o600 }); fs.renameSync(this.file + '.tmp', this.file);
  }
  setConnection(id, value) {
    if (!this.available()) throw new Error('Secure storage is unavailable. MCP secrets were not saved.');
    const records = this.records(); records['mcp:' + id] = this.crypto.encryptString(JSON.stringify(value)).toString('base64'); this.writeRecords(records);
  }
  getConnection(id) {
    const value=this.records()['mcp:'+id]; if(!value)return {};
    if(!this.available())throw new Error('Secure storage is unavailable.');
    return JSON.parse(this.crypto.decryptString(Buffer.from(value,'base64')));
  }
  removeConnection(id) { const records=this.records(); delete records['mcp:'+id]; this.writeRecords(records); }
  writeRecords(records) { fs.writeFileSync(this.file+'.tmp',JSON.stringify(records),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file); }
  publicValue(value) {
    if(typeof value==='string')return this.redact(value);
    if(Array.isArray(value))return value.map(v=>this.publicValue(v));
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,this.publicValue(v)]));return value;
  }
  redact(value) {
    let text = String(value);
    for (const p of PROVIDERS) {
      if (LOCAL_PROVIDERS.includes(p)) continue;
      try { const key = this.get(p); text = text.split(key).join('[API key removed]'); } catch { /* No decryptable key for this provider. */ }
    }
    for(const id of Object.keys(this.records()).filter(k=>k.startsWith('mcp:'))) {
      try {const record=this.getConnection(id.slice(4));for(const v of [...Object.values(record.env||{}),...Object.values(record.headers||{})])if(v.length>=4)text=text.split(v).join('[MCP secret removed]');}catch{}
    }
    return text.replace(/\bsk-[A-Za-z0-9_-]{12,}/g, '[API key removed]');
  }
}
