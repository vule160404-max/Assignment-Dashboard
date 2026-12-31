export interface XmlElement {
  kind: 'el';
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}
export interface XmlText { kind: 'text'; text: string; }
export interface XmlComment { kind: 'comment'; text: string; }
export interface XmlProcessingInstruction { kind: 'pi'; target: string; data: string; }
export type XmlMisc = XmlComment | XmlProcessingInstruction;
export type XmlNode = XmlElement | XmlText | XmlMisc;
export interface XmlDocument {
  prolog?: string;
  root: XmlElement;
  beforeRoot?: XmlMisc[];
  afterRoot?: XmlMisc[];
  preserveSpaceAttributes?: boolean;
}

const ILLEGAL_XML_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const XML_NAME_RE = /^[:_\p{L}][:_\p{L}\p{N}\p{M}.\-\u00B7]*$/u;

function assertXmlCharacters(value: string): void {
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (!(code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xD7FF)
      || (code >= 0xE000 && code <= 0xFFFD) || (code >= 0x10000 && code <= 0x10FFFF))) {
      throw new Error('XML contains an invalid character.');
    }
  }
}

function assertXmlName(name: string): void {
  if (!XML_NAME_RE.test(name)) throw new Error(`Invalid XML name: ${name}`);
}

export function escXml(s: string): string {
  assertXmlCharacters(s);
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export function unescXml(s: string): string {
  assertXmlCharacters(s);
  if (/&(?!(?:#x[0-9a-fA-F]+|#\d+|quot|apos|lt|gt|amp);)/.test(s)) throw new Error('Invalid XML entity.');
  const decoded = s.replace(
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
  assertXmlCharacters(decoded);
  return decoded;
}

export function el(tag: string, attrs: Record<string, string> = {}, children: XmlNode[] = []): XmlElement {
  return { kind: 'el', tag, attrs, children };
}

export function txt(text: string): XmlText {
  return { kind: 'text', text };
}

export function comment(text: string): XmlComment {
  return { kind: 'comment', text: text.replace(/\r\n?/g, '\n') };
}

export function parseXml(xml: string): XmlDocument & { prolog: string } {
  const src = xml.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  assertXmlCharacters(src);
  let pos = 0, prolog = '';
  const piM = src.match(/^(<\?xml\s+version\s*=\s*(?:"1\.0"|'1\.0')(?:\s+encoding\s*=\s*(?:"[A-Za-z][A-Za-z0-9._-]*"|'[A-Za-z][A-Za-z0-9._-]*'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>)/);
  if (piM) { prolog = piM[1]; pos = piM[0].length; }

  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;
  const beforeRoot: XmlMisc[] = [], afterRoot: XmlMisc[] = [];
  const appendMisc = (node: XmlMisc) => {
    if (stack.length) stack[stack.length - 1].children.push(node);
    else (root ? afterRoot : beforeRoot).push(node);
  };
  const attrRe = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

  while (pos < src.length) {
    const nextLt = src.indexOf('<', pos);
    const lt = nextLt === -1 ? src.length : nextLt;
    const text = src.slice(pos, lt);
    if (text.includes(']]>')) throw new Error('Invalid XML text: ]]> outside CDATA.');
    if (stack.length > 0 && text) stack[stack.length - 1].children.push(txt(unescXml(text)));
    else if (/\S/.test(text)) throw new Error('XML text outside the root element.');
    if (nextLt === -1) break;
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end === -1) throw new Error('XML không hoàn chỉnh: comment chưa đóng.');
      const value = src.slice(lt + 4, end);
      if (value.includes('--') || value.endsWith('-')) throw new Error('Invalid XML comment.');
      appendMisc(comment(value));
      pos = end + 3; continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end === -1 || !stack.length) throw new Error('Invalid or unclosed XML CDATA.');
      stack[stack.length - 1].children.push(txt(src.slice(lt + 9, end)));
      pos = end + 3; continue;
    }
    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      if (end === -1) throw new Error('Unclosed XML processing instruction.');
      const instruction = src.slice(lt + 2, end);
      const split = instruction.search(/\s/);
      const target = split === -1 ? instruction : instruction.slice(0, split);
      assertXmlName(target);
      if (target.toLowerCase() === 'xml') throw new Error('Invalid XML declaration position or syntax.');
      appendMisc({ kind: 'pi', target, data: split === -1 ? '' : instruction.slice(split) });
      pos = end + 2; continue;
    }
    if (src.startsWith('<!', lt)) throw new Error('Unsupported XML declaration.');
    let gt = lt + 1, q = '';
    while (gt < src.length && (q || src[gt] !== '>')) {
      if (!q && (src[gt] === '"' || src[gt] === "'")) q = src[gt];
      else if (q === src[gt]) q = '';
      gt++;
    }
    if (gt >= src.length) throw new Error('XML không hoàn chỉnh.');
    const rawTag = src.slice(lt + 1, gt);
    pos = gt + 1;
    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trimEnd();
      assertXmlName(closeName);
      if (stack.pop()?.tag !== closeName) throw new Error('XML không hợp lệ. Thẻ đóng không khớp với nội dung tài liệu.');
      continue;
    }
    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1) : rawTag;
    const sp = body.search(/\s/);
    const tag = sp === -1 ? body : body.slice(0, sp);
    assertXmlName(tag);
    const attrs: Record<string, string> = {};
    if (sp !== -1) {
      let cursor = sp;
      while (cursor < body.length && body.slice(cursor).trim()) {
        attrRe.lastIndex = cursor;
        const match = attrRe.exec(body);
        if (!match) throw new Error('Invalid XML attribute syntax.');
        const name = match[1];
        assertXmlName(name);
        if (Object.hasOwn(attrs, name)) throw new Error('Duplicate XML attribute.');
        const value = match[2] ?? match[3] ?? '';
        if (value.includes('<')) throw new Error('Invalid XML attribute value.');
        Object.defineProperty(attrs, name, { value: unescXml(value.replace(/[\t\n]/g, ' ')), enumerable: true, configurable: true, writable: true });
        cursor = attrRe.lastIndex;
      }
    }
    if (root && !stack.length) throw new Error('XML có nhiều phần tử gốc.');
    const node = el(tag, attrs, []);
    if (stack.length > 0) stack[stack.length - 1].children.push(node); else root = node;
    if (!selfClosing) stack.push(node);
  }
  if (stack.length) throw new Error('XML thiếu thẻ đóng. Hãy kiểm tra lại tệp DOCX.');
  if (!root) throw new Error('Invalid XML: missing root element');
  return { prolog, root, beforeRoot, afterRoot };
}

function serializeNode(node: XmlNode, keepSpace: boolean): string {
  if (node.kind === 'text') return escXml(node.text).replace(/\r/g, '&#13;');
  if (node.kind === 'comment') {
    assertXmlCharacters(node.text);
    if (node.text.includes('--') || node.text.endsWith('-')) throw new Error('Invalid XML comment.');
    return `<!--${node.text}-->`;
  }
  if (node.kind === 'pi') {
    assertXmlName(node.target);
    assertXmlCharacters(node.data);
    if (node.target.toLowerCase() === 'xml' || node.data.includes('?>') || (node.data && !/^\s/.test(node.data))) throw new Error('Invalid XML processing instruction.');
    return `<?${node.target}${node.data}?>`;
  }
  assertXmlName(node.tag);
  const attrs = { ...node.attrs };
  if (!keepSpace && node.tag === 'w:t') {
    const content = node.children.map((c) => (c.kind === 'text' ? c.text : '')).join('');
    if (/^\s|\s$/.test(content)) attrs['xml:space'] = 'preserve';
  }
  const attrStr = Object.entries(attrs).map(([k, v]) => { assertXmlName(k); return ` ${k}="${escXml(v).replace(/[\r\n\t]/g, ch => `&#${ch.charCodeAt(0)};`)}"`; }).join('');
  if (node.children.length === 0) return `<${node.tag}${attrStr}/>`;
  return `<${node.tag}${attrStr}>${node.children.map(child => serializeNode(child, keepSpace)).join('')}</${node.tag}>`;
}

export function serializeXml(doc: XmlDocument): string {
  const prolog = doc.prolog ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const keepSpace = !!doc.preserveSpaceAttributes;
  return `${prolog}\n${(doc.beforeRoot ?? []).map(node => serializeNode(node, keepSpace)).join('')}${serializeNode(doc.root, keepSpace)}${(doc.afterRoot ?? []).map(node => serializeNode(node, keepSpace)).join('')}`;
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
    if (n.kind !== 'el' || SKIP_TEXT_TAGS.has(n.tag)) return;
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
