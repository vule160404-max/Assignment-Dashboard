import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import {
  ArrowRight, BookOpen, CheckCircle2, Download, FileCode2, FileText, Image,
  Layers, RefreshCw, ShieldCheck, Sigma, SlidersHorizontal, Sparkles, Table2, Upload, Wand2,
} from 'lucide-react';
import {
  UNIVERSITY_PRESETS, buildSampleMessyDocx, createDefaultFormatterConfig, parseSchoolGuidelineText,
  type CitationToolMode, type CoverHandlingMode, type FormattedWordOutput, type FrontMatterNumbering,
  type ReferenceStandard, type UniversityPresetId, type WordAuditReport, type WordFormatterConfig,
} from '../../lib/wordFormatter/typesAndPresets';
import { VN_UNIVERSITIES, type VnUniversityPreset } from '../../lib/wordFormatter/vnUniversities';
import { analyzeRawWordDocument, formatWordDocument } from '../../lib/wordFormatter/wordFormatterEngine';

interface ClientWordFormatterViewProps {
  onOpenChecker?: () => void;
  onToast: (msg: string) => void;
}

const PRESET_KEYS: Exclude<UniversityPresetId, 'custom'>[] = ['vn_moet', 'vn_thesis', 'apa7', 'harvard', 'ieee', 'nd30', 'exam', 'journal'];
const INPUT_CLS = 'w-full rounded-lg border border-[#C8D8F0] bg-white px-2.5 py-1.5 text-xs text-[#0A162E] focus:border-[#12489B] focus:outline-none';
const MARGIN_SIDES = [['top', 'Trên'], ['bottom', 'Dưới'], ['left', 'Trái'], ['right', 'Phải']] as const;
const COVER_INPUTS = [
  ['university', 'Tên trường'], ['faculty', 'Khoa / Viện'], ['docType', 'Loại bài'], ['title', 'Tên đề tài'],
  ['studentName', 'Họ tên SV'], ['studentId', 'MSSV'], ['supervisor', 'GVHD'], ['className', 'Lớp / Khóa'],
] as const;
const ELEMENT_TOGGLES = [
  ['autoFitTablesAndRepeatHeader', 'Chống tràn bảng + lặp tiêu đề khi sang trang'],
  ['autoCaptionTablesAndFigures', 'Tự đánh Caption Hình/Bảng'],
  ['normalizeMathAndEquations', 'Căn chỉnh công thức (MathType / LaTeX)'],
  ['cleanWhitespaceAndOrphans', 'Dọn khoảng trắng thừa + chống tiêu đề mồ côi'],
  ['pageBreakMajorChapters', 'Ngắt trang trước mỗi Chương lớn'],
  ['preserveLandscape', 'Giữ nguyên trang nằm ngang (bảng rộng)'],

] as const;
const TABLE_REVIEW_LABELS: Record<string, string> = {
  container: 'bảng nằm trong vùng chứa', floating: 'bảng nổi có vị trí riêng',
  page: 'không xác định được khổ trang', definition: 'thiếu cấu trúc bảng',
  indent: 'thụt bảng không quy đổi được', width: 'chiều rộng cột không an toàn',
  rows: 'cấu trúc hàng hoặc ô không an toàn',
};
function downloadBlob(blob: Blob | string, filename: string, mime?: string) {
  const b = typeof blob === 'string' ? new Blob([blob], { type: mime ?? 'text/plain;charset=utf-8' }) : blob;
  const url = URL.createObjectURL(b);
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ToggleRow = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <div className="flex items-center justify-between gap-3 py-1 select-none">
    <span
      onClick={() => onChange(!checked)}
      className="text-xs text-[#334155] leading-snug cursor-pointer"
    >
      {label}
    </span>
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`btn-press relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${checked ? 'bg-[#12489B]' : 'bg-[#CBD5E1]'}`}>
      <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4.5' : 'translate-x-1'}`} />
    </button>
  </div>
);

const SelectField = ({ label, value, onChange, options }: {
  label: string; value: string | number; onChange: (v: string) => void; options: readonly [string | number, string][];
}) => (
  <label className="block space-y-1 text-[11px] text-[#475874]">
    <span>{label}</span>
    <select className={INPUT_CLS} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, text]) => <option key={String(v)} value={v}>{text}</option>)}
    </select>
  </label>
);

const SettingCard = ({ icon, title, open, onToggle, children }: {
  icon: ReactNode; title: string; open: boolean; onToggle: () => void; children: ReactNode;
}) => (
  <div className="rounded-xl border border-[#D5E2F6] bg-white shadow-[0_2px_10px_rgba(11,37,89,0.03)] overflow-hidden">
    <button type="button" aria-expanded={open} onClick={onToggle} className="btn-press w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[#F5F8FE] transition-colors">
      <span className="flex items-center gap-2 text-xs font-semibold text-[#0B2559]"><span className="text-[#12489B]">{icon}</span>{title}</span>
      <span className="text-[11px] font-medium text-[#64748B]">{open ? 'Thu gọn' : 'Mở'}</span>
    </button>
    {open && <div className="px-3.5 pb-3.5 pt-1 border-t border-[#EEF3FB] space-y-2">{children}</div>}
  </div>
);

