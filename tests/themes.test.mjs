import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ThemeManager, isPublicAddress, normalizeThemeURL, DEFAULT_THEME } from '../core/themes.mjs';
import { validateCSS, parseMetadata } from '../core/theme-css.mjs';
import { upgradeSelectorText, cycleBreakers, rootVariables } from '../core/theme-compat.mjs';
import { parseCSS } from '../core/theme-css.mjs';

// Small inline fixtures written for these tests. They mimic the structure of
// real BetterDiscord themes (metadata, @import, :root knobs, Discord classes)
// without copying any published theme.
const NATIVE = `/**
 * @name Test Native
 * @author Deylan Tests
 * @version 1.0.0
 * @deylan-theme true
 */
:root { --background-primary: #101820; --text-normal: #f0f0f0; }
.deylan-composer { border-radius: 4px; }`;

const BD_VARIABLES = `/**
 * @name Neon Knobs
 * @author Somebody
 * @description Variable-heavy test theme
 * @version 2.1
 */
.theme-dark, .visual-refresh {
  --background-primary: #14141f; --background-secondary: #1b1b2a; --background-tertiary: #0e0e16;
  --text-normal: #e6e6ff; --header-primary: #ffffff; --interactive-normal: #a0a0c0;
  --brand-experiment: #ff2bd6; --channels-default: #8080a0;
}
.chat_a7d72e { background: var(--background-primary); }
.sidebar_a4d4d9 { background: var(--background-secondary); }
.guilds_a4d4d9 { background: var(--background-tertiary); }
.someDiscordOnlyThing_123abc { display: none; }`;

const BD_IMPORT = `/**
 * @name Imported Base
 * @author Somebody
 * @version 1.0
 */
@import url("https://themes.example.com/base.css");
:root { --accent-hue: 200; --background-image: url("https://themes.example.com/bg.png"); }`;

const REMOTE = {
  'https://themes.example.com/base.css': { type: 'text/css', body: `@import url("https://themes.example.com/nested.css");\n.theme-dark { --background-primary: hsl(var(--accent-hue) 30% 12%); --text-normal: #fff; }\n#app-mount { background-image: var(--background-image); }` },
  'https://themes.example.com/nested.css': { type: 'text/css', body: `.theme-dark { --background-secondary: #222; }` },
  'https://themes.example.com/bg.png': { type: 'image/png', body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]) },
  'https://themes.example.com/full.theme.css': { type: 'text/css', body: BD_VARIABLES },
  'https://themes.example.com/redirect.css': { status: 302, location: 'https://internal.example.com/x.css' },
};

function fakeFetch(log = []) {
  return async (href) => {
    log.push(href);
    const entry = REMOTE[href];
    if (!entry) return new Response('missing', { status: 404 });
    if (entry.status) return new Response(null, { status: entry.status, headers: { location: entry.location } });
    return new Response(entry.body, { status: 200, headers: { 'content-type': entry.type } });
  };
}
// Every host resolves publicly except internal.example.com.
const lookup = async host => [{ address: host === 'internal.example.com' ? '10.0.0.5' : '93.184.216.34' }];

async function manager(t, options = {}) {
  const root = options.root || await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-themes-'));
  if (!options.root) t.after(() => fs.rm(root, { recursive: true, force: true }));
  const themes = new ThemeManager({ directory: root, fetchImpl: options.fetchImpl || fakeFetch(), lookup, emit: options.emit });
  await themes.start();
  return { root, themes };
}

test('native Deylan themes install, keep their rules and need no adapter', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'native.theme.css', content: NATIVE });
  assert.equal(theme.format, 'native'); assert.equal(theme.compatibility, 'native'); assert.equal(theme.name, 'Test Native');
  themes.setActive(theme.id);
  const styles = themes.styles();
  assert.match(styles.theme, /--background-primary: ?#101820/); assert.match(styles.theme, /\.deylan-composer/); assert.equal(styles.adapter, '');
});

test('built-in Daylight selects light appearance independently of the dark default', async t => {
  const { themes } = await manager(t);
  const daylight = themes.builtins.find(theme => theme.name === 'Daylight');
  assert.ok(daylight); themes.setActive(daylight.id);
  assert.equal(themes.styles().mode, 'light');
});

