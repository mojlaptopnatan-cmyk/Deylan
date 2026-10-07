// Small syntax highlighter for chat code blocks. Produces tokens with the
// highlight.js class names Discord uses (hljs-keyword, hljs-string, …), so
// BetterDiscord themes that style code blocks style Deylan's too.

const KEYWORDS = {
  lua: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while continue export type typeof',
  js: 'async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield interface type enum implements private public protected readonly as',
  python: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield match case self',
  c: 'auto break case char const continue default do double else enum extern float for goto if int long register return short signed sizeof static struct switch typedef union unsigned void volatile while class public private protected virtual override namespace using new delete template typename this true false null nullptr bool string var let fn mut pub impl use mod match loop struct trait where async await',
  css: '',
  shell: 'if then else elif fi for while do done case esac function in return export local echo cd ls rm mkdir cp mv cat grep sudo npm node git',
  json: 'true false null',
  sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit as and or not null is in like distinct union',
};
const ALIASES = { luau: 'lua', lua: 'lua', js: 'js', javascript: 'js', jsx: 'js', ts: 'js', typescript: 'js', tsx: 'js', mjs: 'js', cjs: 'js', py: 'python', python: 'python', c: 'c', cpp: 'c', 'c++': 'c', cs: 'c', csharp: 'c', java: 'c', go: 'c', rust: 'c', rs: 'c', kotlin: 'c', swift: 'c', css: 'css', scss: 'css', less: 'css', sh: 'shell', bash: 'shell', shell: 'shell', powershell: 'shell', ps1: 'shell', zsh: 'shell', json: 'json', jsonc: 'json', sql: 'sql', html: 'html', xml: 'html', svg: 'html' };
const BUILTINS = /^(print|warn|error|game|workspace|script|Instance|Vector3|Vector2|CFrame|Color3|UDim2|UDim|Enum|task|wait|spawn|require|math|string|table|pairs|ipairs|tostring|tonumber|console|document|window|Math|JSON|Object|Array|Promise|len|range|str|int|float|list|dict|bpy|self|super)$/;

const commentFor = lang => lang === 'lua' ? /^--\[(=*)\[[\s\S]*?\]\1\]|^--[^\n]*/ : lang === 'python' || lang === 'shell' ? /^#[^\n]*/ : lang === 'sql' ? /^--[^\n]*/ : lang === 'html' ? /^<!--[\s\S]*?-->/ : lang === 'json' ? null : /^\/\/[^\n]*|^\/\*[\s\S]*?\*\//;

/** Tokens [{ text, type }] for `code`; `type` is a highlight.js class suffix or null. */
export function highlight(code, language = '') {
  const lang = ALIASES[String(language).toLowerCase()] || (language ? null : guess(code));
  if (!lang || code.length > 200_000) return [{ text: code, type: null }];
  if (lang === 'html') return highlightMarkup(code);
  const keywords = new Set((KEYWORDS[lang] || '').split(' ').filter(Boolean));
  const comment = commentFor(lang); const tokens = []; let i = 0;
  const push = (text, type) => { const last = tokens.at(-1); if (last && last.type === type) last.text += text; else tokens.push({ text, type }); };
  while (i < code.length) {
    const rest = code.slice(i, i + 4000); let m;
    if (comment && (m = comment.exec(rest))) { push(m[0], 'comment'); i += m[0].length; continue; }
    if (lang === 'lua' && (m = /^\[(=*)\[[\s\S]*?\]\1\]/.exec(rest))) { push(m[0], 'string'); i += m[0].length; continue; }
    if ((m = /^("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?)/.exec(rest))) { push(m[0], lang === 'json' && /^\s*:/.test(code.slice(i + m[0].length, i + m[0].length + 4)) ? 'attr' : 'string'); i += m[0].length; continue; }
    if ((m = /^(0x[\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(rest))) { push(m[0], 'number'); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      const word = m[0]; const next = code.slice(i + word.length).match(/^\s*(\(|:)/)?.[1];
      const type = keywords.has(word) || keywords.has(word.toLowerCase()) && lang === 'sql' ? (/^(true|false|nil|null|None|True|False|undefined|nullptr)$/.test(word) ? 'literal' : 'keyword') : BUILTINS.test(word) ? 'built_in' : lang === 'css' && next === ':' ? 'attribute' : next === '(' ? 'title' : null;
      push(word, type); i += word.length; continue;
    }
    if (lang === 'css' && (m = /^-?[\w-]+(?=\s*:)/.exec(rest))) { push(m[0], 'attribute'); i += m[0].length; continue; }
    push(code[i], null); i++;
  }
  return tokens;
}

function highlightMarkup(code) {
  const tokens = []; const pattern = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:-]*)|("[^"]*"|'[^']*')|([\w:-]+)(?==)|(\/?>)/g; let last = 0; let m;
  while ((m = pattern.exec(code))) {
    if (m.index > last) tokens.push({ text: code.slice(last, m.index), type: null });
    tokens.push({ text: m[0], type: m[1] ? 'comment' : m[2] || m[5] ? 'tag' : m[3] ? 'string' : 'attr' }); last = pattern.lastIndex;
  }
  if (last < code.length) tokens.push({ text: code.slice(last), type: null });
  return tokens;
}

function guess(code) {
  if (/\blocal\s+\w+\s*=|\bfunction\s+[\w.:]+\(|\bend\b/.test(code) && /\bend\b/.test(code)) return 'lua';
  if (/^\s*(def |import |from \w+ import|class \w+:)/m.test(code)) return 'python';
  if (/\b(const|let|function|=>|import .* from)\b/.test(code)) return 'js';
  if (/^\s*[{[]/.test(code) && /"\s*:/.test(code)) return 'json';
  return null;
}
