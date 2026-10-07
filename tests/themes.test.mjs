import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ThemeManager, isPublicAddress, normalizeThemeURL, DEFAULT_THEME } from '../core/themes.mjs';
import { validateCSS, parseMetadata } from '../core/theme-css.mjs';
import { translateSelectorList } from '../core/theme-compat.mjs';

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

test('variable-heavy BetterDiscord themes map onto Deylan tokens and translate regions', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'neon.theme.css', content: BD_VARIABLES });
  assert.equal(theme.format, 'betterdiscord'); assert.equal(theme.compatibility, 'compatible');
  assert.equal(theme.author, 'Somebody'); assert.equal(theme.version, '2.1');
  assert.ok(theme.report.tokens.length >= 6); assert.ok(theme.report.ignored >= 1);
  themes.setActive(theme.id);
  const { theme: css, adapter } = themes.styles();
  assert.match(css, /:root/); assert.match(css, /\.deylan-chat/); assert.match(css, /\.deylan-sidebar/); assert.match(css, /\.deylan-app-rail/);
  assert.doesNotMatch(css, /someDiscordOnlyThing/);
  assert.match(adapter, /--deylan-base-/); assert.match(adapter, /--brand-experiment/);
  assert.equal(translateSelectorList('.theme-dark .members_cbd271 .member_a31c43').selector, '.deylan-member-list .deylan-member');
  assert.equal(translateSelectorList('.someDiscordOnlyThing_123abc').selector, null);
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
  assert.match(css, /data:image\/png;base64,/); assert.match(css, /--background-secondary: ?#222/); assert.match(css, /\.deylan-app/);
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
  assert.equal(styles.themeId, theme.id); assert.match(styles.theme, /\.deylan-chat/); assert.match(styles.custom, /\.deylan-titlebar/);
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

test('dark appearance wins over a theme\'s light block and Discord layout properties are not carried over', async t => {
  const { themes } = await manager(t);
  const theme = await themes.importFile({ fileName: 'both.theme.css', content: `/** @name Both */
.visual-refresh.theme-dark { --background-base-low: #111111; --text-default: #eeeeee; }
.visual-refresh.theme-light { --background-base-low: #fafafa; --text-default: #111111; }
.theme-light .sidebar_a4d4d9 { background: white; }
.sidebar_a4d4d9 { width: 400px; padding: 40px; display: none; position: absolute; background: #222222; color: #dddddd; }
::-webkit-scrollbar { width: 6px; }` });
  themes.setActive(theme.id);
  const { theme: css } = themes.styles();
  assert.match(css, /#111111/); assert.doesNotMatch(css, /#fafafa|background: ?white/);
  assert.match(css, /\.deylan-sidebar \{[^}]*background: ?#222222/); assert.doesNotMatch(css, /width: ?400px|padding: ?40px|display: ?none|position: ?absolute/);
  assert.match(css, /::-webkit-scrollbar \{[^}]*width: ?6px/);
  const light = await themes.importFile({ fileName: 'light.theme.css', content: '/** @name Light only */\n.theme-light { --background-base-low: #fafafa; }' });
  themes.setActive(light.id); assert.match(themes.styles().theme, /#fafafa/);
});
