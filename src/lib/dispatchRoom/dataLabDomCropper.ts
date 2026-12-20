import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { toPng } from 'html-to-image';
import type { FullStatsAnalysis } from '../../types/dataLab';
import {
  DATALAB_TABLE_CAPTURE_IDS,
  DataLabStatTables,
} from '../../components/admin/DataLabStatTables';
import type { CroppedVisualAsset } from './types';

const TABLE_CAPTIONS: Record<(typeof DATALAB_TABLE_CAPTURE_IDS)[number], string> = {
  'table-1-cronbach':
    'Bảng 1. Kiểm định độ tin cậy thang đo (Cronbach\'s Alpha) và thống kê mô tả',
  'table-2-correlation': 'Bảng 2. Ma trận tương quan Pearson',
  'table-3-regression': 'Bảng 3. Kết quả hồi quy tuyến tính đa biến',
  'table-4-group-tests':
    'Bảng 4. Kiểm định khác biệt theo nhân khẩu học (T-Test và One-Way ANOVA)',
};

function dataUrlSizeBytes(dataUrl: string): number {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.floor((b64.length * 3) / 4);
}

/**
 * Renders the REAL DataLabStatTables cards (same component DataLabView Tab 3 uses)
 * inside an off-screen host, then crops each <section data-datalab-capture> to a
 * crisp PNG. No re-drawn tables: pixels come from the live DOM cards.
 */
export async function cropDataLabTables(
  analysis: FullStatsAnalysis,
  opts: { pixelRatio?: number; tagStart?: number } = {}
): Promise<CroppedVisualAsset[]> {
  if (typeof document === 'undefined') {
    throw new Error('Cắt ảnh bảng Data Lab chỉ chạy được trong trình duyệt.');
  }
  const pixelRatio = opts.pixelRatio ?? 3;
  const host = document.createElement('div');
  host.setAttribute('data-dispatch-capture-host', '1');
  host.style.cssText =
    "position:fixed;left:-20000px;top:0;width:1120px;padding:12px;background:#ffffff;font-family:'Segoe UI',Roboto,Arial,sans-serif;pointer-events:none;z-index:-1;";
  const inner = document.createElement('div');
  inner.className = 'space-y-5';
  host.appendChild(inner);
  document.body.appendChild(host);
  const root = createRoot(inner);
  const out: CroppedVisualAsset[] = [];
  try {
    flushSync(() => {
      root.render(createElement(DataLabStatTables, { analysis }));
    });
    if ('fonts' in document) {
      try {
        await (document as Document & { fonts: FontFaceSet }).fonts.ready;
      } catch {
        // ignore
      }
    }
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    let tagNo = opts.tagStart ?? 1;
    for (const id of DATALAB_TABLE_CAPTURE_IDS) {
      const node = inner.querySelector<HTMLElement>(`[data-datalab-capture="${id}"]`);
      if (!node) continue; // e.g. regression/group tests absent for this dataset
      const dataUrl = await toPng(node, {
        pixelRatio,
        backgroundColor: '#ffffff',
        cacheBust: false,
        skipFonts: true,
      });
      const rect = node.getBoundingClientRect();
      out.push({
        id: `crop_${id}`,
        tag: `IMG_${tagNo}`,
        fileName: `${id}.png`,
        caption: TABLE_CAPTIONS[id],
        sourceKind: 'datalab_table_crop',
        mimeType: 'image/png',
        dataUrl,
        width: Math.round(rect.width * pixelRatio),
        height: Math.round(rect.height * pixelRatio),
        sizeBytes: dataUrlSizeBytes(dataUrl),
      });
      tagNo += 1;
    }
  } finally {
    root.unmount();
    host.remove();
  }
  return out;
}
