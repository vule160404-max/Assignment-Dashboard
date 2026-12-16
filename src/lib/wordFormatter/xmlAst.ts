export interface XmlElement {
  kind: 'el';
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}
export interface XmlText { kind: 'text'; text: string; }
export type XmlNode = XmlElement | XmlText;

const ILLEGAL_XML_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function escXml(s: string): string {
  return s.replace(ILLEGAL_XML_RE, '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export function unescXml(s: string): string {
  return s.replace(ILLEGAL_XML_RE, '').replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(quot|apos|lt|gt|amp));/g,
    (_, hex, dec, named) => {
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      if (dec) return String.fromCodePoint(parseInt(dec, 10));
      switch (named) {
        case 'quot': return '"';
        case 'apos': return "'";
        case 'lt': return '<';
        case 'gt': return '>';
        case 'amp': return '&';
        default: return '';
      }
    }
  );
}

export function el(tag: string, attrs: Record<string, string> = {}, children: XmlNode[] = []): XmlElement {
  return { kind: 'el', tag, attrs, children };
}

export function txt(text: string): XmlText {
  return { kind: 'text', text };
}

export function parseXml(xml: string): { prolog: string; root: XmlElement } {
  const src = xml.replace(/^\uFEFF/, '');
  let pos = 0, prolog = '';
  const piM = src.match(/^\s*(<\?xml[\s\S]*?\?>)/);
  if (piM) { prolog = piM[1]; pos = piM[0].length; }

  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

  while (pos < src.length) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) break;
    if (lt > pos && stack.length > 0) stack[stack.length - 1].children.push(txt(unescXml(src.slice(pos, lt))));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4); pos = end === -1 ? src.length : end + 3; continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      const cdata = end === -1 ? src.slice(lt + 9) : src.slice(lt + 9, end);
      if (stack.length > 0) stack[stack.length - 1].children.push(txt(cdata.replace(ILLEGAL_XML_RE, '')));
      pos = end === -1 ? src.length : end + 3; continue;
    }
    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) {
      const end = src.indexOf('>', lt + 2); pos = end === -1 ? src.length : end + 1; continue;
    }
    let gt = lt + 1, q = '';
    while (gt < src.length && (q || src[gt] !== '>')) {
      if (!q && (src[gt] === '"' || src[gt] === "'")) q = src[gt];
      else if (q === src[gt]) q = '';
      gt++;
    }
    if (gt >= src.length) break;
    const rawTag = src.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim();
      let matchIdx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === closeName) { matchIdx = i; break; }
      }
      if (matchIdx >= 0) {
        const closed = stack[matchIdx];
        stack.length = matchIdx;
        if (stack.length === 0) root = closed;
      }
      continue;
    }
    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const sp = body.search(/\s/);
    const tag = sp === -1 ? body : body.slice(0, sp);
    const attrs: Record<string, string> = {};
    if (sp !== -1) {
      attrRe.lastIndex = 0;
      const attrStr = body.slice(sp + 1);
      for (let m: RegExpExecArray | null; (m = attrRe.exec(attrStr)); ) attrs[m[1]] = unescXml(m[2] ?? m[3] ?? '');
    }
    const node = el(tag, attrs, []);
    if (stack.length > 0) stack[stack.length - 1].children.push(node); else root = node;
    if (!selfClosing) stack.push(node);
  }
  if (!root) throw new Error('Invalid XML: missing root element');
  return { prolog, root };
}

function serializeNode(node: XmlNode): string {
  if (node.kind === 'text') return escXml(node.text);
  const attrs = { ...node.attrs };
  if (node.tag === 'w:t') {
    const content = node.children.map((c) => (c.kind === 'text' ? c.text : '')).join('');
    if (/^\s|\s$/.test(content)) attrs['xml:space'] = 'preserve';
  }
  const attrStr = Object.entries(attrs).map(([k, v]) => ` ${k}="${escXml(v)}"`).join('');
  if (node.children.length === 0) return `<${node.tag}${attrStr}/>`;
  return `<${node.tag}${attrStr}>${node.children.map(serializeNode).join('')}</${node.tag}>`;
}

export function serializeXml(doc: { prolog?: string; root: XmlElement }): string {
  const prolog = doc.prolog ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return `${prolog}\n${serializeNode(doc.root)}`;
}

export function findChild(parent: XmlElement, tag: string): XmlElement | undefined {
  return parent.children.find((c): c is XmlElement => c.kind === 'el' && c.tag === tag);
}

export function findAll(node: XmlNode, tag: string, out: XmlElement[] = []): XmlElement[] {
  if (node.kind !== 'el') return out;
  if (node.tag === tag) out.push(node);
  for (const ch of node.children) findAll(ch, tag, out);
  return out;
}

const SKIP_TEXT_TAGS = new Set(['w:instrText', 'w:delText', 'mc:Fallback']);

export function getParagraphPlainText(p: XmlElement): string {
  let acc = '';
  const walk = (n: XmlNode) => {
    if (n.kind === 'text' || SKIP_TEXT_TAGS.has(n.tag)) return;
    if (n.tag === 'w:t') { for (const ch of n.children) if (ch.kind === 'text') acc += ch.text; return; }
    if (n.tag === 'w:tab' || n.tag === 'w:br') { acc += ' '; return; }
    for (const ch of n.children) walk(ch);
  };
  walk(p);
  return acc;
}

const LIVE_FIELD_RE = /ADDIN\s+(?:EN\.|ZOTERO|CSL_CITATION|Mendeley)|\b(?:CITATION|BIBLIOGRAPHY)\b/i;

export function hasLiveFieldCode(node: XmlNode): boolean {
  if (node.kind !== 'el') return false;
  if (node.tag === 'w:fldSimple' && LIVE_FIELD_RE.test(node.attrs['w:instr'] ?? '')) return true;
  if (node.tag === 'w:instrText') {
    const raw = node.children.map((c) => (c.kind === 'text' ? c.text : '')).join('');
    if (LIVE_FIELD_RE.test(raw)) return true;
  }
  return node.children.some(hasLiveFieldCode);
}
