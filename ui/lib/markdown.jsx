// Markdown for chat messages, rendered straight to React elements (never raw
// HTML), so model output cannot inject markup or scripts. Supports headings,
// paragraphs, bold/italic/strikethrough, inline code, links, lists (nested,
// numbered, task lists), block quotes, tables, rules and fenced code blocks.
import { Fragment } from 'react';
import { highlight } from './highlight.js';

/** Splits markdown source into block nodes. */
export function parseBlocks(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n'); const blocks = []; let i = 0;
  const isBlank = line => !line.trim();
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    let m;
    if ((m = /^(\s*)(```+|~~~+)\s*([^\s`]*)[^`]*$/.exec(line))) {
      const fence = m[2]; const language = m[3]; const body = []; i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) body.push(lines[i++]);
      i++; blocks.push({ type: 'code', language, code: body.join('\n'), closed: i <= lines.length }); continue;
    }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) { blocks.push({ type: 'heading', level: m[1].length, text: m[2] }); i++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ type: 'rule' }); i++; continue; }
    if (/^\s{0,3}>/.test(line)) {
      const body = []; while (i < lines.length && /^\s{0,3}>/.test(lines[i])) body.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      blocks.push({ type: 'quote', children: parseBlocks(body.join('\n')) }); continue;
    }
    if (/\|/.test(line) && i + 1 < lines.length && /\|/.test(lines[i + 1]) && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const cells = row => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
      const align = cells(lines[i + 1]).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : null);
      const head = cells(line); const rows = []; i += 2;
      while (i < lines.length && /\|/.test(lines[i]) && !isBlank(lines[i])) rows.push(cells(lines[i++]));
      blocks.push({ type: 'table', head, rows, align }); continue;
    }
    if (/^\s*([-*+]|\d{1,9}[.)])\s+/.test(line)) { const parsed = parseList(lines, i); blocks.push(parsed.block); i = parsed.next; continue; }
    const body = [];
    while (i < lines.length && !isBlank(lines[i]) && !/^(#{1,6}\s|\s*(```|~~~)|\s{0,3}>|\s*([-*+]|\d{1,9}[.)])\s+)/.test(lines[i]) && !/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(lines[i])) body.push(lines[i++]);
    // A malformed/partial fence can match the boundary above without matching
    // an opening block. Consume it as text so every iteration makes progress.
    if (!body.length) body.push(lines[i++]);
    blocks.push({ type: 'paragraph', text: body.join('\n') });
  }
  return blocks;
}

const leading = line => /^(\s*)/.exec(line)[1].replace(/\t/g, '    ').length;
function parseList(lines, start) {
  const first = /^(\s*)([-*+]|(\d{1,9})[.)])\s+/.exec(lines[start]); const indent = leading(lines[start]); const ordered = Boolean(first[3]);
  const items = []; let i = start;
  while (i < lines.length) {
    const m = /^(\s*)([-*+]|(\d{1,9})[.)])(\s+)(.*)$/.exec(lines[i]);
    if (!m || leading(lines[i]) !== indent || Boolean(m[3]) !== ordered) break;
    const contentIndent = indent + m[2].length + m[4].length; const body = [m[5]]; let tight = true; i++;
    // Item continuation: lines indented past the marker, and blank lines followed by one.
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { const next = lines[i + 1]; if (next !== undefined && next.trim() && leading(next) > indent) { body.push(''); tight = false; i++; continue; } break; }
      if (leading(line) > indent) { body.push(line.replace(new RegExp(`^\\s{0,${contentIndent}}`), '')); i++; continue; }
      break;
    }
    const task = /^\[([ xX])\]\s+/.exec(body[0]);
    if (task) body[0] = body[0].slice(task[0].length);
    items.push({ checked: task ? task[1].toLowerCase() === 'x' : null, children: parseBlocks(body.join('\n')), tight });
  }
  return { block: { type: 'list', ordered, start: ordered ? Number(first[3]) : 1, items }, next: i };
}

