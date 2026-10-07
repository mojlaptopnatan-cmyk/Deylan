// The BetterDiscord theme store, browsed from inside Deylan. The list and the
// screenshots come from betterdiscord.app (the same API BetterDiscord itself
// uses); theme files come from the GitHub address the store publishes. All
// downloads go through the theme manager's checked https fetcher.

const API = 'https://api.betterdiscord.app/v3/store/themes';
const SITE = 'https://betterdiscord.app';
const LIST_TTL = 30 * 60 * 1000;
const RAW_GITHUB = /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/.+\.css$/i;
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

/** Normalizes one store entry; null when it is not a usable theme. */
export function storeEntry(raw) {
  if (!raw || raw.type !== 'theme' || !Number.isInteger(raw.id) || typeof raw.latest_source_url !== 'string' || !RAW_GITHUB.test(raw.latest_source_url)) return null;
  return {
    id: raw.id, name: text(raw.name, 120) || `Theme ${raw.id}`, description: text(raw.description, 600), author: text(raw.author?.display_name, 80),
    version: text(raw.version, 40), likes: Number(raw.likes) || 0, downloads: Number(raw.downloads) || 0,
    tags: Array.isArray(raw.tags) ? raw.tags.filter(t => typeof t === 'string').slice(0, 12).map(t => t.slice(0, 30)) : [],
    updated: Date.parse(raw.latest_release_date) || 0, released: Date.parse(raw.initial_release_date) || 0,
    fileName: text(raw.file_name, 200) || 'theme.theme.css', sourceURL: raw.latest_source_url,
    thumbnail: typeof raw.thumbnail_url === 'string' && /^\/[\w./-]+\.(png|jpe?g|webp|gif)$/i.test(raw.thumbnail_url) ? raw.thumbnail_url : null,
  };
}

export class ThemeStore {
  constructor(manager) { this.manager = manager; this.list = null; this.at = 0; this.thumbs = new Map(); }

  async themes({ refresh = false } = {}) {
    if (!refresh && this.list && Date.now() - this.at < LIST_TTL) return this.list;
    const { buffer } = await this.manager.fetchBytes(API, { maxBytes: 20_000_000, accept: 'application/json' });
    let data; try { data = JSON.parse(buffer.toString('utf8')); } catch { throw new Error('The BetterDiscord store sent an unreadable list.'); }
    this.list = (Array.isArray(data) ? data : []).map(storeEntry).filter(Boolean); this.at = Date.now();
    return this.list;
  }

  find(id) { const entry = this.list?.find(t => t.id === id); if (!entry) throw new Error('That theme is not in the store list. Refresh and try again.'); return entry; }

  /** The screenshot as a data: URL (the window only shows local images). */
  async thumbnail(id) {
    if (this.thumbs.has(id)) return this.thumbs.get(id);
    const entry = this.find(id); if (!entry.thumbnail) return null;
    const task = this.manager.fetchBytes(SITE + entry.thumbnail, { maxBytes: 3_000_000, accept: 'image/*' }).then(({ buffer, contentType }) => {
      const type = /^image\/(png|jpeg|webp|gif)$/.test(contentType) ? contentType : null;
      return type ? `data:${type};base64,${buffer.toString('base64')}` : null;
    }).catch(() => null);
    this.thumbs.set(id, task);
    if (this.thumbs.size > 400) this.thumbs.delete(this.thumbs.keys().next().value);
    return task;
  }

  async install(id) {
    const entry = this.find(id);
    const existing = this.manager.index.themes.find(t => t.storeId === id);
    const { text: source, url } = await this.manager.fetchText(new URL(entry.sourceURL), { maxBytes: 1_500_000, css: true });
    return this.manager.install(source, { fileName: entry.fileName, sourceURL: entry.sourceURL, baseURL: url, existing, store: { storeId: id, storeVersion: entry.version } });
  }
}
