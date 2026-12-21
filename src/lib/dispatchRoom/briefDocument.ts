import { extractPdfDocument, extractTextFromSkillFile, readDocxBody } from '../docxBuilder';

/** Local UI state only. Never append image bytes or captions to the prompt. */
export interface BriefImage {
  id: string;
  context: string;
  previewDataUrl?: string;
  page?: number;
}

interface BriefDocument {
  textContent: string;
  images: BriefImage[];
  requiresImageReview: boolean;
  pageStarts?: Array<{ page: number; line: number }>;
}

// Follow references in the main document, not thumbnails, orphaned media or
// repeating letterheads. AlternateContent can reference the same image twice.
function findImages(body: Element): BriefImage[] {
  const images = new Map<string, BriefImage>();
  let context = '';
  function visit(el: Element) {
    if (el.localName === 'del') return;
    if (el.localName === 't') {
      context = (context + (el.textContent ?? '')).slice(-140);
    } else if (['blip', 'svgBlip', 'imagedata'].includes(el.localName)) {
      const attributes = Array.from(el.attributes);
      const id = ['embed', 'link', 'id'].map(key => attributes.find(a => a.localName === key)?.value)
        .find(Boolean) || `unresolved-${images.size + 1}`;
      if (!images.has(id)) images.set(id, { id, context: context.trim() });
    }
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 1) visit(child as Element);
    }
    if (el.localName === 'p') context = `${context.trim()} `;
  }
  visit(body);
  return [...images.values()];
}

function localTargets(xml: string): Map<string, string> {
  const paths = new Map<string, string>();
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return paths;
  for (const rel of Array.from(doc.getElementsByTagNameNS('*', 'Relationship'))) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target') ?? '';
    if (!id || rel.getAttribute('TargetMode') === 'External') continue;
    // Resolve package-local raster media only. Never fetch linked resources.
    if (!/^(?:\/word\/|\.\/)?media\/[^/:\\?#]+\.(?:png|jpe?g|gif|webp)$/i.test(target)) continue;
    paths.set(id, target.startsWith('/') ? target.slice(1) : 'word/' + target.replace(/^\.\//, ''));
  }
  return paths;
}

export function pdfPagesToBrief(pages: Array<{ page: number; text: string; imageCount: number }>): BriefDocument {
  const parts: string[] = [];
  const pageStarts: Array<{ page: number; line: number }> = [];
  let line = 1;
  for (const page of pages) {
    const text = page.text.trim();
    if (!text) continue;
    pageStarts.push({ page: page.page, line });
    parts.push(text);
    line += text.split('\n').length + 1;
  }
  const textContent = parts.join('\n\n');
  const hasText = parts.length > 0;
  const images: BriefImage[] = pages
    .filter(page => page.imageCount > 0 || !hasText)
    .map(page => ({
      id: `pdf_page_${page.page}`,
      page: page.page,
      context: page.text.trim().slice(-140) || `Trang ${page.page}`,
    }));
  return {
    textContent,
    images,
    requiresImageReview: images.length > 0,
    ...(pageStarts.length ? { pageStarts } : {}),
  };
}

export async function readBriefDocument(file: File): Promise<BriefDocument> {
  if (/\.pdf$/i.test(file.name)) {
    const { pages } = await extractPdfDocument(file);
    return pdfPagesToBrief(pages);
  }
  if (!/\.docx$/i.test(file.name)) {
    return { textContent: await extractTextFromSkillFile(file), images: [], requiresImageReview: false };
  }
  const { zip, body, textContent } = await readDocxBody(file);
  const images = findImages(body);
  const rels = zip.file('word/_rels/document.xml.rels');
  if (images.length && rels) {
    const targets = localTargets(await rels.async('string'));
    let remaining = 12 * 1024 * 1024;
    for (const image of images) {
      const path = targets.get(image.id);
      if (!path || remaining <= 0) continue;
      const entry = zip.file(path);
      if (!entry) continue;
      const base64 = await entry.async('base64').catch(() => '');
      if (!base64 || base64.length > remaining) continue;
      const format = path.split('.').pop()!.toLowerCase().replace(/^jpg$/, 'jpeg');
      image.previewDataUrl = `data:image/${format};base64,${base64}`;
      remaining -= base64.length;
    }
  }
  // No offline OCR engine in the browser app. Even a successful preview says
  // nothing about which criteria occur in the image or their column order.
  return { textContent, images, requiresImageReview: images.length > 0 };
}