export function ClientWordFormatterView({ onOpenChecker, onToast }: ClientWordFormatterViewProps) {
  const [config, setConfig] = useState<WordFormatterConfig>(() => createDefaultFormatterConfig('vn_moet'));
  const [openCard, setOpenCard] = useState<'layout' | 'sections' | 'elements' | 'refs' | null>('layout');
  const [showParser, setShowParser] = useState(false);
  const [guidelineText, setGuidelineText] = useState('');
  const [detectedBadges, setDetectedBadges] = useState<string[]>([]);
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [audit, setAudit] = useState<WordAuditReport | null>(null);
  const [formatting, setFormatting] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, label: '' });
  const [result, setResult] = useState<FormattedWordOutput | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanSeqRef = useRef(0);

  const [safeMode,setSafeMode]=useState(true);
  const docx=inputMode==='file' && !!pickedFile?.name.match(/\.docx$/i);
  const safe=docx && safeMode;
  useEffect(()=>setResult(null),[config,safeMode,inputMode,pickedFile,rawText]);
  const patchConfig = (patch: Partial<WordFormatterConfig>) =>
    setConfig((prev) => ({ ...prev, ...patch, presetId: patch.presetId ?? 'custom' }));

  const applyPreset = (id: Exclude<UniversityPresetId, 'custom'>) => {
    const p = UNIVERSITY_PRESETS[id];
    setConfig((prev) => ({
      ...prev,
      ...p.config,
      marginsCm: { ...p.config.marginsCm },
      headingSizesPt: { ...p.config.headingSizesPt },
      universityId: undefined,
      presetId: id,
    }));
    setDetectedBadges([]);
    onToast(`Đã áp dụng chuẩn ${p.badge}`);
  };

  const applyVnUniversity = (u: VnUniversityPreset) => {
    const base = UNIVERSITY_PRESETS.vn_thesis.config;
    setConfig((prev) => ({
      ...prev,
      ...base,
      presetId: 'custom',
      universityId: u.id,
      marginsCm: { ...u.marginsCm },
      fontSizePt: u.fontSizePt,
      headingSizesPt: { ...u.headingSizesPt },
      lineSpacing: u.lineSpacing,
      firstLineIndentCm: u.firstLineIndentCm,
      pageNumberPosition: u.pageNumberPosition,
      pageNumberAlign: u.pageNumberPosition === 'bottom_right' ? 'right' : 'center',
      referenceStandard: u.referenceStandard,
      maxHeadingDepth: u.maxHeadingDepth,
    }));
    onToast(`Đã áp dụng quy chuẩn ${u.shortName} (${u.badge})`);
  };

  const handleParseGuideline = () => {
    if (!guidelineText.trim()) return onToast('Vui lòng dán đoạn quy định của trường trước.');
    const { patch, detectedLabels } = parseSchoolGuidelineText(guidelineText);
    if (!detectedLabels.length) return onToast('Chưa nhận diện được thông số rõ ràng — hãy thử ghi rõ cỡ chữ, lề hoặc giãn dòng.');
    patchConfig(patch);
    setDetectedBadges(detectedLabels);
    onToast(`Đã nhận diện ${detectedLabels.length} thông số từ quy định trường.`);
  };

  const runPreScan = async (source: File | string, label?: string) => {
    const seq = ++scanSeqRef.current;
    setScanning(true);
    setResult(null);
    try {
      const report = await analyzeRawWordDocument(source, label);
      if (seq === scanSeqRef.current) setAudit(report);
    } catch (err) {
      if (seq === scanSeqRef.current) { setAudit(null); onToast(err instanceof Error ? err.message : 'Không đọc được nội dung file.'); }
    } finally {
      if (seq === scanSeqRef.current) setScanning(false);
    }
  };

  useEffect(() => {
    if (inputMode !== 'paste') return;
    if (!rawText.trim()) { setAudit(null); return; }
    const timer = setTimeout(() => { void runPreScan(rawText, 'Ban_nhap_truc_tiep.docx'); }, 300);
    return () => clearTimeout(timer);
  }, [rawText, inputMode]);

  const acceptFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size === 0) return onToast('File đang rỗng (0 byte) hoặc chưa tải xong từ iCloud/Google Drive về máy.');
    if (file.size > 20 * 1024 * 1024) return onToast('File vượt quá giới hạn tối đa 20 MB.');
    if (!/\.(docx|txt|md)$/i.test(file.name)) return onToast('Chỉ hỗ trợ file .docx, .txt hoặc .md.');
    setInputMode('file'); setPickedFile(file); void runPreScan(file);
  };

  const handleLoadSample = async () => {
    try {
      const sample = await buildSampleMessyDocx();
      setInputMode('file'); setPickedFile(sample); await runPreScan(sample);
      onToast('Đã nạp file mẫu thô chứa bảng tràn, công thức & lỗi khoảng trắng.');
    } catch { onToast('Không tạo được file mẫu.'); }
  };

  const handleFormatNow = async () => {
    const payload = inputMode === 'file' ? pickedFile : rawText.trim();
    if (!payload) return onToast('Hãy tải file Word hoặc dán bản nháp trước khi chuẩn hóa.');
    setFormatting(true); setProgress({ pct: 8, label: 'Đang khởi tạo bộ xử lý...' });
    try {
      const out = await formatWordDocument(payload, {...config,layoutOnlyMode:safe,preserveDocumentContent:safe}, (pct, stepLabel) => setProgress({ pct, label: stepLabel }));
      setResult(out); onToast('Đã chuẩn hóa xong file Word!');
    } catch (err) { onToast(err instanceof Error ? err.message : 'Lỗi khi chuẩn hóa file Word.'); }
    finally { setFormatting(false); }
  };

  const frontItems = result?.report.outlinePreview.filter((i) => i.zone === 'front') ?? [];
  const bodyItems = result?.report.outlinePreview.filter((i) => i.zone === 'body') ?? [];
  const hasInput = inputMode === 'file' ? Boolean(pickedFile) : Boolean(rawText.trim());

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-gradient-to-br from-[#0B2559] via-[#10347A] to-[#12489B] p-5 sm:p-6 text-white shadow-[0_10px_30px_rgba(11,37,89,0.14)]">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-white/12 border border-white/20 px-3 py-1 font-mono text-[10.5px] font-semibold tracking-wider text-[#DCE9FF]">
          <ShieldCheck className="w-3.5 h-3.5 text-[#7DD3FC]" />MIỄN PHÍ 100% · XỬ LÝ TẠI TRÌNH DUYỆT · KHÔNG LƯU BÀI
        </div>
        <h2 className="mt-2.5 text-xl sm:text-2xl font-semibold tracking-tight text-white">Chuẩn hóa Cấu trúc &amp; Định dạng File Word Tự động</h2>
        <p className="mt-1.5 text-xs sm:text-[13px] text-[#DCE8FC] max-w-3xl leading-relaxed">
          Tải lên bất kỳ file Word thô (.docx) hoặc dán bản nháp — tự động căn lề chuẩn trường, tách Section Break số trang (i, ii → 1, 2, 3), tạo Mục lục &amp; Danh mục tự động, xử lý Bảng/Hình/Công thức và sắp xếp Tài liệu tham khảo.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-[#D5E2F6] bg-[#F5F8FE] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-semibold text-[#0B2559]"><SlidersHorizontal className="w-4 h-4 text-[#12489B]" />Cấu hình Quy định Trường</span>
              <span className="text-[11px] font-medium text-[#12489B]">{config.presetId === 'custom' ? 'Tùy chỉnh' : UNIVERSITY_PRESETS[config.presetId].badge}</span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PRESET_KEYS.map((key) => (
                <button key={key} type="button" onClick={() => applyPreset(key)} title={UNIVERSITY_PRESETS[key].desc}
                  className={`btn-press px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${config.presetId === key && !config.universityId ? 'bg-[#0B2559] text-white border-[#0B2559] shadow-sm' : 'bg-white text-[#1E3A6D] border-[#C8D8F0] hover:border-[#12489B]'}`}>
                  {UNIVERSITY_PRESETS[key].badge}
                </button>
              ))}
            </div>
            <label className="block space-y-1 text-[11px] text-[#475874]">
              <span>Hoặc chọn chuẩn theo Trường Đại học ({VN_UNIVERSITIES.length} trường VN)</span>
              <select className={INPUT_CLS} value={config.universityId || ''} onChange={(e) => {
                if (!e.target.value) {
                  setConfig((prev) => ({ ...prev, universityId: undefined }));
                  return;
                }
                const hit = VN_UNIVERSITIES.find((u) => u.id === e.target.value);
                if (hit) applyVnUniversity(hit);
              }}>
                <option value="">-- Chọn trường ĐH (HUST, NEU, FTU, UEH, VNU, HaUI...) --</option>
                {VN_UNIVERSITIES.map((u) => (
                  <option key={u.id} value={u.id}>{u.shortName} — {u.name} ({u.badge})</option>
                ))}
              </select>
            </label>
            <p className="text-[11px] text-[#475874] leading-snug">
              {config.universityId
                ? `${VN_UNIVERSITIES.find((u) => u.id === config.universityId)?.name}: ${config.fontSizePt}pt, giãn ${config.lineSpacing}, lề ${config.marginsCm.top}/${config.marginsCm.bottom}/${config.marginsCm.left}/${config.marginsCm.right} cm`
                : config.presetId === 'custom'
                  ? `${config.paperSize}, ${config.fontFamily} ${config.fontSizePt}pt, giãn dòng ${config.lineSpacing}, lề ${config.marginsCm.top}/${config.marginsCm.bottom}/${config.marginsCm.left}/${config.marginsCm.right} cm`
                  : UNIVERSITY_PRESETS[config.presetId].desc}
            </p>

            <div className="rounded-xl border border-[#C8D8F0] bg-white p-3 space-y-2">
              <button type="button" aria-expanded={showParser} onClick={() => setShowParser((v) => !v)} className="w-full flex items-center justify-between text-xs font-semibold text-[#12489B]">
                <span className="flex items-center gap-1.5"><Wand2 className="w-3.5 h-3.5" />Dán quy định của trường → Tự nhận diện thông số</span>
                <span className="text-[11px] text-[#64748B]">{showParser ? 'Ẩn' : 'Mở'}</span>
              </button>
              {showParser && (
                <div className="space-y-2 pt-1">
                  <textarea rows={3} value={guidelineText} onChange={(e) => setGuidelineText(e.target.value)}
                    placeholder="VD: Khổ A4, Times New Roman 13pt, giãn dòng 1.5, lề trên 2.5cm, dưới 2.5cm, trái 3.5cm, phải 2cm, đánh số La Mã i, ii..."
                    className="w-full rounded-lg border border-[#C8D8F0] p-2 text-xs text-[#0A162E] focus:border-[#12489B] focus:outline-none" />
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" onClick={handleParseGuideline} className="px-3 py-1.5 rounded-lg bg-[#12489B] hover:bg-[#0B2559] text-white text-xs font-semibold transition-colors">Áp dụng tự động</button>
                    {detectedBadges.length > 0 && <span className="text-[11px] text-[#0D8A52] font-medium">+{detectedBadges.length} thông số</span>}
                  </div>
                  {detectedBadges.length > 0 && (
                    <div className="flex flex-wrap gap-1">{detectedBadges.map((b) => <span key={b} className="px-2 py-0.5 rounded-full bg-[#E6F6EE] text-[#0D8A52] text-[10.5px] font-medium">{b}</span>)}</div>
                  )}
                </div>
              )}
            </div>

            <SettingCard icon={<FileText className="w-3.5 h-3.5" />} title="1. Bố cục & Font chữ" open={openCard === 'layout'} onToggle={() => setOpenCard((c) => (c === 'layout' ? null : 'layout'))}>
              <div className="grid grid-cols-2 gap-2">
                <SelectField label="Khổ giấy" value={config.paperSize} onChange={(v) => patchConfig({ paperSize: v as 'A4' | 'Letter' })} options={[['A4', 'A4 (21 x 29.7 cm)'], ['Letter', 'Letter']]} />
                <SelectField label="Font chữ" value={config.fontFamily} onChange={(v) => patchConfig({ fontFamily: v as 'Times New Roman' | 'Arial' })} options={[['Times New Roman', 'Times New Roman'], ['Arial', 'Arial']]} />
                <SelectField label="Cỡ chữ (10–14 pt)" value={config.fontSizePt} onChange={(v) => patchConfig({ fontSizePt: Number(v) })} options={[10, 11, 12, 13, 14].map((p) => [p, `${p} pt`])} />
                <SelectField label="Giãn dòng" value={config.lineSpacing} onChange={(v) => patchConfig({ lineSpacing: Number(v) })} options={[1.0, 1.15, 1.2, 1.25, 1.3, 1.5, 2.0].map((l) => [l, String(l)])} />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {MARGIN_SIDES.map(([side, lbl]) => (
                  <label key={side} className="space-y-1 text-[10.5px] text-[#475874]">
                    <span>{lbl} (cm)</span>
                    <input type="number" step="0.1" min="0.5" max="6" className={INPUT_CLS} value={config.marginsCm[side]}
                      onChange={(e) => patchConfig({ marginsCm: { ...config.marginsCm, [side]: Number(e.target.value) || 0 } })} />
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                <label className="space-y-1 text-[10.5px] text-[#475874]"><span>Before (pt)</span><input type="number" min="0" max="24" className={INPUT_CLS} value={config.spaceBeforePt} onChange={(e) => patchConfig({ spaceBeforePt: Number(e.target.value) || 0 })} /></label>
                <label className="space-y-1 text-[10.5px] text-[#475874]"><span>After (pt)</span><input type="number" min="0" max="24" className={INPUT_CLS} value={config.spaceAfterPt} onChange={(e) => patchConfig({ spaceAfterPt: Number(e.target.value) || 0 })} /></label>
                <SelectField label="Căn lề" value={config.alignment} onChange={(v) => patchConfig({ alignment: v as 'both' | 'left' })} options={[['both', 'Justify'], ['left', 'Left']]} />
                <SelectField label="Thụt dòng" value={config.firstLineIndentCm} onChange={(v) => patchConfig({ firstLineIndentCm: Number(v) })} options={[[0, '0 cm'], [0.63, '0.63 cm'], [0.75, '0.75 cm'], [1, '1.0 cm'], [1.25, '1.25 cm'], [1.27, '1.27 cm']]} />
              </div>
              <div className="grid grid-cols-4 gap-1.5 pt-1 border-t border-[#EEF3FB]">
                {([['h1', 'H1 (pt)'], ['h2', 'H2 (pt)'], ['h3', 'H3 (pt)'], ['caption', 'Caption']] as const).map(([k, lbl]) => (
                  <label key={k} className="space-y-1 text-[10.5px] text-[#475874]">
                    <span>{lbl}</span>
                    <input type="number" min="9" max="20" className={INPUT_CLS} value={config.headingSizesPt[k]}
                      onChange={(e) => patchConfig({ headingSizesPt: { ...config.headingSizesPt, [k]: Number(e.target.value) || 12 } })} />
                  </label>
                ))}
              </div>
            </SettingCard>
            {docx && <div className="rounded-lg bg-blue-50 p-3 text-xs space-y-2">
              <ToggleRow label="Sửa định dạng và giữ cấu trúc DOCX" checked={safeMode} onChange={setSafeMode}/>
              {safe ? <><p>Giữ mục lục, ngắt trang, đầu và chân trang. Bảng dùng giãn dòng đơn, giữ căn ô.</p><ToggleRow label="Giữ trang ngang" checked={config.preserveLandscape} onChange={v=>patchConfig({preserveLandscape:v})}/></> : <p>Dựng lại tài liệu có thể thay đổi nội dung, mục lục, phân trang và trích dẫn.</p>}
            </div>}
            {!safe && <>
            <SettingCard icon={<Layers className="w-3.5 h-3.5" />} title="2. Phân vùng Trang & Mục lục" open={openCard === 'sections'} onToggle={() => setOpenCard((c) => (c === 'sections' ? null : 'sections'))}>
              <ToggleRow label="Tách Section Break (Bìa không số · Phần đầu i,ii · Chương 1 từ trang 1)" checked={config.enableSectionBreaks} onChange={(v) => patchConfig({ enableSectionBreaks: v })} />
              <div className="grid grid-cols-3 gap-2">
                <SelectField label="Số trang đầu" value={config.frontMatterNumbering} onChange={(v) => patchConfig({ frontMatterNumbering: v as FrontMatterNumbering })} options={[['roman', 'La Mã (i, ii)'], ['none', 'Không số']]} />
                <SelectField label="Vị trí số trang" value={config.pageNumberPosition} onChange={(v) => patchConfig({ pageNumberPosition: v as 'bottom_center' | 'bottom_right' | 'top_center', pageNumberAlign: v === 'bottom_right' ? 'right' : 'center' })} options={[['bottom_center', 'Dưới giữa'], ['bottom_right', 'Dưới phải'], ['top_center', 'Trên giữa (NĐ30)']]} />
                <SelectField label="Độ sâu Mục lục" value={config.maxHeadingDepth} onChange={(v) => patchConfig({ maxHeadingDepth: Number(v) as 2 | 3 | 4 })} options={[[2, '2 cấp'], [3, '3 cấp (FTU)'], [4, '4 cấp']]} />
              </div>
              <label className="block space-y-1 text-[11px] text-[#475874]">
                <span>Chữ Header đồng bộ (tùy chọn)</span>
                <input type="text" className={INPUT_CLS} placeholder="VD: Tiểu luận Kinh tế vi mô - HK1" value={config.headerText} onChange={(e) => patchConfig({ headerText: e.target.value })} />
              </label>
              <SelectField label="Trang bìa" value={config.coverMode} onChange={(v) => patchConfig({ coverMode: v as CoverHandlingMode })} options={[['keep_or_auto', 'Giữ bìa trong file'], ['generate', 'Tạo bìa mới'], ['none', 'Không dùng bìa']]} />
              {config.coverMode === 'generate' && (
                <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#F5F8FE] p-2.5 border border-[#D5E2F6]">
                  {COVER_INPUTS.map(([field, label]) => (
                    <input key={field} type="text" placeholder={label} value={config.coverFields[field]} className={INPUT_CLS}
                      onChange={(e) => patchConfig({ coverFields: { ...config.coverFields, [field]: e.target.value } })} />
                  ))}
                  <div className="col-span-2"><ToggleRow label="Thêm khung viền trang bìa" checked={config.coverFields.bordered} onChange={(v) => patchConfig({ coverFields: { ...config.coverFields, bordered: v } })} /></div>
                </div>
              )}
              <div className="pt-1 border-t border-[#EEF3FB]">
                <ToggleRow label="Mục lục tự động (Table of Contents)" checked={config.includeToc} onChange={(v) => patchConfig({ includeToc: v })} />
                <ToggleRow label="Danh mục bảng biểu" checked={config.includeListOfTables} onChange={(v) => patchConfig({ includeListOfTables: v })} />
                <ToggleRow label="Danh mục hình ảnh" checked={config.includeListOfFigures} onChange={(v) => patchConfig({ includeListOfFigures: v })} />
              </div>
            </SettingCard>

            <SettingCard icon={<Table2 className="w-3.5 h-3.5" />} title="3. Bảng, Hình, Công thức & Sửa lỗi vặt" open={openCard === 'elements'} onToggle={() => setOpenCard((c) => (c === 'elements' ? null : 'elements'))}>
              {ELEMENT_TOGGLES.map(([key, label]) => <ToggleRow key={key} label={label} checked={config[key]} onChange={(v) => patchConfig({ [key]: v })} />)}
            </SettingCard>

            <SettingCard icon={<BookOpen className="w-3.5 h-3.5" />} title="4. Tài liệu tham khảo & Trích dẫn" open={openCard === 'refs'} onToggle={() => setOpenCard((c) => (c === 'refs' ? null : 'refs'))}>
              <SelectField label="Chuẩn sắp xếp Tài liệu tham khảo" value={config.referenceStandard} onChange={(v) => patchConfig({ referenceStandard: v as ReferenceStandard })}
                options={[['moet_vn', 'Bộ GD&ĐT VN'], ['apa7', 'APA 7'], ['ieee', 'IEEE'], ['harvard', 'Harvard'], ['keep', 'Giữ nguyên']]} />
              <SelectField label="Công cụ trích dẫn" value={config.citationTool} onChange={(v) => patchConfig({ citationTool: v as CitationToolMode })}
                options={[['none', 'Giữ văn bản chuẩn'], ['zotero_mendeley', 'Nhúng trường Zotero / Mendeley'], ['word_endnote_xml', 'Nhúng nguồn Word / EndNote XML']]} />
            </SettingCard>
            </>}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-[#D5E2F6] bg-white p-4 sm:p-5 shadow-[0_6px_24px_rgba(11,37,89,0.04)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-[#F5F8FE] p-1 border border-[#D5E2F6]">
                {([['file', 'Tải file thô (.docx, .txt, .md)'], ['paste', 'Dán bản nháp trực tiếp']] as const).map(([m, label]) => (
                  <button key={m} type="button" onClick={() => setInputMode(m)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${inputMode === m ? 'bg-[#0B2559] text-white' : 'text-[#475874] hover:text-[#0B2559]'}`}>{label}</button>
                ))}
              </div>
              <button type="button" onClick={() => void handleLoadSample()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C8D8F0] bg-[#F5F8FE] hover:border-[#12489B] text-xs font-semibold text-[#12489B]">
                <Sparkles className="w-3.5 h-3.5" />Dùng file mẫu thử nghiệm
              </button>
            </div>

            {inputMode === 'file' ? (
              <div
                role="button"
                tabIndex={0}
                aria-label="Tải lên tệp Word để chuẩn hóa"
                onDragOver={(e: DragEvent) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e: DragEvent) => { e.preventDefault(); setDragging(false); acceptFile(e.dataTransfer.files[0]); }}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${dragging ? 'border-[#12489B] bg-[#EBF2FE]' : 'border-[#C8D8F0] bg-[#F5F8FE]/70 hover:border-[#12489B]'}`}>
                <input ref={fileInputRef} type="file" accept=".docx,.txt,.md" className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; acceptFile(f); }} />
                <Upload className="w-7 h-7 mx-auto text-[#12489B]" />
                <p className="mt-2 text-sm font-semibold text-[#0B2559]">{pickedFile ? pickedFile.name : 'Kéo thả file Word (.docx) vào đây hoặc bấm để chọn'}</p>
                <p className="mt-1 text-xs text-[#586882]">{pickedFile ? `${(pickedFile.size / 1024).toFixed(1)} KB · Bấm để đổi file khác` : 'Hỗ trợ .docx, .txt, .md — giữ nguyên ảnh & công thức sẵn có'}</p>
              </div>
            ) : (
              <textarea rows={7} value={rawText} onChange={(e) => setRawText(e.target.value)}
                placeholder="Dán toàn bộ bản nháp tiểu luận / luận văn hoặc nội dung từ AI/Markdown vào đây..."
                className="w-full rounded-xl border border-[#C8D8F0] bg-[#F5F8FE]/50 p-3 text-xs text-[#0A162E] leading-relaxed focus:border-[#12489B] focus:bg-white focus:outline-none" />
            )}

            {(scanning || audit) && (
              <div className="rounded-xl border border-[#D5E2F6] bg-[#F5F8FE] p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#0B2559]">
                  <span>Chẩn đoán cấu trúc trước khi xử lý</span>
                  {scanning && <span className="inline-flex items-center gap-1 text-[#12489B]"><RefreshCw className="w-3 h-3 animate-spin" />Đang quét...</span>}
                </div>
                {audit?.detectedUniversityName && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#EBF2FE] border border-[#C8D8F0] px-2.5 py-1.5 text-[11px] text-[#0B2559]">
                    <span>Phát hiện tự động: <strong>{audit.detectedUniversityName}</strong></span>
                    <button type="button" onClick={() => {
                      if (audit.detectedUniversityId) {
                        const hit = VN_UNIVERSITIES.find((u) => u.id === audit.detectedUniversityId);
                        if (hit) applyVnUniversity(hit);
                      } else if (audit.detectedCategory === 'nd30' || audit.detectedCategory === 'exam') {
                        applyPreset(audit.detectedCategory);
                      }
                    }} className="px-2 py-0.5 rounded bg-[#12489B] text-white font-semibold hover:bg-[#0B2559]">Áp dụng chuẩn này</button>
                  </div>
                )}
                {audit && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                    {([
                      ['Số từ:', audit.wordCount.toLocaleString('vi-VN'), null],
                      ['Tiêu đề H1/H2/H3:', `${audit.headingsH1}/${audit.headingsH2}/${audit.headingsH3}`, null],
                      ['Bảng / tràn / cần xem:', `${audit.tablesCount} / ${audit.overflowingTables} / ${audit.tablesNeedingReview}`, null],
                      ['Chi tiết bảng cần xem:', audit.tableReviewDetails?.map((d) => `#${d.tableNumber} (section ${d.sectionIndex + 1}) ${TABLE_REVIEW_LABELS[d.reason] ?? d.reason}`).join('; ') || 'Không có', null],
                      ['Hình:', audit.figuresCount, <Image key="i" className="w-3 h-3 text-[#12489B]" />],
                      ['Công thức / TLTK:', `${audit.equationsCount} / ${audit.referencesCount}`, <Sigma key="s" className="w-3 h-3 text-[#12489B]" />],
                      ['Lỗi thừa / trống:', audit.whitespaceFixes + audit.emptyParagraphsRemoved, null],
                    ] as const).map(([lbl, val, ic]) => (
                      <div key={lbl} className="rounded-lg bg-white border border-[#DCE6F7] px-2.5 py-1.5 flex items-center gap-1">
                        {ic}<span className="text-[#586882]">{lbl}</span>
                        <strong className={lbl.startsWith('Lỗi') ? 'text-[#B45309]' : 'text-[#0B2559]'}>{val}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <button type="button" disabled={!hasInput || formatting} onClick={() => void handleFormatNow()}
                className="w-full min-h-[44px] rounded-xl bg-[#0B2559] hover:bg-[#12489B] disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(11,37,89,0.2)] transition-colors">
                {formatting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
                <span>{formatting ? 'Đang chuẩn hóa file Word...' : 'Chuẩn hóa File Word Ngay (Miễn phí)'}</span>
              </button>
              {formatting && (
                <div className="space-y-1">
                  <div className="h-2 w-full rounded-full bg-[#E2ECFC] overflow-hidden">
                    <div
                      className="h-full w-full origin-left bg-[#12489B] transition-transform duration-200 ease-out"
                      style={{ transform: `scaleX(${Math.max(0.08, Math.min(1, progress.pct / 100))})` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#12489B] font-medium tabular-nums">{progress.label} ({progress.pct}%)</p>
                </div>
              )}
            </div>
          </div>

          {result && (
            <div className="rounded-2xl border border-[#A7DFC2] bg-white p-4 sm:p-5 shadow-[0_8px_28px_rgba(13,138,82,0.08)] space-y-4">
              <div className="flex items-center gap-2 text-[#0D8A52] font-semibold text-sm"><CheckCircle2 className="w-5 h-5 shrink-0" /><span>Hoàn tất chuẩn hóa: {result.docxFile.name}</span></div>
              {result.report.layout ? <div className="text-xs space-y-2">
                <p>Đã kiểm tra lại {result.report.layout.checked} đoạn. Giữ riêng {result.report.layout.protectedCount} đoạn đặc biệt cần xem thủ công.</p>
                {result.report.layout.images.review>0 && <p>Kiểm tra vị trí và kích thước của {result.report.layout.images.review} đối tượng đồ họa có bố cục riêng.</p>}
                {result.report.layout.tables.review>0 && <p>Cần kiểm tra {result.report.layout.tables.review} bảng có cấu trúc hoặc vị trí đặc biệt.</p>}
                {result.report.tableReviewDetails?.length ? <details><summary>Xem bảng cần kiểm tra</summary><ul className="list-disc pl-5">{result.report.tableReviewDetails.map((d) => <li key={`${d.tableNumber}-${d.reason}`}>Bảng {d.tableNumber}, section {d.sectionIndex + 1}: {TABLE_REVIEW_LABELS[d.reason] ?? d.reason}{d.excerpt ? ` — “${d.excerpt}”` : ''}</li>)}</ul></details> : null}
                <p>Nếu có mục lục tự động, hãy cập nhật số trang trong Word sau khi mở tệp.</p>
                <p>{Object.entries(result.report.layout.changes).map(([k,n])=>`${k} (${n})`).join(' · ') || 'Không cần chỉnh thêm theo bộ quy tắc đã chọn.'}</p>
                <details><summary>Xem tối đa 30 thay đổi đầu tiên</summary><div className="max-h-64 overflow-auto space-y-1">{result.report.layout.examples.slice(0,30).map(t=><div key={t}>{t}</div>)}</div></details>
                {result.report.layout.examples.length>0 && <button type="button" className="text-blue-700 underline" onClick={()=>downloadBlob(new Blob(['\uFEFF',result.report.layout?.examples.join('\r\n')??''],{type:'text/plain;charset=utf-8'}),'chi-tiet-can-chinh.txt')}>Tải chi tiết theo đoạn và phần ({result.report.layout.examples.length} dòng)</button>}
              </div> :               <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                {([
                  ['Section Break tạo mới', result.report.sectionBreaksCreated],
                  ['Heading gắn bookmark', result.report.headingsH1 + result.report.headingsH2 + result.report.headingsH3],
                  ['Bảng/Hình đã chuẩn hóa', result.report.tablesCount + result.report.figuresCount],
                  ['Công thức xử lý', result.report.equationsCount + result.report.latexInlineConverted],
                  ['TLTK đã sắp xếp', result.report.referencesCount],
                  ['Lỗi thừa/trống đã dọn', result.report.whitespaceFixes + result.report.emptyParagraphsRemoved],
                ] as const).map(([label, val]) => (
                  <div key={label} className="rounded-lg bg-[#F5F8FE] border border-[#D5E2F6] px-2.5 py-2"><div className="text-[#586882]">{label}</div><div className="text-sm font-bold text-[#0B2559]">{val}</div></div>
                ))}
              </div>}

              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => downloadBlob(result.docxFile, result.docxFile.name)}
                  className="flex-1 min-w-[220px] min-h-[42px] px-4 rounded-xl bg-[#0D8A52] hover:bg-[#0A6E41] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors">
                  <Download className="w-4 h-4" />Tải File Word Đã Chuẩn Hóa (.docx)
                </button>
                {result.risContent.trim() && (
                  <>
                    <button type="button" onClick={() => downloadBlob(result.risContent, 'tai_lieu_tham_khao.ris')}
                      className="px-3 py-2 rounded-xl border border-[#C8D8F0] bg-[#F5F8FE] hover:border-[#12489B] text-xs font-semibold text-[#0B2559] inline-flex items-center gap-1.5">
                      <FileCode2 className="w-3.5 h-3.5 text-[#12489B]" />Tải thư viện EndNote / Zotero / Mendeley (.ris)
                    </button>
                    <button type="button" onClick={() => downloadBlob(result.bibContent, 'tai_lieu_tham_khao.bib')}
                      className="px-3 py-2 rounded-xl border border-[#C8D8F0] bg-[#F5F8FE] hover:border-[#12489B] text-xs font-semibold text-[#0B2559] inline-flex items-center gap-1.5">
                      <FileCode2 className="w-3.5 h-3.5 text-[#12489B]" />Tải BibTeX (.bib)
                    </button>
                  </>
                )}
              </div>
              {!result.report.layout &&
              <div className="rounded-xl border border-[#D5E2F6] bg-[#F5F8FE] p-3.5 space-y-2.5 text-xs">
                <div className="font-semibold text-[#0B2559]">Xem trước cấu trúc 3 phân vùng Section Break</div>
                {config.coverMode !== 'none' && (
                  <div className="rounded-lg bg-white border border-[#DCE6F7] px-3 py-1.5 text-[#475874] font-medium">
                    [Vùng 1: Bìa - Không số] {result.report.hasDetectedCover || config.coverMode === 'generate' ? 'Đã tách bìa riêng' : 'Chưa phát hiện bìa'}
                  </div>
                )}
                <div className="rounded-lg bg-white border border-[#DCE6F7] px-3 py-2 space-y-1">
                  <div className="font-semibold text-[#12489B]">[Vùng 2: Phần đầu ({config.frontMatterNumbering === 'roman' ? 'i, ii, iii' : 'Không số'}) - Mục lục &amp; Danh mục]</div>
                  {frontItems.length === 0 ? <div className="text-[11px] text-[#64748B] pl-2">Mục lục, Danh mục bảng/hình tự động</div> : frontItems.map((it, idx) => (
                    <div key={idx} className="flex justify-between text-[11px] text-[#334155] pl-2"><span>{it.text}</span><span className="font-mono text-[#64748B]">tr. {it.estPage}</span></div>
                  ))}
                </div>
                <div className="rounded-lg bg-white border border-[#DCE6F7] px-3 py-2 space-y-1 max-h-48 overflow-y-auto">
                  <div className="font-semibold text-[#0B2559]">[Vùng 3: Nội dung chính (1, 2, 3)]</div>
                  {bodyItems.map((it, idx) => (
                    <div key={idx} className="flex justify-between text-[11px] text-[#334155]" style={{ paddingLeft: `${(it.level - 1) * 14 + 6}px` }}>
                      <span className={it.level === 1 ? 'font-semibold text-[#0A162E]' : ''}>{it.text}</span><span className="font-mono text-[#64748B] shrink-0 ml-2">{it.estPage}</span>
                    </div>
                  ))}
                </div>
              </div>}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#EBF2FE] border border-[#C8D8F0] p-3">
                <p className="text-[11.5px] text-[#1E3A6D] leading-relaxed">
                  Mở file trong Microsoft Word → chọn <strong>Yes</strong> (hoặc bấm <strong>Ctrl+A</strong> rồi <strong>F9</strong>) để Word cập nhật chính xác số trang theo máy in.
                </p>
                {onOpenChecker && (
                  <button type="button" onClick={onOpenChecker} className="shrink-0 px-3.5 py-2 rounded-lg bg-[#0B2559] hover:bg-[#12489B] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors">
                    <span>Kiểm tra AI &amp; Đạo văn cho bài này</span><ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