test('BetterDiscord themes apply verbatim, with outdated Discord class names upgraded', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  assert.equal(theme.format, 'betterdiscord'); assert.equal(theme.compatibility, 'compatible');
  assert.equal(theme.author, 'Somebody'); assert.equal(theme.version, '2.1');
  assert.equal(theme.report.rules, 5); assert.equal(theme.report.upgraded, 3);
  assert.equal(theme.report.matched, 3); assert.equal(theme.report.unmatched, 1);
  assert.deepEqual(theme.report.unmatchedExamples, ['someDiscordOnlyThing_123abc']);
  themes.setActive(theme.id);
  const { theme: css, adapter } = themes.styles();
  // Root scopes, variables and Discord-only rules are kept exactly as written.
  assert.match(css, /\.theme-dark, \.visual-refresh \{/); assert.match(css, /--brand-experiment: #ff2bd6/);
  assert.match(css, /\.someDiscordOnlyThing_123abc \{ display: none; \}/);
  // 2024 class names now target the current Discord classes Deylan renders.
  assert.match(css, /\.chat_f75fb0 \{/); assert.match(css, /\.sidebar__5e434 \{/); assert.match(css, /\.guilds__5e434 \{/);
  assert.doesNotMatch(css, /deylan-/); assert.equal(adapter, '');
});

test('class upgrades cover every selector form themes use and leave everything else alone', () => {
  const up = text => upgradeSelectorText(text);
  assert.equal(up('#app-mount .sidebar-1tnWFu > .panels-3wFtMD'), '#app-mount .sidebar__5e434 > .panels__5e434');
  assert.equal(up('.theme-dark .members_cbd271 .member_a31c43:hover'), '.theme-dark .members_c8ffbb .member__5d473:hover');
  assert.equal(up('[class*="sidebar-"] [class^=chat-]'), '[class*="sidebar_"] [class^="chat_"]');
  assert.equal(up('[class*="sidebar_a4d4d9"]'), '[class*="sidebar__5e434"]');
  assert.equal(up('[class*="notADiscordBase-"], [data-list-id="x"], .unknown_abc123'), '[class*="notADiscordBase-"], [data-list-id="x"], .unknown_abc123');
  assert.equal(up('.chat_a7d72e { & .form_a7d72e { opacity: .5; background: url("a.chat_a7d72e.png"); } }'), '.chat_f75fb0 { & .form_f75fb0 { opacity: .5; background: url("a.chat_a7d72e.png"); } }');
  assert.equal(up('.sidebar__5e434:not(.guilds_a4d4d9)'), '.sidebar__5e434:not(.guilds__5e434)');
});

test('a theme pointing legacy variables at refresh variables does not create a cycle', () => {
  const vars = rootVariables(parseCSS(':root { --background-primary: var(--background-base-low); --text-normal: #fff; }\n.theme-dark { --background-secondary: var(--background-base-lower); --background-base-lower: #222; }').nodes);
  const css = cycleBreakers(vars);
  assert.match(css, /--background-base-low: #313338/);
  assert.doesNotMatch(css, /--background-base-lower:/); assert.doesNotMatch(css, /--text-default/);
});

test('native Deylan themes using 0.4 token names are renamed to the Discord variables', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'old-native.theme.css', content: '/**\n * @name Old Native\n * @deylan-theme true\n */\n:root { --accent-primary: #ff0000; --surface-hover: #111; }\n.deylan-chat { color: var(--text-primary); }' });
  themes.setActive(theme.id);
  const { theme: css } = themes.styles();
  assert.match(css, /--brand-experiment: #ff0000/); assert.match(css, /--background-modifier-hover: #111/); assert.match(css, /var\(--text-normal\)/);
});

test('themes compiled by an older Deylan are rebuilt from their saved source on start', async t => {
  const { root, themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  themes.setActive(theme.id);
  const index = JSON.parse(await fs.readFile(path.join(root, 'themes', 'index.json'), 'utf8'));
  index.themes[0].compiler = 1;
  await fs.writeFile(path.join(root, 'themes', 'index.json'), JSON.stringify(index));
  await fs.writeFile(path.join(root, 'themes', `${theme.id}.compiled.json`), JSON.stringify({ css: '.deylan-chat { color: red; }', adapter: '' }));
  const { themes: reopened } = await manager(t, { root });
  await reopened.upgrading;
  assert.match(reopened.styles().theme, /\.chat_f75fb0/);
  assert.equal(reopened.publicState().themes.find(x => x.id === theme.id).compiler, 3);
  assert.equal(reopened.publicState().activeId, theme.id);
});

test('BetterDiscord @import themes are resolved over https and assets are inlined', async t => {
  const log = [];
  const { themes } = await manager(t, { fetchImpl: fakeFetch(log) });
  const theme = await themes.importFile({ fileName: 'imported.theme.css', content: BD_IMPORT });
  assert.deepEqual(theme.report.importsFailed, []);
  assert.equal(theme.report.imports.length, 2); assert.equal(theme.report.assets, 1);
  themes.setActive(theme.id);
  const { theme: css } = themes.styles();
  assert.doesNotMatch(css, /@import/); assert.doesNotMatch(css, /https:\/\//);
  assert.match(css, /deylan-asset:[0-9a-f]{64}\.png/); assert.match(css, /--background-secondary: ?#222/); assert.match(css, /#app-mount \{/);
  assert.ok(log.every(href => href.startsWith('https://themes.example.com/')));
});

test('URL import accepts direct links and GitHub blob links', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importURL('https://themes.example.com/full.theme.css');
  assert.equal(theme.name, 'Neon Knobs'); assert.equal(theme.sourceURL, 'https://themes.example.com/full.theme.css');
  assert.equal(normalizeThemeURL('https://github.com/a/b/blob/main/x.theme.css').href, 'https://raw.githubusercontent.com/a/b/main/x.theme.css');
  await assert.rejects(themes.importURL('http://themes.example.com/full.theme.css'), /https/);
  await assert.rejects(themes.importURL('file:///etc/passwd'), /https/);
});

test('malformed, empty, binary and script-bearing files are rejected with a reason', async t => {
  const { themes } = await manager(t);
  await assert.rejects(themes.importFile({ fileName: 'bad.theme.css', content: '.a { color: red;' }), /not a valid theme.*line 1/);
  await assert.rejects(themes.importFile({ fileName: 'bad.theme.css', content: '/* never closed' }), /not a valid theme/);
  await assert.rejects(themes.importFile({ fileName: 'empty.theme.css', content: '   ' }), /no CSS rules|not a valid/);
  await assert.rejects(themes.importFile({ fileName: 'evil.theme.css', content: '<script>alert(1)</script>' }), /not a valid theme/);
  await assert.rejects(themes.importFile({ fileName: 'bin.theme.css', content: 'abc\u0000def' }), /not a valid theme/);
  await assert.rejects(themes.importFile({ fileName: 'plugin.js', content: 'module.exports = {}' }), /\.theme\.css/);
  assert.equal(validateCSS('x'.repeat(2_000_000)).ok, false);
  assert.equal(themes.publicState().themes.filter(t => t.kind === 'imported').length, 0);
});

test('local files, private hosts, insecure protocols and redirects to private hosts are blocked', async t => {
  const log = [];
  const { themes } = await manager(t, { fetchImpl: fakeFetch(log) });
  const theme = await themes.importFile({ fileName: 'sneaky.theme.css', content: `/** @name Sneaky */
@import url("file:///C:/Users/me/secrets.css");
@import url("https://internal.example.com/a.css");
@import url("http://themes.example.com/base.css");
:root { --background-primary: #000; }
.chat_x { background: url("file:///etc/passwd"); }
.sidebar_x { background: url("https://127.0.0.1/a.png"); }
.guilds_x { background: url("javascript:alert(1)"); }
.panels_x { background: url("relative/image.png"); }` });
  assert.equal(theme.report.importsFailed.length, 3); assert.equal(theme.report.assetsBlocked.length, 4);
  themes.setActive(theme.id);
  const { theme: css } = themes.styles();
  assert.doesNotMatch(css, /file:|javascript:|127\.0\.0\.1|internal\.example|http:\/\//);
  assert.ok(!log.some(href => /internal|127\.0\.0\.1|^http:|^file:/.test(href)));
  await assert.rejects(themes.importURL('https://themes.example.com/redirect.css'), /public websites/);
  await assert.rejects(themes.importURL('https://localhost/theme.css'), /public websites/);
  await assert.rejects(themes.importURL('https://user:pass@themes.example.com/full.theme.css'), /sign-in/);
  for (const address of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) assert.equal(isPublicAddress(address), false, address);
  assert.equal(isPublicAddress('93.184.216.34'), true);
});

test('recursive and excessive imports stop at the depth limit', async t => {
  const loop = { 'https://themes.example.com/loop.css': { type: 'text/css', body: '@import url("https://themes.example.com/loop.css");\n.theme-dark { --text-normal: #fff; }' } };
  let calls = 0;
  const fetchImpl = async href => { calls++; const e = loop[href]; return e ? new Response(e.body, { headers: { 'content-type': e.type } }) : new Response('', { status: 404 }); };
  const { themes } = await manager(t, { fetchImpl });
  const theme = await themes.importFile({ fileName: 'loop.theme.css', content: '/** @name Loop */\n@import url("https://themes.example.com/loop.css");' });
  assert.ok(calls <= 5, `fetched ${calls} times`);
  assert.ok(theme.report.importsFailed.some(f => /nested/.test(f.reason)));
});

test('repeated switching is stable and only one theme is active', async t => {
  const events = [];
  const { themes } = await manager(t, { emit: e => events.push(e) });
  const a = await themes.importFile({ fileName: 'a.theme.css', content: NATIVE });
  const b = await themes.importFile({ fileName: 'b.theme.css', content: BD_VARIABLES });
  for (let i = 0; i < 20; i++) {
    const id = [a.id, b.id, 'builtin:midnight', 'builtin:daylight', DEFAULT_THEME][i % 5];
    themes.setActive(id); themes.styles(); themes.confirm();
    assert.equal(themes.publicState().themes.filter(t => t.active).map(t => t.id).join(), id);
  }
  assert.ok(events.filter(e => e.type === 'themes-updated').length >= 20);
  assert.throws(() => themes.setActive('nope'), /not installed/);
});

test('the active imported theme and Custom CSS persist across restarts', async t => {
  const { root, themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  themes.setActive(theme.id); await themes.setCustomCSS({ source: '.deylan-titlebar { height: 40px; }', enabled: true });
  themes.styles(); themes.confirm();
  const { themes: reopened } = await manager(t, { root });
  assert.equal(reopened.publicState().activeId, theme.id); assert.equal(reopened.safeMode, null);
  const styles = reopened.styles();
  assert.equal(styles.themeId, theme.id); assert.match(styles.theme, /\.chat_f75fb0/); assert.match(styles.custom, /\.deylan-titlebar/);
});

test('removing the active theme reverts to Deylan Default; built-ins cannot be removed', async t => {
  const { root, themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  themes.setActive(theme.id); themes.remove(theme.id);
  assert.equal(themes.publicState().activeId, DEFAULT_THEME);
  assert.equal((await fs.readdir(path.join(root, 'themes'))).some(f => f.startsWith(theme.id)), false);
  assert.throws(() => themes.remove('builtin:midnight'), /cannot be removed/);
  assert.equal(themes.styles().theme, '');
});

test('Custom CSS validates, applies after the theme, and can be disabled', async t => {
  const { themes } = await manager(t);
  await assert.rejects(themes.setCustomCSS({ source: '.a { color: red' }), /not a valid theme/);
  await themes.setCustomCSS({ source: '@import url("file:///etc/x.css");\n.deylan-chat { background: url("file:///a.png"); color: red; }', enabled: true });
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  themes.setActive(theme.id);
  const styles = themes.styles();
  assert.match(styles.theme, /#14141f/); assert.match(styles.custom, /color: ?red/);
  assert.doesNotMatch(styles.custom, /file:|@import/);
  await themes.setCustomCSS({ enabled: false });
  assert.equal(themes.styles().custom, '');
  await assert.rejects(themes.setCustomCSS({ source: 'x'.repeat(400_000) }), /under/);
});

test('a theme that never confirms triggers safe mode once on the next start', async t => {
  const { root, themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  themes.setActive(theme.id); await themes.setCustomCSS({ source: '.x { color: red; }', enabled: true });
  themes.styles(); // handed to the renderer, which then "crashes" before confirming
  const { themes: second } = await manager(t, { root });
  assert.equal(second.safeMode.themeId, theme.id);
  const safe = second.styles();
  assert.equal(safe.theme, ''); assert.equal(safe.custom, ''); assert.ok(safe.safeMode);
  second.confirm();
  // The next start tries the saved theme again; the user's choice is kept.
  const { themes: third } = await manager(t, { root });
  assert.equal(third.safeMode, null); assert.equal(third.styles().themeId, theme.id);
});

test('a renderer failure report turns the theme and Custom CSS off and records why', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  themes.setActive(theme.id); await themes.setCustomCSS({ source: '.x { color: red; }', enabled: true });
  themes.reportFailure({ themeId: theme.id, custom: true, message: 'The sidebar was hidden.' });
  const state = themes.publicState();
  assert.equal(state.activeId, DEFAULT_THEME); assert.equal(state.custom.enabled, false);
  assert.equal(state.custom.lastError, 'The sidebar was hidden.');
  assert.equal(state.themes.find(t => t.id === theme.id).lastError, 'The sidebar was hidden.');
});

test('a corrupt theme index starts with the default theme and a recovery note', async t => {
  const { root } = await manager(t);
  await fs.writeFile(path.join(root, 'themes', 'index.json'), '{not json');
  const { themes } = await manager(t, { root });
  assert.equal(themes.publicState().activeId, DEFAULT_THEME); assert.match(themes.publicState().recoveryNote, /default theme/);
});

test('metadata is read only from the leading doc comment, as BetterDiscord does', () => {
  assert.deepEqual(parseMetadata('/**\n * @name A\n * @author B\n */\n/** @name Not this */'), { name: 'A', author: 'B' });
  assert.deepEqual(parseMetadata('.a {}\n/** @name Late */'), {});
});

test('dark and light blocks are kept as written; a light-only theme shows in light mode', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'both.theme.css', content: `/** @name Both */
.visual-refresh.theme-dark { --background-base-low: #111111; --text-default: #eeeeee; }
.visual-refresh.theme-light { --background-base-low: #fafafa; --text-default: #111111; }
.sidebar_a4d4d9 { width: 400px; background: #222222; }` });
  themes.setActive(theme.id);
  const both = themes.styles();
  // <html> carries one appearance class, so only the matching block applies, as in Discord.
  assert.match(both.theme, /\.visual-refresh\.theme-dark \{/); assert.match(both.theme, /\.visual-refresh\.theme-light \{/);
  assert.match(both.theme, /\.sidebar__5e434 \{ width: 400px; background: #222222; \}/);
  assert.equal(both.mode, 'dark');
  const light = await themes.importFile({ fileName: 'light.theme.css', content: '/** @name Light only */\n.theme-light { --background-base-low: #fafafa; }' });
  themes.setActive(light.id); assert.equal(themes.styles().mode, 'light');
});

test('Discord appearance mode is saved and handed to the renderer', async t => {
  const { root, themes } = await manager(t);
  assert.equal(themes.styles().mode, 'dark');
  themes.setMode('light');
  assert.throws(() => themes.setMode('sepia'), /dark or light/);
  const { themes: reopened } = await manager(t, { root });
  assert.equal(reopened.publicState().mode, 'light'); assert.equal(reopened.styles().mode, 'light');
});

test('background images: large wallpapers, generic content types, image pages and local files are embedded', async t => {
  const png = size => { const b = Buffer.alloc(size, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; };
  const big = png(6_000_000);
  const remote = {
    'https://cdn.example.com/anime.png': { type: 'application/octet-stream', body: big },
    'https://imgur.example.com/AbCd': { type: 'text/html', body: '<html><head><meta property="og:image" content="https://cdn.example.com/anime.png"></head></html>' },
    'https://cdn.example.com/page.html': { type: 'text/html', body: '<html><body>no image</body></html>' },
  };
  const fetchImpl = async href => { const e = remote[href]; return e ? new Response(e.body, { headers: { 'content-type': e.type } }) : new Response('', { status: 404 }); };
  const { root, themes } = await manager(t, { fetchImpl });
  const local = path.join(root, 'wallpaper.png'); await fs.writeFile(local, png(2000));
  const source = `/** @name Anime */
.theme-dark { --background-primary: transparent; }
#app-mount .app__160d8::before { content: ""; position: absolute; inset: 0; z-index: -1; background: url("https://cdn.example.com/anime.png") center / cover; }
.bg__960e4 { background-image: url("https://imgur.example.com/AbCd"); }
.sidebar__5e434 { background-image: url("${local.replace(/\\/g, '/')}"); }
.chat_f75fb0 { background-image: url("https://cdn.example.com/page.html"); }`;
  const theme = await themes.importFile({ fileName: 'anime.theme.css', content: source });
  assert.equal(theme.report.assets, 2); // the wallpaper (cached for the page link) and the local file
  assert.equal(theme.report.assetsBlocked.length, 1); assert.match(theme.report.assetsBlocked[0].reason, /web page, not an image/);
  themes.setActive(theme.id);
  const { theme: css, assets } = themes.styles();
  // Images are referenced by short ids (blob: URLs in the window), so they also work through CSS variables.
  assert.match(css, /\.app__160d8::before \{ content: ""; position: absolute; inset: 0; z-index: -1; background: url\("deylan-asset:[0-9a-f]{64}\.png"\)/);
  assert.equal((css.match(/deylan-asset:/g) || []).length, 3); assert.equal(Object.keys(assets).length, 2);
  assert.equal(Buffer.from(Object.values(assets).find(a => a.data.length > 1_000_000).data, 'base64').length, 6_000_000);
  assert.deepEqual(themes.styles({ known: Object.keys(assets) }).assets, {});
  // A theme installed from a link cannot read this computer's files.
  remote['https://cdn.example.com/linked.theme.css'] = { type: 'text/css', body: `/** @name Linked */\n.bg__960e4 { background: url("file://${local.replace(/\\/g, '/')}"); }` };
  const linked = await themes.importURL('https://cdn.example.com/linked.theme.css');
  assert.equal(linked.report.assets, 0); assert.match(linked.report.assetsBlocked[0].reason, /from a link cannot use images from this computer/);
  // Custom CSS may use local images and reports what failed.
  const saved = await themes.setCustomCSS({ source: `.bg__960e4 { background: url("${local.replace(/\\/g, '/')}"); } .x { background: url("http://cdn.example.com/a.png"); }`, enabled: true });
  assert.match(themes.styles().custom, /deylan-asset:/); assert.match(saved.problems[0].reason, /https/);
  // Removing the theme keeps assets Custom CSS still uses and deletes the rest.
  themes.remove(theme.id);
  assert.deepEqual(await fs.readdir(path.join(root, 'themes', 'assets')), [themes.styles().custom.match(/deylan-asset:([^"]+)/)[1]]);
});

test('local image paths are recognized in the forms people write them', async () => {
  const { localPath, sniffAsset } = await import('../core/themes.mjs');
  assert.equal(localPath('C:\\Users\\me\\anime.png'), 'C:\\Users\\me\\anime.png');
  assert.equal(localPath('C:/Users/me/anime.png'), 'C:/Users/me/anime.png');
  assert.equal(localPath('https://x.example/a.png'), null); assert.equal(localPath('images/a.png'), null);
  assert.equal(sniffAsset(Buffer.from('GIF89a......')), 'image/gif');
  assert.equal(sniffAsset(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffAsset(Buffer.from('<!doctype html><html>')), null);
});
