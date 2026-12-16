import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import { Download, ExternalLink, Eye, Lock, X, ZoomIn, ZoomOut } from 'lucide-react';
import { getSafeExternalUrl } from '../../lib/utils';
import { getAdminAuthHeaders } from '../../services/firestoreService';
import { AttachmentItem } from '../../types/domain';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

interface PdfPreviewModalProps {
  attachment: AttachmentItem | null;
  orderCode?: string;
  isFullyPaid: boolean;
  isAdmin: boolean;
  onClose: () => void;
}

interface RenderedPage {
  pageNumber: number;
  dataUrl: string;
  blurred: boolean;
}

interface DocxPreviewRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  sup?: boolean;
  sub?: boolean;
  isMath?: boolean;
  color?: string;
}

interface DocxPreviewTableCell {
  text: string;
  paragraphs: Array<{
    text: string;
    runs?: DocxPreviewRun[];
    align?: 'left' | 'center' | 'right' | 'justify';
  }>;
  colSpan?: number;
  rowSpan?: number;
  isHeader?: boolean;
  align?: 'left' | 'center' | 'right' | 'justify';
  bgColor?: string;
}

interface DocxPreviewTableRow {
  isHeader?: boolean;
  cells: DocxPreviewTableCell[];
}

interface DocxPreviewBlock {
  text: string;
  runs?: DocxPreviewRun[];
  kind: 'h1' | 'h2' | 'h3' | 'toc' | 'p' | 'table' | 'image' | 'equation';
  leftText?: string;
  rightText?: string;
  listMarker?: string;
  listLevel?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  bold?: boolean;
  fontSizePt?: number;
  indentLeftPx?: number;
  firstLineIndentPx?: number;
  spaceBeforePx?: number;
  spaceAfterPx?: number;
  hasBottomBorder?: boolean;
  rows?: DocxPreviewTableRow[];
  borderless?: boolean;
  imageDataUrl?: string;
  imageWidthPx?: number;
  imageHeightPx?: number;
  imageAlt?: string;
  imageRedacted?: boolean;
}

interface DocxPreviewPage {
  pageNumber: number;
  blurred: boolean;
  blocks: DocxPreviewBlock[];
}

interface DocxPreviewPayload {
  fileName: string;
  defaultFontFamily?: string;
  hasPageBorder?: boolean;
  totalPages: number;
  totalWords: number;
  tablesCount?: number;
  imagesCount?: number;
  equationsCount?: number;
  isLocked: boolean;
  previewLimit: number;
  hiddenPagesCount: number;
  pages: DocxPreviewPage[];
}