/** Inline markdown → React nodes. */
export function renderInline(text, keyPrefix = 'i') {
  const out = []; let rest = String(text || ''); let key = 0;
  const pattern = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^\s*][\s\S]*?)\*|(?<![\w])_([^\s_][\s\S]*?)_(?![\w])|\[([^\]]+)\]\(\s*(https?:\/\/[^\s)]+)\s*\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"\]])|\n/;
  while (rest) {
    const m = pattern.exec(rest);
    if (!m) { out.push(rest); break; }
    if (m.index) out.push(rest.slice(0, m.index));
    const k = `${keyPrefix}-${key++}`;
    if (m[1]) out.push(<code key={k} className="inline">{m[2].replace(/^ (.*) $/, '$1')}</code>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<strong key={k}>{renderInline(m[3] ?? m[4], k)}</strong>);
    else if (m[5] !== undefined) out.push(<s key={k}>{renderInline(m[5], k)}</s>);
    else if (m[6] !== undefined || m[7] !== undefined) out.push(<em key={k}>{renderInline(m[6] ?? m[7], k)}</em>);
    else if (m[8] !== undefined) out.push(<ExternalLink key={k} href={m[9]}>{renderInline(m[8], k)}</ExternalLink>);
    else if (m[10]) out.push(<ExternalLink key={k} href={m[10]}>{m[10]}</ExternalLink>);
    else out.push(<br key={k}/>);
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

let openLink = () => {};
/** Sets how links open (the app passes an RPC that asks the main process). */
export function setLinkHandler(handler) { openLink = handler; }
function ExternalLink({ href, children }) {
  return <a href={href} title={href} rel="noreferrer" onClick={event => { event.preventDefault(); openLink(href); }}>{children}</a>;
}

/** Highlighted code as spans with Discord's hljs class names. */
export function HighlightedCode({ code, language }) {
  return <code className={'hljs' + (language ? ` language-${language.replace(/[^\w-]/g, '')}` : '')}>{highlight(code, language).map((t, i) => t.type ? <span key={i} className={`hljs-${t.type}`}>{t.text}</span> : <Fragment key={i}>{t.text}</Fragment>)}</code>;
}

/** Renders block nodes; `CodeBlock` renders fenced code (with its toolbar). */
/** Plain highlighted code, used when a caller does not bring its own code block (with toolbar). */
export function SimpleCodeBlock({ code, language }) {
  return <div className="deylan-code simple">{language && <div className="code-language">{language}</div>}<pre><HighlightedCode code={code} language={language}/></pre></div>;
}

export function Blocks({ blocks, CodeBlock = SimpleCodeBlock, keyPrefix = 'b' }) {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (block.type) {
      case 'code': return <CodeBlock key={key} code={block.code} language={block.language}/>;
      case 'heading': { const Tag = `h${Math.min(6, block.level + 2)}`; return <Tag key={key} className={`markup-heading level-${block.level}`}>{renderInline(block.text, key)}</Tag>; }
      case 'rule': return <hr key={key}/>;
      case 'quote': return <blockquote key={key} className="markup-quote"><Blocks blocks={block.children} CodeBlock={CodeBlock} keyPrefix={key}/></blockquote>;
      case 'table': return <div key={key} className="markup-table"><table><thead><tr>{block.head.map((c, i) => <th key={i} style={block.align[i] ? { textAlign: block.align[i] } : undefined}>{renderInline(c, `${key}h${i}`)}</th>)}</tr></thead><tbody>{block.rows.map((row, r) => <tr key={r}>{block.head.map((_, i) => <td key={i} style={block.align[i] ? { textAlign: block.align[i] } : undefined}>{renderInline(row[i] || '', `${key}r${r}c${i}`)}</td>)}</tr>)}</tbody></table></div>;
      case 'list': { const Tag = block.ordered ? 'ol' : 'ul'; return <Tag key={key} className="markup-list" start={block.ordered && block.start !== 1 ? block.start : undefined}>{block.items.map((item, i) => <li key={i} className={item.checked !== null ? 'task' : undefined}>{item.checked !== null && <input type="checkbox" checked={item.checked} readOnly disabled aria-label={item.checked ? 'Done' : 'Not done'}/>}{item.tight && item.children[0]?.type === 'paragraph' ? <>{renderInline(item.children[0].text, `${key}-${i}`)}<Blocks blocks={item.children.slice(1)} CodeBlock={CodeBlock} keyPrefix={`${key}-${i}n`}/></> : item.children.length === 1 && item.children[0].type === 'paragraph' ? renderInline(item.children[0].text, `${key}-${i}`) : <Blocks blocks={item.children} CodeBlock={CodeBlock} keyPrefix={`${key}-${i}`}/>}</li>)}</Tag>; }
      default: return <p key={key} className="markup-text">{renderInline(block.text, key)}</p>;
    }
  });
}
