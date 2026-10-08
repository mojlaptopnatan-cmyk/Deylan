import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
// Deylan Pro: a Lemon Squeezy license key unlocks the paid features. The key
// is kept encrypted in the vault; the app checks it with Lemon Squeezy once a
// day and keeps working offline for a grace period. Everything here runs on
// the user's computer, so it keeps honest people honest; content that must
// stay paid is served by the content server after the same check.

const API = 'https://api.lemonsqueezy.com/v1/licenses';
const DAY = 86400000;
export const GRACE_DAYS = 14;

/** What the free version allows; Pro removes these limits. */
export const FREE = {
  membersPerProject: 3,
  skills: ['luau-style', 'secure-remotes', 'luau-testing'],
  customSkills: 2,
};

/** Paid features, with the words the app shows when one is locked. */
export const PRO_FEATURES = {
  studioSync: 'Deylan Sync (your game as folders, synced live with Roblox Studio)',
  members: 'More than three members per project',
  presets: 'All member presets',
  teams: 'Team templates',
  skills: 'The full skill library',
  customSkills: 'Unlimited custom skills',
  icons: 'The icon and asset library',
  kits: 'Game starter kits',
  publishCheck: 'The publish check',
  openCloud: 'Roblox Open Cloud tools',
  packs: 'Sharing member and skill packs',
  sync: 'Sync across computers',
};

export class ProRequired extends Error {
  constructor(feature) { super(`${PRO_FEATURES[feature] || 'This'} needs Deylan Pro.`); this.code = 'pro'; this.feature = feature; }
}

/** Public license state (never the key) from the encrypted license record. */
export function proState(pro = {}, now = Date.now()) {
  // Owner keys are checked offline against this build, so they need no recent server check.
  const active = pro.status === 'active' && (!pro.expiresAt || pro.expiresAt > now) && (pro.owner || now - (pro.checkedAt || 0) < GRACE_DAYS * DAY);
  return { active, status: pro.status || 'none', email: pro.email || null, plan: pro.plan || null, expiresAt: pro.expiresAt || null, checkedAt: pro.checkedAt || null, offlineUntil: pro.checkedAt ? pro.checkedAt + GRACE_DAYS * DAY : null, error: pro.error || null, key: pro.key || null, owner: Boolean(pro.owner) };
}

const masked = key => key.length > 8 ? `${key.slice(0, 4)}…${key.slice(-4)}` : '…';

/**
 * Owner keys: Pro for the people who make Deylan, without a purchase. Only a
 * salted scrypt hash of each key ships in package.json (deylan.ownerKeys), so
 * the key itself is never in the code; it works offline and never expires.
 */
export function ownerKeyHash(key, salt = randomBytes(16).toString('hex')) { return `${salt}:${scryptSync(String(key), salt, 32).toString('hex')}`; }
export function isOwnerKey(key, hashes = []) {
  if (!/^DEYLAN-OWNER-[A-Z0-9-]{20,80}$/.test(String(key || ''))) return false;
  return hashes.some(entry => { const [salt, hash] = String(entry).split(':'); if (!salt || !/^[0-9a-f]{64}$/.test(hash || '')) return false; const actual = scryptSync(String(key), salt, 32); return timingSafeEqual(actual, Buffer.from(hash, 'hex')); });
}