function resolveGoogleEmbedPreviewUrl(rawUrl: string): string | null {
  const safe = getSafeExternalUrl(rawUrl);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();
    if (host === 'docs.google.com') {
      const m = parsed.pathname.match(/^\/(document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]+)/);
      if (m) return `https://docs.google.com/${m[1]}/d/${m[2]}/preview`;
    }
    if (host === 'drive.google.com') {
      const m = parsed.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
      const idParam = parsed.searchParams.get('id');
      if (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam)) {
        return `https://drive.google.com/file/d/${idParam}/preview`;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function PdfPreviewModal({
  attachment,
  orderCode,
  isFullyPaid,
  isAdmin,
  onClose,
}: PdfPreviewModalProps) {
  const [pages, setPages] = useState<RenderedPage[]>([]);
  const [docxPreview, setDocxPreview] = useState<DocxPreviewPayload | null>(null);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [originalTotalPages, setOriginalTotalPages] = useState<number>(0);
  const [previewStartPage, setPreviewStartPage] = useState<number>(1);
  const [previewEndPage, setPreviewEndPage] = useState<number>(0);
  const [imageObjectUrl, setImageObjectUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [renderingMore, setRenderingMore] = useState(false);
  const [expectedRenderCount, setExpectedRenderCount] = useState(0);
  const [pdfZoom, setPdfZoom] = useState(100);
  const [error, setError] = useState('');

  const isPaymentLockedForViewer =
    !isAdmin && Boolean(attachment?.isPaymentLocked) && !isFullyPaid;
  const isClearPreviewUnlocked = Boolean(
    attachment?.isPaymentLocked && (attachment?.previewMaxPages || 0) >= 999
  );

  const isTurnitinCappedForViewer =
    !isAdmin && attachment?.category === 'turnitin' && isPaymentLockedForViewer;

  const isPdf =
    Boolean(attachment) &&
    attachment?.sourceType === 'upload' &&
    (attachment.mimeType.includes('pdf') ||
      attachment.name.toLowerCase().endsWith('.pdf'));

  const isDocx =
    Boolean(attachment) &&
    attachment?.sourceType === 'upload' &&
    attachment.fileIdOrUrl.startsWith('/api/files/') &&
    (attachment.mimeType.includes('wordprocessingml') ||
      attachment.name.toLowerCase().endsWith('.docx'));

  const isImage =
    Boolean(attachment) &&
    attachment?.sourceType === 'upload' &&
    (attachment.mimeType.startsWith('image/') ||
      /\.(png|jpe?g|webp|gif)$/i.test(attachment.name));

  const isSpreadsheet =
    Boolean(attachment) &&
    attachment?.sourceType === 'upload' &&
    (attachment.mimeType.includes('spreadsheetml') ||
      attachment.mimeType.includes('ms-excel') ||
      attachment.mimeType === 'text/csv' ||
      /\.(xlsx?|csv)$/i.test(attachment.name));

  useEffect(() => {
    if (!attachment) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attachment, onClose]);

  useEffect(() => {
    if (!attachment) return;
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let createdObjectUrl = '';
    const createdPageUrls: string[] = [];

    setPages([]);
    setDocxPreview(null);
    setTotalPages(0);
    setOriginalTotalPages(0);
    setPreviewStartPage(1);
    setPreviewEndPage(0);
    setRenderingMore(false);
    setExpectedRenderCount(0);
    setPdfZoom(100);
    setImageObjectUrl('');
    setError('');

    if (isPdf) {
      const loadPdf = async () => {
        setLoading(true);
        try {
          const headers = isAdmin ? await getAdminAuthHeaders() : undefined;
          const pdfFetchUrl =
            orderCode && attachment.fileIdOrUrl.startsWith('/api/files/')
              ? `${attachment.fileIdOrUrl}${
                  attachment.fileIdOrUrl.includes('?') ? '&' : '?'
                }orderCode=${encodeURIComponent(orderCode)}`
              : attachment.fileIdOrUrl;
          const resp = await fetch(pdfFetchUrl, { headers });
          if (!resp.ok) {
            const errJson = await resp.json().catch(() => null);
            throw new Error(errJson?.error || 'Không thể tải bản xem trước PDF.');
          }

          const headerOrig = Number(resp.headers.get('X-Original-Pages') || 0);
          const headerStart = Number(resp.headers.get('X-Preview-Start-Page') || 0);
          const headerEnd = Number(resp.headers.get('X-Preview-End-Page') || 0);
          const buffer = await resp.arrayBuffer();
          if (cancelled) return;

          loadingTask = pdfjsLib.getDocument({ data: buffer });
          const pdf = await loadingTask.promise;
          if (cancelled) return;

          const numPages = pdf.numPages;
          const resolvedOriginalTotal = headerOrig > numPages ? headerOrig : numPages;
          setTotalPages(numPages);
          setOriginalTotalPages(resolvedOriginalTotal);

          const isServerTrimmed =
            headerOrig > numPages || (headerStart >= 1 && headerEnd >= headerStart);

          let startOffset = 1;
          let renderFromPdfPage = 1;
          let renderToPdfPage = numPages;
          let clearLimitPdfPage = numPages;

          if (isTurnitinCappedForViewer) {
            const scorePage = Math.max(1, attachment.turnitinScorePage || 1);
            if (isServerTrimmed) {
              startOffset =
                headerStart >= 1
                  ? headerStart
                  : Math.max(1, Math.min(resolvedOriginalTotal, scorePage) - 1);
              const resolvedEnd =
                headerEnd >= startOffset
                  ? headerEnd
                  : Math.min(resolvedOriginalTotal, startOffset + numPages - 1);
              setPreviewStartPage(startOffset);
              setPreviewEndPage(resolvedEnd);
              renderFromPdfPage = 1;
              renderToPdfPage = numPages;
              clearLimitPdfPage = numPages;
            } else {
              const windowStart = Math.max(
                1,
                Math.min(resolvedOriginalTotal, scorePage) - 1
              );
              const windowEnd = Math.min(resolvedOriginalTotal, scorePage + 1);
              setPreviewStartPage(windowStart);
              setPreviewEndPage(windowEnd);
              startOffset = 1;
              renderFromPdfPage = windowStart;
              renderToPdfPage = windowEnd;
              clearLimitPdfPage = windowEnd;
            }
          } else if (isPaymentLockedForViewer) {
            if (isServerTrimmed) {
              startOffset = headerStart >= 1 ? headerStart : 1;
              const resolvedEnd =
                headerEnd >= startOffset ? headerEnd : startOffset + numPages - 1;
              setPreviewStartPage(startOffset);
              setPreviewEndPage(resolvedEnd);
              renderFromPdfPage = 1;
              renderToPdfPage = numPages;
              clearLimitPdfPage = numPages;
            } else {
              const draftLimit = Math.max(1, attachment.previewMaxPages || 2);
              clearLimitPdfPage = Math.min(numPages, draftLimit);
              renderFromPdfPage = 1;
              renderToPdfPage =
                clearLimitPdfPage < numPages
                  ? Math.min(numPages, clearLimitPdfPage + 2)
                  : numPages;
              setPreviewStartPage(1);
              setPreviewEndPage(clearLimitPdfPage);
            }
          } else {
            setPreviewStartPage(1);
            setPreviewEndPage(numPages);
          }

          const totalToRender = Math.max(0, renderToPdfPage - renderFromPdfPage + 1);
          setExpectedRenderCount(totalToRender);
          if (totalToRender > 1) {
            setRenderingMore(true);
          }

          const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
          const targetClearPixelWidth = Math.round(920 * Math.max(2, dpr));

          const canvasToObjectUrl = (canvasEl: HTMLCanvasElement): Promise<string> =>
            new Promise((resolve) => {
              if (typeof canvasEl.toBlob === 'function') {
                canvasEl.toBlob(
                  (blob) => {
                    if (blob) {
                      const url = URL.createObjectURL(blob);
                      createdPageUrls.push(url);
                      resolve(url);
                    } else {
                      resolve(canvasEl.toDataURL('image/png'));
                    }
                  },
                  'image/png'
                );
              } else {
                resolve(canvasEl.toDataURL('image/png'));
              }
            });

          for (let pageNum = renderFromPdfPage; pageNum <= renderToPdfPage; pageNum++) {
            if (cancelled) return;
            const page = await pdf.getPage(pageNum);
            const isBlurredPage = pageNum > clearLimitPdfPage;
            const baseViewport = page.getViewport({ scale: 1 });
            // Render clear pages at crisp HiDPI (2.4x–3.0x, ~1800–2200px wide) so text/tables stay razor-sharp even on Retina & zoom
            const clearScale = Math.min(
              3.0,
              Math.max(
                2.4,
                targetClearPixelWidth / Math.max(1, baseViewport.width)
              )
            );
            const renderScale = isBlurredPage ? 0.75 : clearScale;
            const viewport = page.getViewport({ scale: renderScale });
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d', { alpha: false });
            if (!ctx) continue;
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({
              canvasContext: ctx,
              viewport,
              canvas,
              intent: 'display',
            }).promise;
            const pageUrl = await canvasToObjectUrl(canvas);
            // Release backing bitmap memory immediately after encoding
            canvas.width = 0;
            canvas.height = 0;
            if (cancelled) return;
            const displayPageNumber = isServerTrimmed
              ? startOffset + pageNum - 1
              : pageNum;
            const nextPage: RenderedPage = {
              pageNumber: displayPageNumber,
              dataUrl: pageUrl,
              blurred: isBlurredPage,
            };
            setPages((prev) => [...prev, nextPage]);
            if (pageNum === renderFromPdfPage) {
              setLoading(false);
            }
          }
        } catch (err) {
          if (!cancelled) {
            setError(
              err instanceof Error
                ? err.message
                : 'Không thể hiển thị bản xem trước PDF.'
            );
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
            setRenderingMore(false);
          }
        }
      };

      loadPdf();
    } else if (isDocx) {
      const loadDocx = async () => {
        setLoading(true);
        try {
          const headers = isAdmin ? await getAdminAuthHeaders() : undefined;
          const cleanUrl = attachment.fileIdOrUrl.split('?')[0];
          const docxPreviewUrl = orderCode
            ? `${cleanUrl}/docx-preview?orderCode=${encodeURIComponent(orderCode)}`
            : `${cleanUrl}/docx-preview`;
          const resp = await fetch(docxPreviewUrl, { headers });
          if (!resp.ok) {
            const errJson = await resp.json().catch(() => null);
            throw new Error(
              errJson?.error || 'Không thể tải bản xem trước tệp Word.'
            );
          }
          const data = (await resp.json()) as DocxPreviewPayload;
          if (!cancelled) {
            setDocxPreview(data);
          }
        } catch (err) {
          if (!cancelled) {
            setError(
              err instanceof Error
                ? err.message
                : 'Không thể hiển thị bản xem trước tệp Word.'
            );
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
          }
        }
      };
      loadDocx();
    } else if (isImage) {
      const loadImage = async () => {
        setLoading(true);
        try {
          const headers = isAdmin ? await getAdminAuthHeaders() : undefined;
          const imgParams = new URLSearchParams();
          if (isPaymentLockedForViewer && attachment.fileIdOrUrl.startsWith('/api/files/')) {
            imgParams.set('preview', '1');
          }
          if (orderCode && attachment.fileIdOrUrl.startsWith('/api/files/')) {
            imgParams.set('orderCode', orderCode);
          }
          const imgQs = imgParams.toString();
          const imgUrl = imgQs
            ? `${attachment.fileIdOrUrl}${
                attachment.fileIdOrUrl.includes('?') ? '&' : '?'
              }${imgQs}`
            : attachment.fileIdOrUrl;
          const resp = await fetch(imgUrl, { headers });
          if (!resp.ok) {
            const errJson = await resp.json().catch(() => null);
            throw new Error(errJson?.error || 'Không thể tải bản xem trước hình ảnh.');
          }
          const blob = await resp.blob();
          if (cancelled) return;

          const rawUrl = URL.createObjectURL(blob);
          if (isPaymentLockedForViewer && !isClearPreviewUnlocked) {
            // Render onto protected canvas with subtle diagonal preview watermark
            const img = new Image();
            img.onload = () => {
              if (cancelled) {
                URL.revokeObjectURL(rawUrl);
                return;
              }
              const maxW = 1400;
              const scale = img.width > maxW ? maxW / img.width : 1;
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(img.width * scale));
              canvas.height = Math.max(1, Math.round(img.height * scale));
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                ctx.save();
                const fontSize = Math.max(18, Math.round(canvas.width / 26));
                ctx.font = `700 ${fontSize}px sans-serif`;
                ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
                ctx.lineWidth = 2;
                ctx.textAlign = 'center';
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate(-Math.PI / 6);
                const stepY = fontSize * 4.2;
                const stepX = fontSize * 12;
                for (let y = -canvas.height; y <= canvas.height; y += stepY) {
                  for (let x = -canvas.width; x <= canvas.width; x += stepX) {
                    const label = 'BẢN XEM TRƯỚC · CHƯA THANH TOÁN';
                    ctx.strokeText(label, x, y);
                    ctx.fillText(label, x, y);
                  }
                }
                ctx.restore();
                createdObjectUrl = canvas.toDataURL('image/jpeg', 0.9);
                setImageObjectUrl(createdObjectUrl);
              } else {
                createdObjectUrl = rawUrl;
                setImageObjectUrl(rawUrl);
              }
              URL.revokeObjectURL(rawUrl);
              setLoading(false);
            };
            img.onerror = () => {
              URL.revokeObjectURL(rawUrl);
              if (!cancelled) {
                setError('Không thể hiển thị hình ảnh xem trước.');
                setLoading(false);
              }
            };
            img.src = rawUrl;
            return;
          }

          createdObjectUrl = rawUrl;
          setImageObjectUrl(createdObjectUrl);
          setLoading(false);
        } catch (err) {
          if (!cancelled) {
            setError(
              err instanceof Error
                ? err.message
                : 'Không thể tải bản xem trước hình ảnh.'
            );
            setLoading(false);
          }
        }
      };
      loadImage();
    }

    return () => {
      cancelled = true;
      if (loadingTask) {
        loadingTask.destroy().catch(() => undefined);
      }
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
      for (const u of createdPageUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [attachment, orderCode, isAdmin, isDocx, isImage, isPdf, isPaymentLockedForViewer, isClearPreviewUnlocked, isTurnitinCappedForViewer]);

  if (!attachment) return null;

  const isTurnitin = attachment.category === 'turnitin';
  const canDownload =
    isAdmin || (!isPaymentLockedForViewer && !(isTurnitin && isPaymentLockedForViewer));

  const handleDownload = async () => {
    if (!canDownload) return;
    if (attachment.sourceType === 'url') {
      const safeUrl = getSafeExternalUrl(attachment.fileIdOrUrl);
      if (safeUrl) {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    const downloadParams = new URLSearchParams({ download: '1' });
    if (orderCode && attachment.fileIdOrUrl.startsWith('/api/files/')) {
      downloadParams.set('orderCode', orderCode);
    }
    const downloadUrl = `${attachment.fileIdOrUrl}${
      attachment.fileIdOrUrl.includes('?') ? '&' : '?'
    }${downloadParams.toString()}`;

    if (isAdmin) {
      try {
        const headers = await getAdminAuthHeaders();
        const resp = await fetch(downloadUrl, { headers });
        if (!resp.ok) return;
        const blob = await resp.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = attachment.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      } catch {
        // Ignore transient download cancel
      }
      return;
    }

    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = attachment.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const turnitinScorePage = Math.max(1, attachment.turnitinScorePage || 1);
  const computedTurnitinStart = Math.max(1, turnitinScorePage - 1);
  const computedTurnitinEnd =
    originalTotalPages > 0
      ? Math.min(originalTotalPages, turnitinScorePage + 1)
      : turnitinScorePage + 1;
  const displayStartPage =
    previewEndPage > 0 ? previewStartPage : computedTurnitinStart;
  const displayEndPage =
    previewEndPage > 0 ? previewEndPage : computedTurnitinEnd;

  let headerSubtitle = 'Toàn bộ tài liệu';
  if (isTurnitinCappedForViewer) {
    const windowLabel =
      displayStartPage === displayEndPage
        ? `trang ${displayStartPage}`
        : `từ trang ${displayStartPage} đến trang ${displayEndPage}`;
    headerSubtitle = isPaymentLockedForViewer
      ? `Báo cáo Turnitin/AI · Hiển thị ${windowLabel} · Khóa tải xuống`
      : `Báo cáo Turnitin/AI · Hiển thị ${windowLabel}`;
  } else if (isPaymentLockedForViewer && isClearPreviewUnlocked) {
    headerSubtitle =
      'Cho phép xem rõ toàn bộ nội dung (chỉ khóa tải xuống cho tới khi thanh toán đủ)';
  } else if (isPaymentLockedForViewer) {
    if (isImage) {
      headerSubtitle =
        'Bản xem trước Poster / Hình ảnh (có dấu mờ bảo vệ · khóa tải xuống)';
    } else if (isSpreadsheet) {
      headerSubtitle =
        'Tệp bảng tính Excel / CSV (khóa tải xuống cho tới khi thanh toán đủ)';
    } else {
      const clearPages = Math.max(1, attachment.previewMaxPages || 3);
      headerSubtitle = `Bản xem trước có giới hạn (${clearPages} trang đầu rõ nét · các trang sau làm mờ)`;
    }
  }

  const hiddenPagesCount = Math.max(0, originalTotalPages - pages.length);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={attachment.name}
      className="modal-backdrop fixed inset-0 z-[115] bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
      onContextMenu={(e) => {
        if (!canDownload) e.preventDefault();
      }}
    >
      <div
        className="modal-panel bg-white border border-zinc-200 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-[0_24px_60px_rgb(15,23,42,0.22)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-zinc-200/80 bg-zinc-50/80">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {attachment.name}
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              {headerSubtitle}
              {originalTotalPages > 0 && ` · Tổng ${originalTotalPages} trang`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isPdf && pages.length > 0 && (
              <div className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setPdfZoom((z) => Math.max(75, z - 15))}
                  disabled={pdfZoom <= 75}
                  aria-label="Thu nhỏ trang PDF"
                  className="p-1 text-zinc-600 hover:text-slate-900 hover:bg-zinc-100 rounded disabled:opacity-40"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPdfZoom(100)}
                  title="Đặt lại 100%"
                  className="px-1.5 text-[11px] font-mono font-semibold text-slate-700 hover:text-[#12489B] tabular-nums"
                >
                  {pdfZoom}%
                </button>
                <button
                  type="button"
                  onClick={() => setPdfZoom((z) => Math.min(160, z + 15))}
                  disabled={pdfZoom >= 160}
                  aria-label="Phóng to trang PDF"
                  className="p-1 text-zinc-600 hover:text-slate-900 hover:bg-zinc-100 rounded disabled:opacity-40"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {canDownload && attachment.fileIdOrUrl && (
              <button
                type="button"
                onClick={handleDownload}
                className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] whitespace-nowrap"
              >
                {attachment.sourceType === 'url' ? (
                  <>
                    <ExternalLink className="w-3.5 h-3.5" />
                    Mở liên kết
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    Tải xuống
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng xem trước"
              className="btn-press p-1.5 text-zinc-500 hover:text-slate-900 hover:bg-zinc-200/70 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 bg-zinc-100/90 space-y-5">
          {isPdf && loading && (
            <div className="py-16 text-center text-sm text-zinc-500">
              Đang dựng các trang xem trước...
            </div>
          )}

          {isPdf && error && (
            <div className="bg-white border border-red-200 rounded-xl p-4 text-sm text-[#DC2626]">
              {error}
            </div>
          )}

          {isPdf &&
            !loading &&
            pages.map((p) => (
              <div
                key={p.pageNumber}
                style={{
                  maxWidth: `${Math.round((860 * pdfZoom) / 100)}px`,
                }}
                className="relative bg-white border border-zinc-200 rounded-xl overflow-hidden mx-auto w-full shadow-xs"
              >
                <div className="px-3.5 py-2 border-b border-zinc-100 bg-zinc-50/70 flex items-center justify-between text-xs text-zinc-500 font-mono tabular-nums">
                  <span>Trang {p.pageNumber}</span>
                  {p.blurred && (
                    <span className="inline-flex items-center gap-1 text-[#D97706] font-sans font-medium">
                      <Lock className="w-3 h-3" />
                      Nội dung được bảo vệ
                    </span>
                  )}
                </div>
                <div className="relative select-none">
                  <img
                    src={p.dataUrl}
                    alt={`Trang ${p.pageNumber}`}
                    draggable={false}
                    decoding="async"
                    className={`w-full block ${
                      p.blurred ? 'blur-md opacity-60 pointer-events-none' : ''
                    }`}
                  />
                  {p.blurred && (
                    <div className="absolute inset-0 bg-white/45 flex flex-col items-center justify-center p-6 text-center">
                      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-4 max-w-sm space-y-2 shadow-sm">
                        <Lock className="w-5 h-5 text-[#12489B] mx-auto" />
                        <p className="text-sm font-semibold text-slate-900">
                          {isTurnitinCappedForViewer && !isPaymentLockedForViewer
                            ? 'Giới hạn xem báo cáo Turnitin / AI'
                            : 'Trang này đang được làm mờ'}
                        </p>
                        <p className="text-xs text-zinc-600 leading-relaxed">
                          {isTurnitinCappedForViewer && !isPaymentLockedForViewer
                            ? `Hệ thống chỉ hiển thị cửa sổ từ trang ${displayStartPage} đến trang ${displayEndPage} xung quanh tỷ lệ % để bảo mật báo cáo.`
                            : 'Vui lòng hoàn tất thanh toán số tiền còn lại để mở khóa toàn bộ bài làm và tải tệp gốc.'}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}

          {isPdf && renderingMore && pages.length < expectedRenderCount && (
            <div className="py-4 text-center text-xs font-medium text-zinc-500">
              Đang dựng nét trang tiếp theo ({pages.length}/{expectedRenderCount})...
            </div>
          )}

          {isPdf && !loading && !renderingMore && hiddenPagesCount > 0 && (
            <div className="bg-white border border-amber-200 rounded-xl p-6 max-w-3xl mx-auto text-center space-y-2">
              <Lock className="w-5 h-5 text-[#D97706] mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                {isTurnitinCappedForViewer
                  ? `Còn ${hiddenPagesCount} trang khác nằm ngoài cửa sổ xem trước`
                  : `Còn ${hiddenPagesCount} trang tiếp theo đang được bảo vệ`}
              </p>
              <p className="text-xs text-zinc-600 leading-relaxed max-w-md mx-auto">
                {isTurnitinCappedForViewer
                  ? isPaymentLockedForViewer
                    ? 'Hệ thống chỉ hiển thị giới hạn các trang xung quanh tỷ lệ % Turnitin/AI. Hoàn tất thanh toán để mở khóa tải tệp gốc.'
                    : 'Máy chủ chỉ trả về giới hạn các trang xung quanh tỷ lệ % Turnitin/AI.'
                  : 'Hoàn tất thanh toán số tiền còn lại để mở khóa toàn bộ các trang và tải tệp gốc.'}
              </p>
            </div>
          )}

          {isImage && loading && (
            <div className="py-16 text-center text-sm text-zinc-500">
              Đang tải bản xem trước Poster / Hình ảnh...
            </div>
          )}

          {isImage && error && (
            <div className="bg-white border border-red-200 rounded-xl p-4 text-sm text-[#DC2626] max-w-2xl mx-auto">
              {error}
            </div>
          )}

          {isImage && !loading && !error && imageObjectUrl && (
            <div className="space-y-3 max-w-3xl mx-auto">
              {isPaymentLockedForViewer && !isClearPreviewUnlocked && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-900">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Lock className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                    <span>
                      Đang xem trước Poster / Ảnh có dấu mờ bảo vệ. Hoàn tất thanh toán để mở khóa tải bản gốc sắc nét.
                    </span>
                  </span>
                </div>
              )}
              <div
                onContextMenu={(e) => {
                  if (isPaymentLockedForViewer) e.preventDefault();
                }}
                onDragStart={(e) => {
                  if (isPaymentLockedForViewer) e.preventDefault();
                }}
                className={`relative bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-xs ${
                  isPaymentLockedForViewer ? 'select-none' : ''
                }`}
              >
                <img
                  src={imageObjectUrl}
                  alt={attachment.name}
                  draggable={!isPaymentLockedForViewer}
                  onContextMenu={(e) => {
                    if (isPaymentLockedForViewer) e.preventDefault();
                  }}
                  className="w-full block"
                />
                {isPaymentLockedForViewer && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none select-none absolute inset-0 flex flex-col justify-between p-3 sm:p-4"
                  >
                    <div className="flex justify-end">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-900/55 text-white/90 text-[10px] font-semibold tracking-wide backdrop-blur-[1px]">
                        <Lock className="w-2.5 h-2.5" />
                        <span>ASSIGNMART PREVIEW · KHÓA TẢI XUỐNG</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-center opacity-25 -rotate-12">
                      <span className="px-4 py-1.5 rounded-lg border border-slate-700/40 bg-white/30 text-slate-900 font-mono text-xs sm:text-sm font-bold tracking-widest uppercase">
                        XEM TRƯỚC · CHỜ THANH TOÁN
                      </span>
                    </div>
                    <div className="flex justify-start">
                      <span className="px-2 py-0.5 rounded bg-slate-900/45 text-white/85 text-[10px] font-mono">
                        Chỉ xem trực tuyến
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {isDocx && loading && (
            <div className="py-16 text-center text-sm text-zinc-600">
              Đang dựng bản xem trước tài liệu Word (.DOCX)...
            </div>
          )}

          {isDocx && error && (
            <div className="bg-white border border-red-200 rounded-xl p-4 text-sm text-[#DC2626] max-w-2xl mx-auto">
              {error}
            </div>
          )}

          {isDocx && !loading && !error && docxPreview && (
            <div className="space-y-6 max-w-[820px] mx-auto">
              {/* Compact Word Document Meta Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-xl bg-white border border-zinc-200/90 text-xs text-zinc-600 shadow-2xs">
                <div className="flex items-center gap-2 font-medium text-slate-800">
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-[#12489B] border border-blue-200/70 font-mono text-[11px] font-semibold">
                    .DOCX
                  </span>
                  <span>
                    ~{docxPreview.totalWords.toLocaleString('vi-VN')} từ ·{' '}
                    {docxPreview.totalPages} trang ·{' '}
                    {docxPreview.defaultFontFamily || 'Times New Roman'}
                    {Boolean(docxPreview.tablesCount) && ` · ${docxPreview.tablesCount} bảng`}
                    {Boolean(docxPreview.imagesCount) && ` · ${docxPreview.imagesCount} hình`}
                    {Boolean(docxPreview.equationsCount) && ` · ${docxPreview.equationsCount} công thức`}
                  </span>
                </div>
                {docxPreview.isLocked ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200/80 px-2.5 py-0.5 rounded-full">
                    <Lock className="w-3 h-3" />
                    <span>
                      Xem rõ {Math.min(docxPreview.previewLimit, docxPreview.totalPages)}/{docxPreview.totalPages} trang đầu · Các trang sau làm mờ
                    </span>
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 rounded-full">
                    Đã mở khóa toàn bộ
                  </span>
                )}
              </div>

              {/* Rendered Authentic A4 Word Sheets (3 clear pages + blurred masked remaining pages) */}
              {docxPreview.pages.map((pageObj, pageIdx) => {
                const blocks = pageObj.blocks || [];
                const isBlurred = Boolean(pageObj.blurred) && !isClearPreviewUnlocked;
                const isCoverSheet =
                  pageIdx === 0 &&
                  blocks.length <= 16 &&
                  !blocks.some((b) => b.kind === 'table' && !b.borderless) &&
                  blocks.filter((b) => b.align === 'center').length >= 2;
                const docFont = docxPreview.defaultFontFamily
                  ? `"${docxPreview.defaultFontFamily}", "Times New Roman", Georgia, serif`
                  : '"Times New Roman", Georgia, serif';

                const renderRunList = (runs: DocxPreviewRun[] | undefined, fallbackText: string) => {
                  if (!runs || runs.length === 0) return fallbackText;
                  return runs.map((run, rIdx) => {
                    const style: React.CSSProperties = {
                      fontWeight: run.bold ? 700 : undefined,
                      fontStyle: run.italic ? 'italic' : undefined,
                      textDecoration: [
                        run.underline ? 'underline' : '',
                        run.strike ? 'line-through' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined,
                      color: run.color || undefined,
                      fontFamily: run.isMath
                        ? '"Cambria Math", "Times New Roman", Georgia, serif'
                        : undefined,
                    };
                    if (run.sup) {
                      return (
                        <sup key={rIdx} style={style}>
                          {run.text}
                        </sup>
                      );
                    }
                    if (run.sub) {
                      return (
                        <sub key={rIdx} style={style}>
                          {run.text}
                        </sub>
                      );
                    }
                    return (
                      <span key={rIdx} style={style}>
                        {run.text}
                      </span>
                    );
                  });
                };

                const renderRuns = (block: DocxPreviewBlock) =>
                  renderRunList(block.runs, block.text);

                // Detect cover sheet & split into balanced Top / Middle / Bottom zones
                const coverDateIdx =
                  isCoverSheet && blocks.length >= 3 ? blocks.length - 1 : -1;
                const coverTopBlocks = isCoverSheet
                  ? blocks.slice(
                      0,
                      Math.max(
                        0,
                        blocks.findIndex(
                          (b, idx) =>
                            idx > 0 &&
                            (b.kind === 'h1' ||
                              (b.fontSizePt && b.fontSizePt >= 15) ||
                              b.text.length > 55)
                        )
                      )
                    )
                  : [];
                const coverMiddleBlocks = isCoverSheet
                  ? blocks.slice(
                      coverTopBlocks.length,
                      coverDateIdx > coverTopBlocks.length
                        ? coverDateIdx
                        : blocks.length
                    )
                  : [];
                const coverBottomBlock =
                  isCoverSheet && coverDateIdx > coverTopBlocks.length
                    ? blocks[coverDateIdx]
                    : null;

                const renderBlockNode = (block: DocxPreviewBlock, bIdx: number) => {
                  const alignClass =
                    block.align === 'center'
                      ? 'text-center'
                      : block.align === 'right'
                      ? 'text-right'
                      : block.align === 'justify'
                      ? 'text-justify'
                      : 'text-left';

                  // Embedded Word Table (<w:tbl>) preserving colSpan, rowSpan, shading, headers & borderless grids
                  if (block.kind === 'table' && block.rows && block.rows.length > 0) {
                    const isBorderless = Boolean(block.borderless);
                    return (
                      <div key={bIdx} className="my-3.5 overflow-x-auto">
                        <table
                          className={`w-full border-collapse text-[13px] sm:text-[13.5px] leading-[1.45] text-slate-900 ${
                            isBorderless ? '' : 'border border-slate-700/80'
                          }`}
                        >
                          <tbody>
                            {block.rows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                {row.cells.map((cell, cIdx) => {
                                  const CellTag = cell.isHeader ? 'th' : 'td';
                                  const cellAlignClass =
                                    cell.align === 'center'
                                      ? 'text-center'
                                      : cell.align === 'right'
                                      ? 'text-right'
                                      : cell.align === 'justify'
                                      ? 'text-justify'
                                      : 'text-left';
                                  return (
                                    <CellTag
                                      key={cIdx}
                                      colSpan={cell.colSpan}
                                      rowSpan={cell.rowSpan}
                                      style={{
                                        backgroundColor:
                                          cell.bgColor ||
                                          (!isBorderless && cell.isHeader
                                            ? '#F1F5F9'
                                            : undefined),
                                      }}
                                      className={`align-top whitespace-pre-line break-words ${
                                        isBorderless
                                          ? 'px-2 py-1'
                                          : 'border border-slate-700/75 px-2.5 py-1.5'
                                      } ${
                                        cell.isHeader ? 'font-bold text-slate-950' : 'font-normal'
                                      } ${cellAlignClass}`}
                                    >
                                      {cell.paragraphs && cell.paragraphs.length > 0 ? (
                                        <div className="space-y-1">
                                          {cell.paragraphs.map((cp, pIdx) => (
                                            <div
                                              key={pIdx}
                                              className={
                                                cp.align === 'center'
                                                  ? 'text-center'
                                                  : cp.align === 'right'
                                                  ? 'text-right'
                                                  : cp.align === 'justify'
                                                  ? 'text-justify'
                                                  : 'text-left'
                                              }
                                            >
                                              {renderRunList(cp.runs, cp.text)}
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        cell.text || '\u00A0'
                                      )}
                                    </CellTag>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  }

                  // Embedded Word Figure / Chart Image (<w:drawing> / <v:imagedata>)
                  if (block.kind === 'image') {
                    if (block.imageDataUrl && !block.imageRedacted) {
                      return (
                        <figure key={bIdx} className="my-3 flex flex-col items-center">
                          <img
                            src={block.imageDataUrl}
                            alt={block.imageAlt || 'Hình ảnh trong tài liệu'}
                            draggable={false}
                            decoding="async"
                            style={{
                              maxWidth: block.imageWidthPx
                                ? `${Math.min(680, block.imageWidthPx)}px`
                                : '100%',
                            }}
                            className="w-auto max-w-full max-h-[540px] object-contain border border-zinc-200/80 rounded bg-white"
                          />
                        </figure>
                      );
                    }
                    return (
                      <div
                        key={bIdx}
                        style={{
                          height: block.imageHeightPx
                            ? `${Math.max(72, Math.min(220, block.imageHeightPx))}px`
                            : '110px',
                        }}
                        className="my-3 rounded-lg border border-dashed border-zinc-300 bg-zinc-50 flex items-center justify-center text-xs font-sans text-zinc-500 px-4 text-center"
                      >
                        {block.imageRedacted
                          ? 'Hình ảnh / Biểu đồ đang được bảo vệ hoặc định dạng Vector EMF/WMF (tải tệp gốc để xem đầy đủ)'
                          : block.text}
                      </div>
                    );
                  }

                  // Standalone OMML Word Equation (<m:oMathPara>)
                  if (block.kind === 'equation') {
                    return (
                      <div
                        key={bIdx}
                        style={{
                          fontFamily: '"Cambria Math", "Times New Roman", Georgia, serif',
                        }}
                        className="my-3 py-2 px-4 rounded-lg bg-slate-50/80 border border-slate-200/70 text-center text-[15px] sm:text-[16px] italic text-slate-900 overflow-x-auto"
                      >
                        {renderRuns(block)}
                      </div>
                    );
                  }

                  // Table of Contents row with authentic right-aligned dotted leader
                  if (block.kind === 'toc') {
                    return (
                      <div
                        key={bIdx}
                        style={{
                          paddingLeft: block.indentLeftPx
                            ? `${block.indentLeftPx}px`
                            : undefined,
                          marginTop: block.bold ? '8px' : '2px',
                        }}
                        className={`flex items-baseline gap-2 text-[13.5px] sm:text-[14.5px] leading-6 text-slate-900 ${
                          block.bold ? 'font-bold' : 'font-normal'
                        }`}
                      >
                        <span className="shrink-0 max-w-[85%] break-words">
                          {block.leftText}
                        </span>
                        <span className="flex-1 border-b border-dotted border-zinc-400/90 translate-y-[-3px] min-w-[16px]" />
                        <span className="shrink-0 font-mono text-[13px] tabular-nums text-slate-700">
                          {block.rightText}
                        </span>
                      </div>
                    );
                  }

                  const fontPx = block.fontSizePt
                    ? Math.max(
                        12,
                        Math.min(24, Math.round(block.fontSizePt * 1.25))
                      )
                    : block.kind === 'h1'
                    ? 18
                    : block.kind === 'h2'
                    ? 16
                    : 14.5;

                  // On cover page, render short "Label: Value" metadata lines cleanly aligned in 2 columns
                  if (
                    isCoverSheet &&
                    block.kind === 'p' &&
                    block.align !== 'center' &&
                    !block.listMarker &&
                    block.text.length <= 90 &&
                    block.text.includes(':') &&
                    block.text.indexOf(':') < 28
                  ) {
                    const colonIdx = block.text.indexOf(':');
                    const labelPart = block.text.slice(0, colonIdx + 1).trim();
                    const valuePart = block.text.slice(colonIdx + 1).trim();
                    return (
                      <div
                        key={bIdx}
                        style={{ fontSize: `${fontPx}px` }}
                        className="grid grid-cols-[150px_1fr] sm:grid-cols-[180px_1fr] gap-3 text-left text-slate-900 leading-relaxed max-w-xl mx-auto"
                      >
                        <span className="font-semibold text-slate-700">
                          {labelPart}
                        </span>
                        <span className="font-medium text-slate-900">
                          {valuePart}
                        </span>
                      </div>
                    );
                  }

                  if (block.listMarker) {
                    const listIndent =
                      (block.listLevel || 0) * 20 + (block.indentLeftPx ? Math.min(24, block.indentLeftPx) : 8);
                    return (
                      <div
                        key={bIdx}
                        style={{
                          fontSize: `${fontPx}px`,
                          paddingLeft: `${listIndent}px`,
                          marginTop: block.spaceBeforePx
                            ? `${block.spaceBeforePx}px`
                            : undefined,
                          marginBottom: block.spaceAfterPx
                            ? `${block.spaceAfterPx}px`
                            : undefined,
                        }}
                        className={`flex items-baseline gap-2 text-slate-900 leading-[1.7] whitespace-pre-line ${
                          block.bold ? 'font-bold' : ''
                        } ${alignClass}`}
                      >
                        <span className="shrink-0 font-normal text-slate-800 select-none">
                          {block.listMarker}
                        </span>
                        <div className="flex-1 min-w-0">{renderRuns(block)}</div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={bIdx}
                      style={{
                        fontSize: `${fontPx}px`,
                        paddingLeft: block.indentLeftPx
                          ? `${block.indentLeftPx}px`
                          : undefined,
                        textIndent:
                          block.kind === 'p' && block.firstLineIndentPx
                            ? `${block.firstLineIndentPx}px`
                            : undefined,
                        marginTop: block.spaceBeforePx
                          ? `${block.spaceBeforePx}px`
                          : block.kind === 'h1'
                          ? '12px'
                          : undefined,
                        marginBottom: block.spaceAfterPx
                          ? `${block.spaceAfterPx}px`
                          : undefined,
                      }}
                      className={`text-slate-900 whitespace-pre-line break-words ${
                        block.kind === 'h1' || block.kind === 'h2' || block.bold
                          ? 'font-bold leading-snug'
                          : 'leading-[1.75]'
                      } ${
                        block.hasBottomBorder
                          ? 'border-b border-zinc-300 pb-2 mb-3'
                          : ''
                      } ${alignClass}`}
                    >
                      {renderRuns(block)}
                    </div>
                  );
                };

                return (
                  <div
                    key={pageObj.pageNumber || pageIdx}
                    onContextMenu={(e) => {
                      if (docxPreview.isLocked) e.preventDefault();
                    }}
                    className={`relative bg-white border border-zinc-300/90 rounded-sm shadow-md mx-auto flex flex-col justify-between min-h-[760px] sm:min-h-[980px] px-8 sm:px-16 py-10 sm:py-14 overflow-hidden ${
                      docxPreview.isLocked ? 'select-none' : ''
                    }`}
                    style={{ fontFamily: docFont }}
                  >
                    {/* Cover page balanced 3-zone frame OR regular body flow */}
                    <div
                      className={`flex-1 flex flex-col ${
                        isBlurred
                          ? 'blur-[6px] opacity-70 pointer-events-none select-none'
                          : ''
                      } ${
                        isCoverSheet
                          ? `justify-between py-6 ${
                              docxPreview.hasPageBorder
                                ? 'border-[3px] border-double border-[#0B2559]/75 px-6 sm:px-10 py-10'
                                : ''
                            }`
                          : ''
                      }`}
                    >
                      {isCoverSheet ? (
                        <>
                          {/* Top zone: University / Faculty / Doc Type */}
                          <div className="space-y-2.5 text-center">
                            {coverTopBlocks.map((b, i) => renderBlockNode(b, i))}
                          </div>

                          {/* Middle zone: Topic Title & Metadata */}
                          <div className="space-y-5 my-auto py-8">
                            {coverMiddleBlocks.map((b, i) =>
                              renderBlockNode(b, coverTopBlocks.length + i)
                            )}
                          </div>

                          {/* Bottom zone: Location & Date */}
                          {coverBottomBlock && (
                            <div className="pt-4 text-center">
                              {renderBlockNode(coverBottomBlock, coverDateIdx)}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="space-y-2.5">
                          {blocks.map((block, bIdx) =>
                            renderBlockNode(block, bIdx)
                          )}
                        </div>
                      )}
                    </div>

                    {/* Frosted Lock Overlay on Blurred Pages */}
                    {isBlurred && (
                      <div className="absolute inset-0 flex items-center justify-center bg-white/30 backdrop-blur-[1.5px] p-6 font-sans">
                        <div className="bg-white/95 border border-zinc-200/95 rounded-2xl shadow-lg px-6 py-5 max-w-sm text-center space-y-2">
                          <div className="w-9 h-9 rounded-full bg-blue-50 border border-blue-100 flex items-center justify-center mx-auto">
                            <Lock className="w-4.5 h-4.5 text-[#12489B]" />
                          </div>
                          <p className="text-xs font-bold text-slate-900">
                            Trang {pageIdx + 1} / {docxPreview.totalPages} đang được bảo vệ
                          </p>
                          <p className="text-[11px] text-zinc-500 leading-relaxed">
                            Hoàn tất thanh toán phần còn lại để xem rõ nội dung trang này và tải tệp Word (.DOCX) gốc.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Clean Page Number Footer (no raw filename, omitted on Cover Page) */}
                    {!isCoverSheet && (
                      <div className="pt-5 mt-6 flex items-center justify-center font-sans text-[11px] text-slate-500">
                        <span className="font-mono font-medium text-zinc-500">
                          Trang {pageIdx + 1} / {docxPreview.totalPages}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Payment Lock Banner for Remaining Hidden Pages */}
              {docxPreview.hiddenPagesCount > 0 && (
                <div className="bg-white border border-zinc-200 rounded-xl p-6 text-center space-y-2.5 shadow-xs">
                  <div className="w-10 h-10 rounded-full bg-blue-50 border border-blue-100 flex items-center justify-center mx-auto">
                    <Lock className="w-5 h-5 text-[#12489B]" />
                  </div>
                  <p className="text-sm font-bold text-slate-900">
                    Còn {docxPreview.hiddenPagesCount} trang tiếp theo đang được bảo vệ
                  </p>
                  <p className="text-xs text-zinc-600 leading-relaxed max-w-md mx-auto">
                    Hoàn tất thanh toán phần còn lại để tự động mở khóa toàn bộ bài làm và tải tệp Word (.DOCX) gốc.
                  </p>
                </div>
              )}
            </div>
          )}

          {!isPdf && !isDocx && !isImage && (() => {
            const googleEmbedUrl =
              !isPaymentLockedForViewer && attachment.sourceType === 'url'
                ? resolveGoogleEmbedPreviewUrl(attachment.fileIdOrUrl)
                : null;
            if (googleEmbedUrl) {
              return (
                <div className="space-y-3 max-w-5xl mx-auto">
                  <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-xs">
                    <iframe
                      src={googleEmbedUrl}
                      title={attachment.name}
                      className="w-full h-[74vh] min-h-[560px] border-0 bg-white"
                      sandbox="allow-scripts allow-same-origin allow-popups"
                    />
                  </div>
                  {canDownload && (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={handleDownload}
                        className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Mở trực tiếp trên Google Docs / Drive
                      </button>
                    </div>
                  )}
                </div>
              );
            }
            return (
            <div className="bg-white border border-zinc-200 rounded-xl p-8 max-w-lg mx-auto text-center space-y-3">
              <Eye className="w-6 h-6 text-zinc-400 mx-auto" />
              <h4 className="text-sm font-semibold text-slate-900">
                {attachment.name}
              </h4>
              {isPaymentLockedForViewer ? (
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Tệp tài liệu này đang ở chế độ khóa tải xuống cho tới khi hoàn tất thanh toán.
                </p>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-zinc-600">
                    {isSpreadsheet
                      ? 'Tệp bảng tính Excel/CSV sẵn sàng tải xuống để mở bằng Microsoft Excel hoặc Google Sheets.'
                      : `Nhấn nút bên dưới để ${attachment.sourceType === 'url' ? 'mở liên kết ngoài' : 'tải tệp xuống'}.`}
                  </p>
                  {canDownload && (
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg"
                    >
                      {attachment.sourceType === 'url' ? (
                        <>
                          <ExternalLink className="w-3.5 h-3.5" />
                          Mở link ngoài
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" />
                          Tải tệp xuống
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>
            );
          })()}
        </div>
      </div>
    </div>,
    document.body
  );
}
