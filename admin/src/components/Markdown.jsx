/**
 * Markdown simples → React (sem HTML cru: o texto vem do GitHub, nada é injetado como HTML).
 * Chega para as descrições dos pull requests: títulos, listas (também dentro de listas), parágrafos,
 * citações, blocos de código, **negrito**, *itálico*, `código` e [ligações](url).
 */
import { Fragment } from 'react';

const safeUrl = (u) => (/^(https?:|mailto:|#)/i.test(u) ? u : null);

/** linha → texto com negrito, itálico, código e ligações */
export function inline(text, keyBase = 'i') {
  const out = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))|(https?:\/\/[^\s)]+)|(\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const key = `${keyBase}-${k++}`;
    if (m[1]) out.push(<code key={key}>{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={key}>{inline(t.slice(2, -2), key)}</b>);
    else if (m[3]) {
      const [, label, url] = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const href = safeUrl(url);
      out.push(href ? <a key={key} href={href} target="_blank" rel="noreferrer">{inline(label, key)}</a> : label);
    } else if (m[4]) out.push(<a key={key} href={t} target="_blank" rel="noreferrer">{t.replace(/^https?:\/\//, '')}</a>);
    else if (m[5]) out.push(<i key={key}>{t.slice(1, -1)}</i>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** blocos: títulos, listas (com indentação), citações, código, parágrafos */
function parse(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      blocks.push({ t: 'code', text: buf.join('\n') });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { blocks.push({ t: 'h', level: h[1].length, text: h[2] }); i++; continue; }
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ t: 'quote', children: parse(buf.join('\n')) });
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      // lista: cada item com as linhas mais indentadas que vêm a seguir (sub-listas)
      const base = line.match(/^\s*/)[0].length;
      const ordered = /^\s*\d/.test(line);
      const items = [];
      while (i < lines.length) {
        const l = lines[i];
        const ind = l.match(/^\s*/)[0].length;
        const isItem = /^\s*([-*+]|\d+[.)])\s+/.test(l);
        if (isItem && ind === base) { items.push({ text: l.replace(/^\s*([-*+]|\d+[.)])\s+/, ''), sub: [] }); i++; continue; }
        if (l.trim() && ind > base && items.length) { items[items.length - 1].sub.push(l.slice(Math.min(ind, base + 2))); i++; continue; }
        if (!l.trim() && i + 1 < lines.length && lines[i + 1].match(/^\s*/)[0].length > base && items.length) { i++; continue; }
        break;
      }
      blocks.push({ t: 'list', ordered, items: items.map((it) => ({ text: it.text, children: it.sub.length ? parse(it.sub.join('\n')) : [] })) });
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*>|\s*([-*+]|\d+[.)])\s+)/.test(lines[i])) buf.push(lines[i++].trim());
    blocks.push({ t: 'p', text: buf.join(' ') });
  }
  return blocks;
}

function render(blocks, key = 'b') {
  return blocks.map((b, n) => {
    const k = `${key}-${n}`;
    if (b.t === 'h') { const H = `h${Math.min(6, b.level + 2)}`; return <H key={k}>{inline(b.text, k)}</H>; }
    if (b.t === 'code') return <pre key={k}><code>{b.text}</code></pre>;
    if (b.t === 'quote') return <blockquote key={k}>{render(b.children, k)}</blockquote>;
    if (b.t === 'list') {
      const L = b.ordered ? 'ol' : 'ul';
      return <L key={k}>{b.items.map((it, j) => <li key={`${k}-${j}`}>{inline(it.text, `${k}-${j}`)}{it.children.length > 0 && <Fragment>{render(it.children, `${k}-${j}`)}</Fragment>}</li>)}</L>;
    }
    return <p key={k}>{inline(b.text, k)}</p>;
  });
}

export default function Markdown({ children, className = '' }) {
  return <div className={`md ${className}`}>{render(parse(children))}</div>;
}