export class License {
  /** `store`: { storeId, productIds, checkoutURL } from package.json. */
  constructor({ store, vault, config = {}, fetchFn = fetch, now = Date.now, instanceName = 'Deylan' }) { Object.assign(this, { store, vault, config, fetchFn, now, instanceName }); }
  secret() { try { return this.vault.getConnection('license'); } catch { return {}; } }
  /** The license result lives in the encrypted vault, so editing the workspace file does not unlock Pro. */
  state() { return proState(this.secret().state, this.now()); }
  get active() { return this.state().active; }
  require(feature) { if (!this.active) throw new ProRequired(feature); }
  save(state, extra = {}) {
    const secret = { ...this.secret(), ...extra, state };
    if (secret.headers?.license) this.vault.setConnection('license', secret);
    // A copy for the interface only; it is never trusted.
    this.store.data.settings.pro = proState(state, this.now()); this.store.save();
  }
  async call(action, fields, signal) {
    const response = await this.fetchFn(`${API}/${action}`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields), signal: signal || AbortSignal.timeout(20000) });
    let body; try { body = await response.json(); } catch { throw new Error('The license server sent an unreadable reply.'); }
    return { ok: response.ok, body };
  }
  /** Checks the license belongs to this app's store and product. */
  ours(meta) {
    if (!this.config.storeId) throw new Error('Deylan Pro is not on sale yet.');
    if (Number(meta?.store_id) !== Number(this.config.storeId)) return false;
    return !this.config.productIds?.length || this.config.productIds.map(Number).includes(Number(meta?.product_id));
  }
  apply(body, extra) {
    const key = body.license_key || {};
    this.save({ status: key.status === 'active' || key.status === 'inactive' ? 'active' : key.status || 'invalid', email: body.meta?.customer_email ? body.meta.customer_email.replace(/^(.).*(@.*)$/, '$1…$2') : null, plan: body.meta?.variant_name || body.meta?.product_name || 'Pro', expiresAt: key.expires_at ? Date.parse(key.expires_at) : null, checkedAt: this.now(), key: masked(String(key.key || '')), error: null }, extra);
  }
  async activate(licenseKey, signal) {
    const key = String(licenseKey || '').trim();
    if (key.startsWith('DEYLAN-OWNER-')) {
      if (!isOwnerKey(key, this.config.ownerKeys)) throw new Error('That owner key is not valid for this build of Deylan.');
      this.save({ status: 'active', plan: 'Owner', email: null, expiresAt: null, checkedAt: this.now(), owner: true, key: masked(key) }, { headers: { license: key }, owner: true });
      return this.state();
    }
    if (!/^[A-Za-z0-9-]{16,100}$/.test(key)) throw new Error('Paste the license key from your purchase email.');
    if (!this.config.storeId) throw new Error('Deylan Pro is not on sale yet.');
    const { body } = await this.call('activate', { license_key: key, instance_name: this.instanceName }, signal);
    if (!body.activated) throw new Error(body.error || 'That license key could not be activated.');
    if (!this.ours(body.meta)) {
      await this.call('deactivate', { license_key: key, instance_id: body.instance?.id }).catch(() => {});
      throw new Error('That key is not a Deylan Pro license.');
    }
    this.apply(body, { headers: { license: key }, instanceId: body.instance.id }); return this.state();
  }
  /** Re-checks with Lemon Squeezy; offline errors keep the last result. */
  async validate({ force = false, signal } = {}) {
    const secret = this.secret(); const key = secret.headers?.license;
    if (!key) return this.state();
    const last = secret.state || {};
    // An owner key is checked here, offline, against the hashes this build ships with.
    if (secret.owner) { this.save(isOwnerKey(key, this.config.ownerKeys) ? { ...last, status: 'active', checkedAt: this.now(), error: null } : { ...last, status: 'invalid', error: 'This owner key is no longer valid for this build.' }); return this.state(); }
    if (!force && this.now() - (last.checkedAt || 0) < DAY) return this.state();
    let result;
    try { result = await this.call('validate', { license_key: key, instance_id: secret.instanceId }, signal); }
    catch { this.save({ ...last, error: 'Could not reach the license server; Pro keeps working offline for a while.' }); return this.state(); }
    const { body } = result;
    if (body.valid && this.ours(body.meta)) this.apply(body);
    else this.save({ ...last, status: body.license_key?.status || 'invalid', checkedAt: this.now(), error: body.error || 'The license is no longer valid.' });
    return this.state();
  }
  async deactivate(signal) {
    const secret = this.secret(); const key = secret.headers?.license;
    if (key && !secret.owner) await this.call('deactivate', { license_key: key, instance_id: secret.instanceId }, signal).catch(() => {});
    try { this.vault.removeConnection('license'); } catch { /* Already gone. */ }
    this.store.data.settings.pro = proState({}, this.now()); this.store.save(); return this.state();
  }
}
