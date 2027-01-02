import { WorkspaceHeader, StatusBadge } from '../admin/shared/AdminWorkspacePrimitives';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clipboard,
  Download,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import '../../turnitin-studio.css';
import {
  extractFileTextInBrowser,
  generateBrowserTurnitinSimPdfBlob,
  runBrowserOpenSourceAndAiScan,
} from '../../modules/plagiarism/browser-plagiarism-engine';
import { prewarmBrowserNeuralAi } from '../../modules/plagiarism/browser-neural-ai';
import { isVietnameseDocumentText } from '../../modules/plagiarism/language-utils';
import type { RichDocBlock } from '../../modules/plagiarism/turnitin-pdf-builder';
import type { PlagiarismCheckPublicDto } from '../../modules/plagiarism/types';
import type { UserProfile } from '../../types/domain';
import {
  consumeTurnitinCheckFromWallet,
  fetchMyWallet,
  refundTurnitinCheckToWallet,
  TURNITIN_CHECK_PRICE_VND,
} from '../../services/walletClient';

interface ClientIntegrityCheckerViewProps {
  currentUser?: User | null;
  userProfile?: UserProfile | null;
  isAdminTab?: boolean;
  onOpenAuth?: (notice?: string) => void;
  onOpenWallet?: () => void;
  onToast: (msg: string) => void;
}

interface ExtractedPickedFile {
  file: File;
  text: string;
  wordCount: number;
  isVietnamese: boolean;
  richBlocks?: RichDocBlock[];
  fileSizeBytes?: number;
}

interface PendingPaidScanSpec {
  text: string;
  filename: string;
  inputSource: 'paste' | 'file';
  fullMode: boolean;
  richBlocks?: RichDocBlock[];
  fileSizeBytes?: number;
  wordCount: number;
}

const GUEST_PREVIEW_WORD_LIMIT = 250;
const DRAFT_STORAGE_KEY = 'assigntrack_checker_draft_v1';

const SCAN_MILESTONES: { title: string; detail: string }[] = [
  {
    title: 'Đọc và chuẩn hóa bố cục bài viết',
    detail: 'Đang tách đoạn văn, tiêu đề và danh mục tài liệu tham khảo...',
  },
  {
    title: 'Đối chiếu hơn 16 thư viện học thuật',
    detail: 'Đang kiểm tra trùng lặp với luận văn, tạp chí khoa học và nguồn mở toàn cầu...',
  },
  {
    title: 'Đánh giá sắc thái và độ tự nhiên văn phong',
    detail: 'Đang rà soát mạch lập luận, cấu trúc câu và độ tự nhiên trong từng đoạn...',
  },
  {
    title: 'Tổng hợp báo cáo và khóa bảo mật riêng tư',
    detail: 'Đang hoàn thiện bảng kết quả chi tiết và xóa dữ liệu tạm khỏi bộ nhớ...',
  },
];

const SAMPLE_EN_ESSAY = `Strategic Management and Competitive Advantage in Modern Business Administration

In contemporary business administration, achieving sustainable competitive advantage requires organizations to align internal resource capabilities with rapidly shifting external market forces. Classical strategic management frameworks underscore that firms cannot rely solely on short-term operational efficiency; instead, they must cultivate distinctive competencies that are valuable, rare, inimitable, and organizationally embedded. Porter argued that strategic positioning involves performing different activities from rivals or performing similar activities in fundamentally different ways. Consequently, corporate executives face persistent tension between cost leadership discipline and differentiation investments across global supply chains.

Moreover, digital transformation has reshaped organizational structure, consumer decision journeys, and data-driven managerial decision-making. Modern enterprises leverage predictive analytics, enterprise resource planning systems, and automated customer relationship pipelines to reduce information asymmetry across functional departments. However, empirical studies in organizational behavior demonstrate that technological adoption frequently fails when leadership neglects change management, psychological safety, and employee upskilling. Transformational leaders communicate a coherent strategic vision while empowering cross-functional teams to experiment iteratively without fear of punitive blame.

From a dynamic capabilities perspective, Teece emphasized that long-term enterprise survival depends on three interconnected routines: sensing emerging opportunities and threats, seizing value through timely business model design, and transforming legacy assets before market disruption erodes profitability. In retail and service industries, this dynamic capability manifests when store-level operational feedback rapidly informs purchasing, inventory allocation, and workforce scheduling. Firms that separate strategic planning from front-line execution often suffer from stock-outs, inconsistent customer experience, and high voluntary turnover among skilled supervisors.

Furthermore, governance and performance control systems play a pivotal role in translating strategic intent into measurable outcomes. Balanced scorecard methodologies encourage managers to track not only lagging financial metrics such as gross margin and revenue growth, but also leading indicators including customer retention, order-to-delivery cycle time, supplier reliability, and employee engagement. When performance variance is detected, effective managers diagnose underlying process bottlenecks rather than resorting to ad-hoc blame or reactive firefighting. This disciplined feedback loop converts raw operational records into institutional learning.

Finally, ethical leadership and stakeholder alignment increasingly determine brand resilience in competitive markets. Customers, regulators, and investors scrutinize supply-chain transparency, labor fairness, and data privacy alongside product quality and price. Organizations that integrate responsible governance into routine decision rights tend to build stronger reputational capital and lower long-term compliance risk. In summary, enduring organizational performance emerges when coherent strategy, evidence-based decision-making, empowering leadership, and adaptive control systems operate as one integrated management cycle rather than isolated departmental silos.`;

const SAMPLE_VI_ESSAY = `Quản trị chiến lược và lợi thế cạnh tranh của doanh nghiệp Việt Nam trong kỷ nguyên chuyển đổi số

Trong bối cảnh hội nhập kinh tế quốc tế sâu rộng hiện nay, quản trị kinh doanh hiện đại đòi hỏi doanh nghiệp phải kết hợp linh hoạt giữa tối ưu hóa vận hành nội bộ và năng lực thích ứng nhanh với biến động thị trường. Các lý thuyết quản trị chiến lược cổ điển cho thấy một doanh nghiệp không thể chỉ dựa vào lợi thế giá rẻ trong ngắn hạn để duy trì vị thế dẫn đầu. Bên cạnh đó, việc xây dựng năng lực cốt lõi khác biệt, khó bắt chước và gắn chặt với văn hóa tổ chức mới là chìa khóa giúp doanh nghiệp tạo ra lợi thế cạnh tranh bền vững trước áp lực từ các đối thủ trong nước lẫn tập đoàn đa quốc gia.

Quá trình chuyển đổi số trong những năm gần đây đã làm thay đổi sâu sắc cấu trúc vận hành, hành trình trải nghiệm khách hàng và phương thức ra quyết định của nhà quản trị. Nhiều doanh nghiệp bán lẻ và dịch vụ tại Việt Nam đã triển khai hệ thống hoạch định nguồn lực, phân tích dữ liệu hành vi tiêu dùng và tự động hóa quy trình chăm sóc khách hàng nhằm giảm thiểu sự bất cân xứng thông tin giữa các phòng ban. Tuy nhiên, nhiều nghiên cứu thực nghiệm chỉ ra rằng công nghệ chỉ thực sự phát huy hiệu quả khi đi kèm với quản trị thay đổi bài bản, phân quyền rõ ràng cho cấp quản lý cơ sở và đào tạo nâng cao kỹ năng nhân sự một cách liên tục.

Xét theo lý thuyết năng lực động, khả năng tồn tại và tăng trưởng dài hạn của tổ chức phụ thuộc vào ba trụ cột gắn kết chặt chẽ: nhận diện kịp thời cơ hội và rủi ro từ môi trường bên ngoài, huy động nguồn lực để nắm bắt mô hình kinh doanh mới, và tái cấu trúc quy trình cũ trước khi thị trường bão hòa. Khi chiến lược cấp công ty không được cụ thể hóa thành mục tiêu chiến thuật cho từng phòng ban và chỉ tiêu tác nghiệp hàng ngày tại cửa hàng, doanh nghiệp rất dễ rơi vào tình trạng đứt gãy phối hợp, thiếu hụt hàng hóa, chậm trễ giao nhận và gia tăng khiếu nại từ khách hàng.

Bên cạnh công tác hoạch định, hệ thống kiểm soát quản trị và đo lường hiệu suất đóng vai trò cầu nối giữa mục tiêu đề ra và kết quả thực tế. Thay vì chỉ thu thập dữ liệu một cách thụ động, nhà quản trị cần thiết lập chuẩn mực đo lường nhất quán, so sánh sai lệch định kỳ và kịp thời điều chỉnh nguyên nhân gốc rễ. Đồng thời, phong cách lãnh đạo chuyển hóa kết hợp với ghi nhận thành tích minh bạch sẽ củng cố niềm tin nội bộ, giữ chân đội ngũ nhân sự giàu kinh nghiệm và tạo nền tảng vững chắc cho giai đoạn mở rộng quy mô bền vững trong tương lai.`;

function countWordsFast(text: string): number {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    const isSpace = c === 32 || c === 10 || c === 13 || c === 9 || c === 160;
    if (isSpace) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      count += 1;
    }
  }
  return count;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getCleanVerdict(
  aiPct: number | null,
  simPct: number,
  aiBlockedForVnFile: boolean,
  belowThreshold = false,
  lowScoreMasked = false
): {
  headline: string;
  subline: string;
} {
  if (aiBlockedForVnFile) {
    if (simPct >= 25) {
      return {
        headline: 'Phát hiện trùng lặp nguồn mở đáng lưu ý',
        subline:
          'Đã hoàn tất đối chiếu đạo văn nguồn mở toàn bài cho tệp tiếng Việt (tệp tải lên tiếng Việt chỉ xuất báo cáo Trùng lặp).',
      };
    }
    return {
      headline: 'Tỷ lệ trùng lặp nguồn mở ở mức thấp',
      subline:
        'Đã hoàn tất đối chiếu đạo văn nguồn mở toàn bài cho tệp tiếng Việt (chế độ dán văn bản vẫn hỗ trợ check AI tiếng Việt).',
    };
  }

  if (belowThreshold) {
    return {
      headline: 'Chưa đủ 300 từ văn xuôi chuẩn Turnitin',
      subline:
        'Turnitin yêu cầu tối thiểu 300 từ văn xuôi liền mạch (không tính bảng, gạch đầu dòng, trích dẫn, tài liệu tham khảo) để xuất tỷ lệ AI.',
    };
  }

  if (lowScoreMasked) {
    return {
      headline: 'Dưới ngưỡng 20% (Ẩn theo chuẩn Turnitin *%)',
      subline:
        'Theo chuẩn Turnitin, tỷ lệ 1%–19% được ẩn dưới dạng *% và không tô màu để tránh báo oan văn bản do người viết.',
    };
  }

  const safeAi = aiPct ?? 0;
  if (safeAi >= 55) {
    return {
      headline: 'Văn bản mang nhiều dấu hiệu AI',
      subline:
        simPct >= 20
          ? 'Phát hiện đồng thời mật độ văn phong AI cao và nhiều đoạn trùng khớp nguồn mở.'
          : 'Phát hiện cấu trúc ngôn ngữ đặc trưng của mô hình ngôn ngữ lớn.',
    };
  }
  if (safeAi >= 20 || simPct >= 25) {
    return {
      headline: 'Văn phong hỗn hợp AI và người viết',
      subline:
        simPct >= 25
          ? 'Có tỷ lệ trùng lặp nguồn mở đáng lưu ý đi kèm một số đoạn có dấu hiệu AI.'
          : 'Một số đoạn văn xuôi có dấu hiệu AI hoặc AI paraphrase xen kẽ phần người tự viết.',
    };
  }
  return {
    headline: 'Văn bản chủ yếu do người viết',
    subline:
      'Nhịp độ câu tự nhiên, độ biến thiên từ vựng tốt và tỷ lệ trùng lặp nguồn mở thấp.',
  };
}

function ZeroGptGauge({
  value,
  label,
  isIdle = false,
  displayTextOverride,
}: {
  value: number | null;
  label: string;
  isIdle?: boolean;
  displayTextOverride?: string | null;
}) {
  const target = isIdle || value === null ? 0 : Math.max(0, Math.min(100, Math.round(value)));
  const [displayValue, setDisplayValue] = useState<number>(target);

  useEffect(() => {
    if (isIdle || value === null) {
      setDisplayValue(0);
      return;
    }
    let frameId = 0;
    const duration = 540;
    const start = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayValue(Math.round(target * eased));
      if (t < 1) frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [target, isIdle, value]);

  const radius = 76;
  const arcLen = Math.PI * radius;
  const strokeDashoffset =
    isIdle || value === null || displayTextOverride === '--%'
      ? arcLen
      : displayTextOverride === '*%'
        ? arcLen * 0.88
        : arcLen * (1 - target / 100);

  const strokeColor =
    isIdle || value === null || displayTextOverride === '--%'
      ? '#D1D5DB'
      : displayTextOverride === '*%'
        ? '#16A34A'
        : target >= 55
          ? '#DC2626'
          : target >= 20
            ? '#D97706'
            : '#16A34A';

  return (
    <div className="flex flex-col items-center">
      <div className="relative h-[106px] w-[188px]">
        <svg viewBox="0 0 188 106" className="h-full w-full overflow-visible" aria-hidden="true">
          <path
            d="M 18 94 A 76 76 0 0 1 170 94"
            fill="none"
            stroke="#E5E7EB"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <path
            d="M 18 94 A 76 76 0 0 1 170 94"
            fill="none"
            stroke={strokeColor}
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray={arcLen}
            strokeDashoffset={strokeDashoffset}
            className="ts-gauge-arc"
          />
        </svg>

        <div className="absolute inset-x-0 bottom-1 flex flex-col items-center">
          <span
            className="text-[32px] font-bold leading-none tracking-tight tabular-nums"
            style={{
              color:
                isIdle || value === null || displayTextOverride === '--%'
                  ? '#9CA3AF'
                  : '#111827',
            }}
          >
            {displayTextOverride
              ? displayTextOverride
              : isIdle || value === null
                ? '--%'
                : `${displayValue}%`}
          </span>
          <span className="mt-1.5 text-[12px] font-medium text-[#6B7280]">{label}</span>
        </div>
      </div>
    </div>
  );
}

export function ClientIntegrityCheckerView({
  currentUser = null,
  userProfile = null,
  isAdminTab = false,
  onOpenAuth,
  onOpenWallet,
  onToast,
}: ClientIntegrityCheckerViewProps) {
  const isAuthenticated = Boolean(currentUser);
  const [inputMode, setInputMode] = useState<'paste' | 'file'>(
    isAuthenticated ? 'file' : 'paste'
  );
  const [pastedText, setPastedText] = useState(() => {
    try {
      return sessionStorage.getItem(DRAFT_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [walletInternalFree, setWalletInternalFree] = useState(false);
  const [insufficientBalance, setInsufficientBalance] = useState(false);
  const [pdfBuildError, setPdfBuildError] = useState<string | null>(null);
  const isInternalFree =
    walletInternalFree ||
    (Boolean(currentUser?.emailVerified) &&
      userProfile?.status === 'active' &&
      (userProfile?.role === 'owner' ||
        userProfile?.role === 'admin' ||
        userProfile?.role === 'staff'));

  const canCustomizeAuthorName = Boolean(isAdminTab || isInternalFree);
  const defaultAccountAuthor =
    userProfile?.displayName ||
    currentUser?.displayName ||
    currentUser?.email?.split('@')[0] ||
    'Khách hàng AssignMart';
  const [customAuthorName, setCustomAuthorName] = useState<string>(() => {
    try {
      return sessionStorage.getItem('assignmart_admin_checker_author_v1') || '';
    } catch {
      return '';
    }
  });
  const effectiveAuthorLabel =
    canCustomizeAuthorName && customAuthorName.trim()
      ? customAuthorName.trim()
      : defaultAccountAuthor;

  useEffect(() => {
    try {
      if (customAuthorName) {
        sessionStorage.setItem('assignmart_admin_checker_author_v1', customAuthorName);
      } else {
        sessionStorage.removeItem('assignmart_admin_checker_author_v1');
      }
    } catch {
      // ignore storage errors
    }
  }, [customAuthorName]);

  useEffect(() => {
    try {
      if (pastedText) {
        sessionStorage.setItem(DRAFT_STORAGE_KEY, pastedText);
      } else {
        sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [pastedText]);

  useEffect(() => {
    if (!currentUser) {
      setWalletBalance(null);
      setWalletInternalFree(false);
      return;
    }
    let cancelled = false;
    const syncWallet = () => {
      void fetchMyWallet()
        .then((w) => {
          if (cancelled) return;
          setWalletBalance(w.balance);
          setWalletInternalFree(w.isInternalFree);
        })
        .catch(() => {});
    };
    syncWallet();
    const onWalletEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ balance?: number }>).detail;
      if (typeof detail?.balance === 'number') {
        setWalletBalance(detail.balance);
      } else {
        syncWallet();
      }
    };
    window.addEventListener('assignmart:wallet-updated', onWalletEvent);
    return () => {
      cancelled = true;
      window.removeEventListener('assignmart:wallet-updated', onWalletEvent);
    };
  }, [currentUser]);
  const [pickedFileInfo, setPickedFileInfo] = useState<ExtractedPickedFile | null>(null);
  const [extractingFile, setExtractingFile] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [isEditing, setIsEditing] = useState(true);
  const [highlightFilter, setHighlightFilter] = useState<'all' | 'ai' | 'sim'>('all');
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);

  const [checking, setChecking] = useState(false);
  const [confirmingCharge, setConfirmingCharge] = useState(false);
  const [pendingScanSpec, setPendingScanSpec] = useState<PendingPaidScanSpec | null>(null);
  const [scanPhaseIdx, setScanPhaseIdx] = useState(0);
  const [scanElapsedSec, setScanElapsedSec] = useState(0);
  const [scanProgressPct, setScanProgressPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PlagiarismCheckPublicDto | null>(null);

  const [blobSimPdfUrl, setBlobSimPdfUrl] = useState<string | null>(null);
  const [blobAiPdfUrl, setBlobAiPdfUrl] = useState<string | null>(null);
  const [buildingPdfs, setBuildingPdfs] = useState(false);
  const [visibleSegCount, setVisibleSegCount] = useState(240);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rightPanelRef = useRef<HTMLDivElement | null>(null);
  const highlightScrollRef = useRef<HTMLDivElement | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const pdfBuildGenRef = useRef(0);
  const scanLockRef = useRef(false);

  const activeMode: 'paste' | 'file' = isAuthenticated ? inputMode : 'paste';
  const isScanBusy = checking || confirmingCharge;

  const clearBlobUrls = useCallback(() => {
    pdfBuildGenRef.current += 1;
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
    blobUrlsRef.current = [];
    setBlobSimPdfUrl(null);
    setBlobAiPdfUrl(null);
    setBuildingPdfs(false);
  }, []);

  useEffect(() => () => clearBlobUrls(), [clearBlobUrls]);

  useEffect(() => {
    if (!checking) {
      setScanPhaseIdx(0);
      setScanElapsedSec(0);
      setScanProgressPct(0);
      return;
    }
    const startedAt = Date.now();
    setScanPhaseIdx(0);
    setScanElapsedSec(0);
    setScanProgressPct(6);
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setScanElapsedSec(Math.floor(elapsed / 1000));
      if (elapsed < 2200) {
        setScanPhaseIdx(0);
      } else if (elapsed < 5000) {
        setScanPhaseIdx(1);
      } else if (elapsed < 7600) {
        setScanPhaseIdx(2);
      } else {
        setScanPhaseIdx(3);
      }
      // Smoothly ease up to 95% over ~9 seconds while real scan completes
      const eased = Math.min(95, Math.round(6 + 89 * (1 - Math.exp(-elapsed / 3600))));
      setScanProgressPct(eased);
    }, 250);
    return () => window.clearInterval(timer);
  }, [checking]);

  useEffect(() => {
    setVisibleSegCount(240);
    if (result && !isEditing && highlightScrollRef.current) {
      highlightScrollRef.current.scrollTop = 0;
    }
  }, [result, isEditing]);

  const buildPdfsInBackground = useCallback(
    (scanResult: PlagiarismCheckPublicDto, authorLabel: string) => {
      const gen = pdfBuildGenRef.current + 1;
      pdfBuildGenRef.current = gen;
      setBuildingPdfs(true);

      setPdfBuildError(null);
      setTimeout(() => {
        void (async () => {
          try {
            const simBlob = await generateBrowserTurnitinSimPdfBlob({
              type: 'similarity',
              result: scanResult,
              author: authorLabel,
            });
            if (pdfBuildGenRef.current !== gen) return;
            const simUrl = URL.createObjectURL(simBlob);
            blobUrlsRef.current.push(simUrl);
            setBlobSimPdfUrl(simUrl);

            if (!scanResult.aiBlockedForVietnameseFile) {
              await new Promise((r) => setTimeout(r, 16));
              if (pdfBuildGenRef.current !== gen) return;
              const aiBlob = await generateBrowserTurnitinSimPdfBlob({
                type: 'ai',
                result: scanResult,
                author: authorLabel,
              });
              if (pdfBuildGenRef.current !== gen) return;
              const aiUrl = URL.createObjectURL(aiBlob);
              blobUrlsRef.current.push(aiUrl);
              setBlobAiPdfUrl(aiUrl);
            }
          } catch (err) {
            if (pdfBuildGenRef.current === gen) {
              setPdfBuildError(
                err instanceof Error
                  ? err.message
                  : 'Không thể tạo tệp PDF báo cáo. Bấm thử lại miễn phí.'
              );
            }
          } finally {
            if (pdfBuildGenRef.current === gen) {
              setBuildingPdfs(false);
            }
          }
        })();
      }, 32);
    },
    []
  );

  const pastedWordCount = useMemo(() => countWordsFast(pastedText), [pastedText]);
  const pastedIsVietnamese = useMemo(() => {
    if (!pastedText) return false;
    const sample = pastedText.length > 4000 ? pastedText.slice(0, 4000) : pastedText;
    return sample.trim() ? isVietnameseDocumentText(sample) : false;
  }, [pastedText]);

  const wordCount = activeMode === 'file' ? pickedFileInfo?.wordCount ?? 0 : pastedWordCount;
  const isVietnameseFile = activeMode === 'file' && Boolean(pickedFileInfo?.isVietnamese);

  const handleSelectFile = async (file: File | null) => {
    setErrorMsg(null);
    setResult(null);
    clearBlobUrls();
    if (!file) {
      setPickedFileInfo(null);
      return;
    }
    setExtractingFile(true);
    try {
      const info = await extractFileTextInBrowser(file);
      setPickedFileInfo({
        file,
        text: info.text,
        wordCount: info.wordCount,
        isVietnamese: info.isVietnamese,
        richBlocks: info.richBlocks,
        fileSizeBytes: info.fileSizeBytes ?? file.size,
      });
      if (!info.isVietnamese) {
        prewarmBrowserNeuralAi();
      }
      setIsEditing(true);
    } catch (err) {
      setPickedFileInfo(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể đọc tệp tải lên. Vui lòng thử lại.'
      );
    } finally {
      setExtractingFile(false);
    }
  };

  const handleClear = () => {
    setPastedText('');
    setPickedFileInfo(null);
    setResult(null);
    setErrorMsg(null);
    setClipboardNotice(null);
    setIsEditing(true);
    clearBlobUrls();
  };

  const handlePasteFromClipboard = async () => {
    setClipboardNotice(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setClipboardNotice('Clipboard đang trống.');
        return;
      }
      setPastedText(clip);
      setResult(null);
      setIsEditing(true);
    } catch {
      setClipboardNotice('Trình duyệt chưa cấp quyền dán tự động — hãy bấm Ctrl+V trực tiếp.');
    }
  };

  const handleLoadSample = (sample: string) => {
    setInputMode('paste');
    setPastedText(sample);
    setResult(null);
    setErrorMsg(null);
    setIsEditing(true);
  };

  const runFullScan = async (params: {
    text: string;
    filename: string;
    inputSource: 'paste' | 'file';
    fullMode: boolean;
    richBlocks?: RichDocBlock[];
    fileSizeBytes?: number;
    chargedTxId?: string;
  }) => {
    setErrorMsg(null);
    setPdfBuildError(null);
    clearBlobUrls();
    setChecking(true);
    try {
      const minScanMs = params.fullMode ? 9000 : 4800;
      const [scanResult] = await Promise.all([
        runBrowserOpenSourceAndAiScan({
          text: params.text,
          filename: params.filename,
          inputSource: params.inputSource,
          isAuthenticated,
          fullMode: params.fullMode,
          richBlocks: params.richBlocks,
          fileSizeBytes: params.fileSizeBytes,
        }),
        new Promise<void>((resolve) => window.setTimeout(resolve, minScanMs)),
      ]);

      setScanProgressPct(100);
      setResult(scanResult);
      setIsEditing(false);
      setHighlightFilter('all');

      if (params.fullMode && isAuthenticated) {
        buildPdfsInBackground(scanResult, effectiveAuthorLabel);
        onToast('Đã hoàn tất kiểm tra toàn bài.');
      }

      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        requestAnimationFrame(() => {
          rightPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
    } catch (err) {
      let msg =
        err instanceof Error ? err.message : 'Không thể hoàn tất phân tích. Vui lòng thử lại.';
      if (params.chargedTxId) {
        const refRes = await refundTurnitinCheckToWallet(params.chargedTxId, 'Quét thất bại');
        if (refRes.ok) {
          if (typeof refRes.balance === 'number') {
            setWalletBalance(refRes.balance);
            window.dispatchEvent(
              new CustomEvent('assignmart:wallet-updated', { detail: { balance: refRes.balance } })
            );
          }
          msg += ' Hệ thống đã tự động hoàn lại 20.000đ vào Ví của bạn.';
          onToast('Đã tự động hoàn lại 20.000đ vào Ví do lỗi xử lý.');
        }
      }
      setErrorMsg(msg);
    } finally {
      setChecking(false);
      scanLockRef.current = false;
    }
  };

  useEffect(() => {
    if (!pendingScanSpec) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmingCharge) {
        setPendingScanSpec(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [pendingScanSpec, confirmingCharge]);

  const handleConfirmPaidScan = async () => {
    if (!pendingScanSpec) return;
    if (scanLockRef.current || checking || confirmingCharge) return;
    scanLockRef.current = true;
    setConfirmingCharge(true);
    setErrorMsg(null);
    setInsufficientBalance(false);
    const spec = pendingScanSpec;
    const reqId = `scan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const chargeRes = await consumeTurnitinCheckFromWallet(spec.filename, reqId);
      if (!chargeRes.ok) {
        setInsufficientBalance(true);
        setWalletBalance(chargeRes.balance ?? walletBalance);
        setErrorMsg(
          chargeRes.error ||
            `Số dư ví chưa đủ ${TURNITIN_CHECK_PRICE_VND.toLocaleString('vi-VN')}đ. Vui lòng nạp thêm vào Ví.`
        );
        setPendingScanSpec(null);
        scanLockRef.current = false;
        return;
      }
      if (typeof chargeRes.balance === 'number') {
        setWalletBalance(chargeRes.balance);
        window.dispatchEvent(
          new CustomEvent('assignmart:wallet-updated', { detail: { balance: chargeRes.balance } })
        );
      }
      setPendingScanSpec(null);
      setConfirmingCharge(false);
      await runFullScan({ ...spec, chargedTxId: chargeRes.txId });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xác thực thanh toán Ví.');
      setPendingScanSpec(null);
      scanLockRef.current = false;
    } finally {
      setConfirmingCharge(false);
    }
  };

  const handleRunScan = async () => {
    if (scanLockRef.current || checking || confirmingCharge) return;
    setInsufficientBalance(false);
    if (activeMode === 'file') {
      if (!isAuthenticated) {
        onOpenAuth?.('Đăng nhập để tải tệp toàn bài và xuất 2 báo cáo PDF chuẩn Turnitin.');
        return;
      }
      if (!pickedFileInfo) {
        setErrorMsg('Vui lòng chọn tệp (.docx, .pdf, .txt hoặc .md) trước khi kiểm tra.');
        return;
      }
      const fileSpec = {
        text: pickedFileInfo.text,
        filename: pickedFileInfo.file.name,
        inputSource: 'file' as const,
        fullMode: true,
        richBlocks: pickedFileInfo.richBlocks,
        fileSizeBytes: pickedFileInfo.fileSizeBytes ?? pickedFileInfo.file.size,
      };
      if (isInternalFree) {
        scanLockRef.current = true;
        await runFullScan(fileSpec);
        return;
      }
      setPendingScanSpec({
        ...fileSpec,
        wordCount: pickedFileInfo.wordCount,
      });
      return;
    }

    if (pastedWordCount < 15) {
      setErrorMsg('Vui lòng dán hoặc nhập tối thiểu 15 từ để hệ thống phân tích.');
      return;
    }

    if (isInternalFree) {
      scanLockRef.current = true;
      await runFullScan({
        text: pastedText.trim(),
        filename: pastedIsVietnamese ? 'Van_Ban_Noi_Bo_Full.txt' : 'English_Essay_Full.txt',
        inputSource: 'paste',
        fullMode: true,
      });
      return;
    }

    const useFullPaste = isAuthenticated;
    if (useFullPaste) {
      setPendingScanSpec({
        text: pastedText.trim(),
        filename: pastedIsVietnamese
          ? 'Van_Ban_Tieng_Viet_Full.txt'
          : 'English_Essay_Full.txt',
        inputSource: 'file',
        fullMode: true,
        wordCount: pastedWordCount,
      });
      return;
    }

    scanLockRef.current = true;
    await runFullScan({
      text: pastedText.trim(),
      filename: 'Van_Ban_Dan_Truc_Tiep.txt',
      inputSource: 'paste',
      fullMode: false,
    });
  };

  const isTurnitinBelowThreshold = Boolean(
    result && !result.aiBlockedForVietnameseFile && result.aiDetection.belowThreshold
  );
  const isTurnitinLowMasked = Boolean(
    result &&
      !result.aiBlockedForVietnameseFile &&
      !isTurnitinBelowThreshold &&
      result.aiLowScoreMasked
  );
  const primaryGaugeOverride = isTurnitinBelowThreshold
    ? '--%'
    : isTurnitinLowMasked
      ? '*%'
      : null;

  const verdict = result
    ? getCleanVerdict(
        result.aiDetection.detectedPct,
        result.overallSimilarityPct,
        result.aiBlockedForVietnameseFile,
        isTurnitinBelowThreshold,
        isTurnitinLowMasked
      )
    : null;

  const primaryGaugeValue = result
    ? result.aiBlockedForVietnameseFile
      ? result.overallSimilarityPct
      : result.aiDetection.detectedPct
    : null;
  const primaryGaugeLabel = result
    ? result.aiBlockedForVietnameseFile
      ? 'Trùng lặp nguồn mở'
      : 'Văn phong AI'
    : 'Văn phong AI';

  const cleanStemForDownload =
    (result?.originalFilename || 'AssignMart')
      .replace(/\.[^.]+$/, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'AssignMart';

  return (
    <div className="ts-studio space-y-4">
      {isAdminTab ? (
        <WorkspaceHeader
          title="Kiểm tra AI và độ tương đồng"
          description="Dán tối đa 250 từ để xem nhanh hoặc tải tệp để kiểm tra toàn bài và xuất hai báo cáo PDF."
          actions={<StatusBadge>{isInternalFree ? 'Miễn phí nội bộ' : '20.000 ₫/lượt qua ví'}</StatusBadge>}
        />
      ) : (
      <div
        role="note"
        className="flex items-center gap-2.5 rounded-xl border border-[#D5E2F6] bg-[#F4F8FE] px-4 py-2.5 text-[13px] leading-snug text-[#0A162E]"
      >
        <Info className="h-4 w-4 shrink-0 text-[#12489B]" aria-hidden="true" />
        <p>
          <strong className="font-semibold">Kiểm tra Đạo văn &amp; Văn phong AI (Tiếng Anh &amp; Tiếng Việt):</strong>{' '}
          Dán văn bản xem nhanh <strong>miễn phí</strong> (250 từ) · Hoặc tải tệp toàn bài &amp; xuất
          2 báo cáo PDF chuẩn Turnitin ({isInternalFree ? 'Miễn phí nội bộ' : '20.000đ/lượt qua Ví'} · không lưu bài lên kho trường).
        </p>
      </div>

      )}

      {canCustomizeAuthorName && (
        <div className={isAdminTab ? 'flex flex-wrap items-center justify-between gap-3 text-sm text-slate-700' : 'flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-4 py-2.5 text-xs'}>
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <label
              htmlFor="admin-checker-author-input"
              className="font-bold text-[#0B2559] whitespace-nowrap"
            >
              {isAdminTab ? 'Người kiểm tra trên PDF' : 'Tên người check trên PDF:'}
            </label>
            <input
              id="admin-checker-author-input"
              type="text"
              value={customAuthorName}
              onChange={(e) => setCustomAuthorName(e.target.value)}
              placeholder={`Mặc định: ${defaultAccountAuthor}`}
              className="flex-1 min-w-[180px] max-w-xs rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs text-[#111827] placeholder:text-zinc-400 focus:border-[#12489B] focus:outline-none"
            />
            {customAuthorName.trim() && (
              <button
                type="button"
                onClick={() => setCustomAuthorName('')}
                className="rounded-md px-2 py-1 text-[11px] font-semibold text-zinc-500 hover:bg-white hover:text-slate-800"
              >
                Xóa
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-600">
              Hiển thị: <strong className="text-[#0B2559]">{effectiveAuthorLabel}</strong>
            </span>
            {result && result.canDownloadPdfs && !buildingPdfs && (
              <button
                type="button"
                onClick={() => {
                  buildPdfsInBackground(result, effectiveAuthorLabel);
                  onToast(`Đang cập nhật tên "${effectiveAuthorLabel}" lên báo cáo PDF...`);
                }}
                className="ts-press rounded-lg bg-[#0B2559] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#12489B]"
              >
                Cập nhật lên PDF
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Split Studio */}
      <div className="checker-sheet overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_10px_28px_-14px_rgba(16,24,40,0.08)]">
        {checking ? (
          <div className="ts-scan-track" aria-hidden="true">
            <div className="ts-scan-bar" />
          </div>
        ) : (
          <div className="h-[2px] w-full bg-transparent" aria-hidden="true" />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 lg:divide-x lg:divide-[#E5E7EB]">
          {/* LEFT WORKSPACE (7 COLS) */}
          <div className="flex flex-col bg-white lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] px-4 py-2.5 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                {isAuthenticated ? (
                  <div
                    role="tablist"
                    aria-label="Chế độ kiểm tra"
                    className="inline-flex rounded-lg bg-[#F3F4F6] p-0.5"
                  >
                    <button
                      type="button"
                      role="tab"
                      disabled={isScanBusy}
                      aria-selected={activeMode === 'file'}
                      onClick={() => {
                        setInputMode('file');
                        setResult(null);
                        clearBlobUrls();
                        setIsEditing(true);
                        setErrorMsg(null);
                      }}
                      className={`ts-press inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${
                        activeMode === 'file'
                          ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Tải tệp xuất PDF</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      disabled={isScanBusy}
                      aria-selected={activeMode === 'paste'}
                      onClick={() => {
                        setInputMode('paste');
                        setResult(null);
                        clearBlobUrls();
                        setIsEditing(true);
                        setErrorMsg(null);
                      }}
                      className={`ts-press inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${
                        activeMode === 'paste'
                          ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Dán văn bản</span>
                    </button>
                  </div>
                ) : (
                  <span className="text-[13px] font-semibold text-[#111827]">
                    Kiểm tra nhanh miễn phí
                  </span>
                )}

                {isAuthenticated && (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-[11.5px] font-semibold text-[#0B2559]">
                    <Wallet className="h-3.5 w-3.5 text-[#12489B]" />
                    <span>
                      {isInternalFree
                        ? 'Nội bộ (Miễn phí)'
                        : `Ví: ${walletBalance !== null ? walletBalance.toLocaleString('vi-VN') : '...'}đ`}
                    </span>
                    {!isInternalFree && onOpenWallet && (
                      <button
                        type="button"
                        onClick={onOpenWallet}
                        className="ml-1 rounded bg-[#12489B] px-1.5 py-0.5 text-[10.5px] font-bold text-white hover:bg-[#0B2559]"
                      >
                        Nạp ví
                      </button>
                    )}
                  </div>
                )}

                {insufficientBalance && onOpenWallet && (
                  <button
                    type="button"
                    onClick={onOpenWallet}
                    className="ts-press inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700"
                  >
                    <Wallet className="h-3 w-3" />
                    <span>Nạp tiền vào Ví ngay</span>
                  </button>
                )}

                {result && (
                  <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => setIsEditing(false)}
                      className={`ts-press rounded-md px-2.5 py-1 text-xs font-medium ${
                        !isEditing
                          ? 'bg-[#111827] text-white'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      Đánh dấu câu
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className={`ts-press rounded-md px-2.5 py-1 text-xs font-medium ${
                        isEditing
                          ? 'bg-[#111827] text-white'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      {activeMode === 'file' ? 'Đổi tệp' : 'Chỉnh sửa'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1">
                {activeMode === 'paste' && (
                  <>
                    <button
                      type="button"
                      disabled={isScanBusy}
                      onClick={() => void handlePasteFromClipboard()}
                      className="ts-press inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Clipboard className="h-3.5 w-3.5" />
                      <span>Dán</span>
                    </button>
                    <button
                      type="button"
                      disabled={isScanBusy}
                      onClick={() => handleLoadSample(SAMPLE_EN_ESSAY)}
                      className="ts-press rounded-md px-2 py-1 text-xs font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      Mẫu EN
                    </button>
                    <button
                      type="button"
                      disabled={isScanBusy}
                      onClick={() => handleLoadSample(SAMPLE_VI_ESSAY)}
                      className="ts-press rounded-md px-2 py-1 text-xs font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      Mẫu VI
                    </button>
                  </>
                )}
                {(pastedText || pickedFileInfo) && (
                  <button
                    type="button"
                    disabled={isScanBusy}
                    onClick={handleClear}
                    aria-label="Xóa nội dung"
                    className="ts-press inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Xóa</span>
                  </button>
                )}
              </div>
            </div>

            {clipboardNotice && (
              <div className="border-b border-[#E5E7EB] bg-[#F9FAFB] px-5 py-2 text-xs text-[#4B5563]">
                {clipboardNotice}
              </div>
            )}

            {/* Main Paper Canvas */}
            <div className="relative flex min-h-[400px] flex-1 flex-col sm:min-h-[460px]">
              {result && !isEditing ? (
                <div className="ts-reveal flex flex-1 flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3F4F6] bg-[#FCFCFD] px-5 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setHighlightFilter('all')}
                        className={`ts-press rounded-md px-2 py-0.5 text-[11.5px] font-medium ${
                          highlightFilter === 'all'
                            ? 'bg-[#111827] text-white'
                            : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
                        }`}
                      >
                        Tất cả
                      </button>
                      {!result.aiBlockedForVietnameseFile && (
                        <button
                          type="button"
                          onClick={() =>
                            setHighlightFilter((prev) => (prev === 'ai' ? 'all' : 'ai'))
                          }
                          className={`ts-press inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11.5px] font-medium ${
                            highlightFilter === 'ai'
                              ? 'bg-[#FEF08A] text-[#111827]'
                              : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                          }`}
                        >
                          <span className="h-2.5 w-2.5 rounded-[2px] bg-[#FEF08A] ring-1 ring-[#FACC15]" />
                          <span>Văn phong AI</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setHighlightFilter((prev) => (prev === 'sim' ? 'all' : 'sim'))
                        }
                        className={`ts-press inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11.5px] font-medium ${
                          highlightFilter === 'sim'
                            ? 'bg-[#FFE4E6] text-[#111827]'
                            : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                        }`}
                      >
                        <span className="h-2.5 w-2.5 rounded-[2px] bg-[#FFE4E6] ring-1 ring-[#FB7185]/70" />
                        <span>Trùng nguồn mở</span>
                      </button>
                    </div>

                    <span className="text-[11.5px] tabular-nums text-[#6B7280]">
                      {result.analyzedWords.toLocaleString('vi-VN')}/
                      {result.totalWords.toLocaleString('vi-VN')} từ
                    </span>
                  </div>

                  <div
                    ref={highlightScrollRef}
                    onScroll={(e) => {
                      const el = e.currentTarget;
                      if (
                        result &&
                        visibleSegCount < result.annotatedSegments.length &&
                        el.scrollTop + el.clientHeight >= el.scrollHeight - 280
                      ) {
                        setVisibleSegCount((prev) =>
                          Math.min(result.annotatedSegments.length, prev + 240)
                        );
                      }
                    }}
                    className="ts-scroll max-h-[500px] flex-1 overflow-y-auto px-5 py-5 text-[15px] leading-[1.85] text-[#111827] sm:px-6"
                  >
                    <div className="whitespace-pre-wrap">
                      {result.annotatedSegments.slice(0, visibleSegCount).map((seg, idx) => {
                        if (seg.highlight === 'none') {
                          return <span key={idx}>{seg.text}</span>;
                        }
                        const isAiKind =
                          seg.highlight === 'ai_only' || seg.highlight === 'ai_revised';
                        const isSimKind = seg.highlight === 'similarity';
                        const dimmed =
                          (highlightFilter === 'ai' && isSimKind) ||
                          (highlightFilter === 'sim' && isAiKind);

                        if (seg.highlight === 'both') {
                          const cls =
                            highlightFilter === 'ai'
                              ? 'ts-hl-ai'
                              : highlightFilter === 'sim'
                                ? 'ts-hl-sim'
                                : 'ts-hl-both';
                          return (
                            <mark key={idx} className={cls}>
                              {seg.text}
                            </mark>
                          );
                        }
                        if (seg.highlight === 'similarity') {
                          return (
                            <mark
                              key={idx}
                              title={
                                seg.sourceIdx
                                  ? `Trùng khớp nguồn mở #${seg.sourceIdx}`
                                  : 'Trùng khớp nguồn mở'
                              }
                              className={`ts-hl-sim ${dimmed ? 'ts-hl-dim' : ''}`}
                            >
                              {seg.text}
                            </mark>
                          );
                        }
                        if (seg.highlight === 'ai_only') {
                          return (
                            <mark
                              key={idx}
                              title="Đoạn văn mang dấu vết AI"
                              className={`ts-hl-ai ${dimmed ? 'ts-hl-dim' : ''}`}
                            >
                              {seg.text}
                            </mark>
                          );
                        }
                        return (
                          <mark
                            key={idx}
                            title="Đoạn văn chỉnh sửa / paraphrase bằng AI"
                            className={`ts-hl-ai-rev ${dimmed ? 'ts-hl-dim' : ''}`}
                          >
                            {seg.text}
                          </mark>
                        );
                      })}
                    </div>

                    {visibleSegCount < result.annotatedSegments.length && (
                      <div className="mt-4 flex items-center justify-center gap-2 border-t border-[#F3F4F6] pt-3">
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleSegCount((prev) =>
                              Math.min(result.annotatedSegments.length, prev + 360)
                            )
                          }
                          className="ts-press rounded-lg border border-[#D1D5DB] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6]"
                        >
                          Hiện thêm nội dung (
                          {Math.round(
                            (visibleSegCount / result.annotatedSegments.length) * 100
                          )}
                          %)
                        </button>
                        <button
                          type="button"
                          onClick={() => setVisibleSegCount(result.annotatedSegments.length)}
                          className="ts-press rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
                        >
                          Hiện toàn bộ
                        </button>
                      </div>
                    )}

                    {/* 250-Word Preview Cutoff Overlay for Guests */}
                    {result.isTruncatedTo500 && result.blurredOverflowText && (
                      <div className="relative mt-5 max-h-[176px] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-4">
                        <div
                          aria-hidden="true"
                          className="pointer-events-none select-none whitespace-pre-wrap text-[14.5px] leading-[1.75] text-[#4B5563] blur-[5px]"
                        >
                          {result.blurredOverflowText}
                        </div>

                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-white/55 via-white/90 to-white px-5 text-center backdrop-blur-[1.5px]">
                          <p className="text-xs font-semibold text-[#111827] tabular-nums">
                            Đã ẩn {result.hiddenWordCount.toLocaleString('vi-VN')} từ còn lại của bài viết
                          </p>
                          {isAuthenticated ? (
                            <>
                              <p className="mt-1 max-w-sm text-xs text-[#6B7280]">
                                Đang ở chế độ xem thử nhanh 250 từ cho văn bản dán tiếng Việt. Chuyển sang{' '}
                                <strong>Tải tệp xuất PDF</strong> hoặc bấm bên dưới để quét trùng lặp toàn bài.
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  if (scanLockRef.current || checking || confirmingCharge) return;
                                  const pasteSpec = {
                                    text: pastedText.trim(),
                                    filename: 'Van_Ban_Toan_Bai.txt',
                                    inputSource: 'paste' as const,
                                    fullMode: true,
                                    wordCount: pastedWordCount,
                                  };
                                  if (isInternalFree) {
                                    scanLockRef.current = true;
                                    void runFullScan(pasteSpec);
                                    return;
                                  }
                                  setPendingScanSpec(pasteSpec);
                                }}
                                className="ts-press mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#0B2559] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#12489B]"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                <span>Mở khóa quét toàn bài ({pastedWordCount.toLocaleString('vi-VN')} từ)</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <p className="mt-1 max-w-sm text-xs text-[#6B7280]">
                                Đăng nhập miễn phí để mở khóa tải tệp toàn bài (.docx, .pdf) và xuất 2
                                báo cáo PDF chuẩn Turnitin.
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenAuth?.(
                                    'Đăng nhập để mở khóa quét toàn bài và xuất 2 file PDF chuẩn Turnitin.'
                                  )
                                }
                                className="ts-press mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#0B2559] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#12489B]"
                              >
                                <Lock className="h-3.5 w-3.5" />
                                <span>Đăng nhập kiểm tra toàn bài</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : activeMode === 'file' && isAuthenticated ? (
                <div className="flex flex-1 flex-col justify-center p-5 sm:p-6">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      void handleSelectFile(e.dataTransfer.files?.[0] ?? null);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    className={`ts-press flex min-h-[250px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center ${
                      isDragging
                        ? 'border-[#12489B] bg-[#F0F5FF]'
                        : pickedFileInfo
                          ? 'border-[#D1D5DB] bg-[#FAFAFB] hover:border-[#9CA3AF]'
                          : 'border-[#D1D5DB] bg-[#FAFAFB] hover:border-[#12489B] hover:bg-[#F8FAFF]'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".docx,.pdf,.txt,.md,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,text/plain,text/markdown"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        e.target.value = '';
                        void handleSelectFile(f);
                      }}
                    />

                    {extractingFile ? (
                      <>
                        <Loader2 className="h-6 w-6 animate-spin text-[#12489B]" />
                        <p className="mt-3 text-sm font-medium text-[#111827]">
                          Đang đọc tệp trên trình duyệt...
                        </p>
                      </>
                    ) : pickedFileInfo ? (
                      <>
                        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111827]">
                          <FileText className="h-5 w-5" />
                        </div>
                        <p title={isAdminTab ? pickedFileInfo.file.name : undefined} className="checker-filename mt-3 max-w-full truncate text-sm font-semibold text-[#111827]">
                          {pickedFileInfo.file.name}
                        </p>
                        <p className="mt-1 text-xs text-[#6B7280] tabular-nums">
                          {formatBytes(pickedFileInfo.file.size)} ·{' '}
                          {pickedFileInfo.wordCount.toLocaleString('vi-VN')} từ ·{' '}
                          <span className="font-medium text-[#12489B] underline underline-offset-2">
                            Chọn tệp khác
                          </span>
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#374151]">
                          <Upload className="h-5 w-5" />
                        </div>
                        <p className="mt-3 text-sm font-semibold text-[#111827]">
                          Kéo thả tệp vào đây hoặc{' '}
                          <span className="text-[#12489B] underline underline-offset-2">
                            chọn từ máy
                          </span>
                        </p>
                        <p className="mt-1 text-xs text-[#6B7280]">
                          Hỗ trợ .docx, .pdf, .txt, .md (tối đa 15MB) · Không lưu bài lên kho
                          trường
                        </p>
                      </>
                    )}
                  </div>

                  <div className="mt-4 rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] px-4 py-3 text-xs leading-relaxed text-[#4B5563]">
                    <div className="flex items-center gap-2 text-[#111827]">
                      <Check className="h-4 w-4 shrink-0 text-[#16A34A]" />
                      <span>
                        <strong>
                          {pickedFileInfo?.isVietnamese
                            ? 'Tệp tiếng Việt — Đã mở khóa toàn bài:'
                            : 'Đã mở khóa toàn bài:'}
                        </strong>{' '}
                        Quét 100% văn bản và xuất trọn bộ 2 file PDF chuẩn Turnitin (Trùng lặp đạo văn + Văn phong AI).
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-1 flex-col">
                  <textarea
                    value={pastedText}
                    readOnly={isScanBusy}
                    onChange={(e) => {
                      if (isScanBusy) return;
                      setPastedText(e.target.value);
                      if (result) setResult(null);
                    }}
                    placeholder="Dán đoạn văn bản tiếng Anh hoặc tiếng Việt tại đây để kiểm tra miễn phí..."
                    className="ts-scroll min-h-[380px] w-full flex-1 resize-none border-0 bg-transparent px-5 py-5 text-[15px] leading-[1.8] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none read-only:opacity-75 sm:px-6"
                  />
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="mx-5 mb-4 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

            {/* Bottom Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-[#FAFAFB] px-4 py-3 sm:px-5">
              <div className="flex flex-col gap-1.5">
                {activeMode === 'file' || isAuthenticated ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B5563] tabular-nums">
                    <span className="font-semibold text-[#111827]">
                      {wordCount.toLocaleString('vi-VN')} từ
                    </span>
                    <span className="text-[#D1D5DB]">|</span>
                    <span className="font-medium text-[#15803D]">
                      Đã đăng nhập · Không giới hạn từ
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B5563] tabular-nums">
                    <span className="font-semibold text-[#111827]">
                      {wordCount.toLocaleString('vi-VN')} từ
                    </span>
                    <span className="text-[#D1D5DB]">|</span>
                    <span className="font-medium text-[#15803D]">Kiểm tra miễn phí</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isAuthenticated && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenAuth?.(
                        'Đăng nhập để tải lên tệp .docx/.pdf và xuất 2 báo cáo PDF chuẩn Turnitin.'
                      )
                    }
                    className="ts-press inline-flex items-center gap-1.5 rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6]"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Đăng nhập tải tệp</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isScanBusy || extractingFile}
                  onClick={() => void handleRunScan()}
                  className="ts-press inline-flex items-center gap-2 rounded-lg bg-[#0B2559] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#12489B] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isScanBusy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>
                        {confirmingCharge
                          ? 'Đang xác nhận thanh toán...'
                          : `Đang phân tích (${scanProgressPct}%)...`}
                      </span>
                    </>
                  ) : activeMode === 'file' ? (
                    <>
                      <span>Quét toàn bài &amp; Xuất PDF</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  ) : (
                    <>
                      <span>Kiểm tra văn bản</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT INSPECTOR RAIL (5 COLS) */}
          <div
            ref={rightPanelRef}
            aria-live="polite"
            className="flex flex-col bg-[#FAFAFB] lg:col-span-5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] px-5 py-3 text-xs">
              <span className="font-semibold text-[#111827]">Kết quả phân tích</span>
              <span className="text-[#6B7280] tabular-nums">
                {isAuthenticated ? 'Chế độ toàn bài · PDF' : 'Miễn phí · Không lưu bài'}
              </span>
            </div>

            {checking ? (
              <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-2 rounded-full bg-[#EEF4FF] border border-[#C4D5F0] px-3 py-1 text-[11px] font-bold text-[#0B2559]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#12489B]" />
                      <span>Đang kiểm tra chuyên sâu</span>
                    </div>
                    <span className="font-mono text-xs font-bold text-[#12489B] tabular-nums">
                      {scanProgressPct}% · {scanElapsedSec}s
                    </span>
                  </div>

                  {/* Smooth Progress Bar */}
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0B2559] via-[#12489B] to-[#2563EB] transition-[width] duration-300 ease-out"
                      style={{ width: `${scanProgressPct}%` }}
                    />
                  </div>

                  {/* 4 Professional Reassuring Milestones (Zero Technical Jargon) */}
                  <div className="space-y-2 pt-1">
                    {SCAN_MILESTONES.map((step, idx) => {
                      const done = idx < scanPhaseIdx;
                      const current = idx === scanPhaseIdx;
                      return (
                        <div
                          key={step.title}
                          className={`rounded-xl border px-3.5 py-2.5 transition-colors ${
                            current
                              ? 'border-[#12489B]/40 bg-white shadow-[0_6px_18px_-12px_rgba(11,37,89,0.2)]'
                              : done
                                ? 'border-emerald-200/90 bg-emerald-50/50'
                                : 'border-[#E5E7EB] bg-white/50 opacity-55'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <span className="mt-0.5 shrink-0">
                              {done ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                              ) : current ? (
                                <Loader2 className="h-4 w-4 animate-spin text-[#12489B]" />
                              ) : (
                                <span className="inline-block h-4 w-4 rounded-full border-2 border-slate-300" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div
                                className={`text-xs font-bold ${
                                  current
                                    ? 'text-[#0B2559]'
                                    : done
                                      ? 'text-emerald-900'
                                      : 'text-slate-600'
                                }`}
                              >
                                {idx + 1}. {step.title}
                              </div>
                              {current && (
                                <p className="mt-0.5 text-[11px] leading-snug text-[#4B5563]">
                                  {step.detail}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Client Assurance Summary Card */}
                <div className="mt-5 rounded-xl border border-[#DCE5FA] bg-[#F4F8FE] px-4 py-3 space-y-1.5 text-[11px] text-[#0B2559]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <span>Chế độ bảo mật riêng tư</span>
                    </span>
                    <span className="font-mono font-semibold text-emerald-700">Không lưu kho</span>
                  </div>
                  <p className="text-[#4B5563] leading-relaxed">
                    Bài viết của bạn được đối chiếu độc lập và không lưu vào hệ thống trường đại học. Vui lòng giữ nguyên trang trong giây lát.
                  </p>
                </div>
              </div>
            ) : !result ? (
              <div className="flex flex-1 flex-col justify-between divide-y divide-[#E5E7EB]">
                <div className="px-5 py-7">
                  <ZeroGptGauge value={null} label={primaryGaugeLabel} isIdle />
                  <p className="mx-auto mt-4 max-w-xs text-center text-xs leading-relaxed text-[#6B7280]">
                    {activeMode === 'file'
                      ? 'Tải lên tệp .docx, .pdf, .txt hoặc .md bên trái để quét toàn bài và xuất báo cáo PDF chuẩn Turnitin.'
                      : 'Dán đoạn văn bản bên trái rồi bấm Kiểm tra văn bản để xem tỷ lệ AI và nguồn trùng khớp.'}
                  </p>
                </div>

                <div className="divide-y divide-[#E5E7EB] px-5 py-3 text-xs">
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-[#4B5563]">Dán chữ kiểm tra nhanh</span>
                    <span className="font-semibold text-[#15803D]">Miễn phí</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-[#4B5563]">Quét tệp toàn bài &amp; xuất 2 PDF</span>
                    <span className="font-semibold text-[#12489B]">
                      {isInternalFree
                        ? 'Miễn phí nội bộ'
                        : isAuthenticated
                          ? `${TURNITIN_CHECK_PRICE_VND.toLocaleString('vi-VN')}đ / lượt`
                          : 'Cần đăng nhập (20k/lượt)'}
                    </span>
                  </div>
                </div>

                {!isAuthenticated && (
                  <div className="p-5">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenAuth?.(
                          'Đăng nhập để mở khóa tải tệp toàn bài và xuất báo cáo PDF chuẩn Turnitin.'
                        )
                      }
                      className="ts-press inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0B2559] px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-[#12489B]"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Đăng nhập để tải file &amp; xuất PDF</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="checker-results ts-reveal flex flex-1 flex-col divide-y divide-[#E5E7EB]">
                <div className="px-5 py-6 text-center">
                  {isAdminTab && <h2 className="mb-3 font-sans text-sm font-semibold text-slate-800">Kết quả kiểm tra</h2>}
                  <ZeroGptGauge
                    value={primaryGaugeValue}
                    label={primaryGaugeLabel}
                    displayTextOverride={primaryGaugeOverride}
                  />
                  {verdict && (
                    <>
                      <h3 className="mt-3 text-[15px] font-bold text-[#111827]">
                        {verdict.headline}
                      </h3>
                      <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-[#6B7280]">
                        {verdict.subline}
                      </p>
                    </>
                  )}
                  <div className="mt-2.5 text-[11.5px] text-slate-600 tabular-nums">
                    {result.analyzedWords.toLocaleString('vi-VN')}/
                    {result.totalWords.toLocaleString('vi-VN')} từ · {result.queriedProviders.length}{' '}
                    cổng nguồn mở · #{result.submissionId.slice(-8)}
                  </div>
                </div>

                <div className="px-5 py-4">
                  {!result.aiBlockedForVietnameseFile ? (
                    <>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[#374151]">Tỷ lệ phân rã văn phong</span>
                        <span className="text-[#6B7280] tabular-nums">
                          {result.aiDetection.flaggedSpans} đoạn nghi vấn
                        </span>
                      </div>

                      <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
                        {!isTurnitinBelowThreshold &&
                          !isTurnitinLowMasked &&
                          result.aiDetection.aiOnlyPct > 0 && (
                            <div
                              style={{ width: `${result.aiDetection.aiOnlyPct}%` }}
                              className="h-full bg-[#06B6D4] transition-[width] duration-500 ease-out"
                            />
                          )}
                        {!isTurnitinBelowThreshold &&
                          !isTurnitinLowMasked &&
                          result.aiDetection.aiRevisedPct > 0 && (
                            <div
                              style={{ width: `${result.aiDetection.aiRevisedPct}%` }}
                              className="h-full bg-[#8B5CF6] transition-[width] duration-500 ease-out"
                            />
                          )}
                        <div
                          style={{
                            width: `${
                              isTurnitinBelowThreshold
                                ? 0
                                : isTurnitinLowMasked
                                  ? 100
                                  : result.humanPct
                            }%`,
                          }}
                          className="h-full bg-[#16A34A] transition-[width] duration-500 ease-out"
                        />
                      </div>

                      <div className="mt-3 grid grid-cols-3 divide-x divide-[#E5E7EB] text-center tabular-nums">
                        <div>
                          <div className="text-sm font-bold text-[#111827]">
                            {isTurnitinBelowThreshold
                              ? '--%'
                              : isTurnitinLowMasked
                                ? '*%'
                                : `${result.aiDetection.aiOnlyPct}%`}
                          </div>
                          <div className="text-[11px] text-[#0891B2]">Thuần AI</div>
                        </div>
                        <div>
                          <div className="text-sm font-bold text-[#111827]">
                            {isTurnitinBelowThreshold
                              ? '--%'
                              : isTurnitinLowMasked
                                ? '*%'
                                : `${result.aiDetection.aiRevisedPct}%`}
                          </div>
                          <div className="text-[11px] text-[#7C3AED]">AI Paraphrase</div>
                        </div>
                        <div>
                          <div className="text-sm font-bold text-[#111827]">
                            {isTurnitinBelowThreshold
                              ? '--%'
                              : isTurnitinLowMasked
                                ? '>80%'
                                : `${result.humanPct}%`}
                          </div>
                          <div className="text-[11px] text-[#6B7280]">Người viết</div>
                        </div>
                      </div>
                      {result.mode === 'AUTHENTICATED_FULL_REPORT' &&
                        !result.aiBlockedForVietnameseFile &&
                        result.aiDetection.usedNeuralModel === false && (
                          <div className="mt-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] leading-snug text-[#92400E]">
                            Kết nối mạng đang chậm nên hệ thống đang dùng chế độ rà soát dự phòng.
                            Bạn có thể bấm kiểm tra lại khi mạng ổn định hơn để đạt độ chi tiết tối đa.
                          </div>
                        )}
                    </>
                  ) : (
                    <div className="flex items-start justify-between gap-3 text-xs">
                      <p className="leading-relaxed text-[#4B5563]">
                        Tệp tải lên tiếng Việt chỉ xuất báo cáo Trùng lặp đạo văn (không chạy AI).
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (pickedFileInfo?.text) setPastedText(pickedFileInfo.text);
                          setInputMode('paste');
                          setResult(null);
                          setIsEditing(true);
                        }}
                        className="shrink-0 font-semibold text-[#12489B] hover:underline"
                      >
                        Dán check AI →
                      </button>
                    </div>
                  )}

                  <div className="mt-3.5 flex items-center justify-between border-t border-[#F3F4F6] pt-3 text-xs tabular-nums">
                    <span className="text-[#4B5563]">
                      Trùng nguồn mở:{' '}
                      <strong className="font-semibold text-[#111827]">
                        {result.overallSimilarityPct}%
                      </strong>{' '}
                      ({result.matchedWords} từ)
                    </span>
                    <span className="text-[#6B7280]">
                      {result.integrityFlags.length === 0
                        ? '0 cờ ký tự ẩn'
                        : `${result.integrityFlags.length} cờ ký tự`}
                    </span>
                  </div>
                </div>

                {/* Matched Open Sources */}
                <div className="px-5 py-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#111827]">Nguồn mở trùng khớp</span>
                    <span className="text-[#6B7280] tabular-nums">
                      {result.topSources.length} nguồn
                    </span>
                  </div>

                  {result.topSources.length === 0 ? (
                    <p className="mt-2 text-xs text-[#6B7280]">
                      Không phát hiện đoạn trùng khớp nào từ 16+ kho học thuật &amp; nguồn mở.
                    </p>
                  ) : (
                    <ul className="mt-2.5 divide-y divide-[#F3F4F6]">
                      {result.topSources.slice(0, 6).map((src, idx) => (
                        <li
                          key={`${src.name}-${idx}`}
                          className="flex items-center justify-between gap-2.5 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#F3F4F6] text-[11px] font-semibold text-[#374151] tabular-nums">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              {src.url && /^https?:\/\//i.test(src.url) ? (
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex max-w-full items-center gap-1 truncate font-medium text-[#111827] hover:text-[#12489B] hover:underline"
                                >
                                  <span className="truncate">{src.name}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
                                </a>
                              ) : (
                                <div className="truncate font-medium text-[#111827]">{src.name}</div>
                              )}
                              <div className="text-[11px] text-[#6B7280]">
                                {src.category}
                                {src.matched_words ? ` · ${src.matched_words} từ` : ''}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 font-semibold text-[#111827] tabular-nums">
                            {Math.round(src.pct)}%
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* PDF Download Footer */}
                <div className="mt-auto p-5">
                  {result.canDownloadPdfs && buildingPdfs && !blobSimPdfUrl ? (
                    <div className="flex items-center justify-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3 text-xs font-medium text-[#374151]">
                      <Loader2 className="h-4 w-4 animate-spin text-[#12489B]" />
                      <span>Đang hoàn thiện tệp báo cáo PDF chuẩn Turnitin...</span>
                    </div>
                  ) : result.canDownloadPdfs && blobSimPdfUrl ? (
                    <div className="space-y-2.5">
                      <div className="text-xs font-semibold text-[#111827]">
                        Tệp báo cáo PDF chuẩn Turnitin
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-[#12489B]" />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-[#111827]">
                              Báo cáo Trùng lặp ({result.overallSimilarityPct}%)
                            </div>
                            <div className="text-[11px] text-[#6B7280]">Định dạng PDF chuẩn</div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <a
                            href={blobSimPdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ts-press rounded-md border border-[#E5E7EB] px-2.5 py-1 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6]"
                          >
                            Xem
                          </a>
                          <a
                            href={blobSimPdfUrl}
                            download={`${cleanStemForDownload}_Bao_Cao_Trung_Lap.pdf`}
                            className="ts-press inline-flex items-center gap-1 rounded-md bg-[#111827] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1F2937]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Tải</span>
                          </a>
                        </div>
                      </div>

                      {blobAiPdfUrl && !result.aiBlockedForVietnameseFile && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <FileText className="h-4 w-4 shrink-0 text-[#0284C7]" />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-[#111827]">
                                Báo cáo Văn phong AI (
                                {isTurnitinBelowThreshold
                                  ? '--%'
                                  : isTurnitinLowMasked
                                    ? '*%'
                                    : `${result.aiDetection.detectedPct}%`}
                                )
                              </div>
                              <div className="text-[11px] text-[#6B7280]">
                                Đánh dấu chi tiết chuẩn Turnitin
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <a
                              href={blobAiPdfUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ts-press rounded-md border border-[#E5E7EB] px-2.5 py-1 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6]"
                            >
                              Xem
                            </a>
                            <a
                              href={blobAiPdfUrl}
                              download={`${cleanStemForDownload}_Bao_Cao_AI.pdf`}
                              className="ts-press inline-flex items-center gap-1 rounded-md bg-[#0B2559] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#12489B]"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Tải</span>
                            </a>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : pdfBuildError && result.canDownloadPdfs ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                      <p>{pdfBuildError}</p>
                      <button
                        type="button"
                        onClick={() => {
                          buildPdfsInBackground(result, effectiveAuthorLabel);
                        }}
                        className="ts-press inline-flex items-center gap-1.5 rounded-lg bg-[#0B2559] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#12489B]"
                      >
                        Tạo lại 2 file PDF (Miễn phí)
                      </button>
                    </div>
                  ) : (
                    !isAuthenticated && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenAuth?.(
                            'Đăng nhập để mở khóa tải tệp toàn bài và xuất 2 file PDF chuẩn Turnitin.'
                          )
                        }
                        className="ts-press inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0B2559] px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-[#12489B]"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>Đăng nhập để quét toàn bài &amp; xuất PDF</span>
                      </button>
                    )
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 20k Payment Confirmation Modal */}
      {pendingScanSpec &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Xác nhận thanh toán kiểm tra AI và Đạo văn"
            className="modal-backdrop fixed inset-0 z-[120] bg-[#071636]/55 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => {
              if (!confirmingCharge) setPendingScanSpec(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="modal-panel w-full max-w-md bg-white rounded-3xl border border-[#DCE5FA] shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 bg-[#0B2559] text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-sky-400/20 border border-sky-300/30 text-sky-300 flex items-center justify-center shrink-0">
                    <Wallet className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold">Xác nhận Kiểm tra toàn bài</h3>
                    <p className="text-[11px] text-sky-200/80">
                      Kiểm tra Đạo văn &amp; Văn phong AI chuẩn Turnitin
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={confirmingCharge}
                  onClick={() => setPendingScanSpec(null)}
                  aria-label="Đóng"
                  className="p-1.5 rounded-lg text-white/75 hover:text-white hover:bg-white/10 disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                <div className="rounded-2xl border border-[#E5ECF9] bg-[#F8FAFF] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Tài liệu kiểm tra</span>
                    <span className="font-semibold text-slate-900 truncate max-w-[210px]">
                      {pendingScanSpec.filename}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Độ dài văn bản</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {pendingScanSpec.wordCount.toLocaleString('vi-VN')} từ
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#E5ECF9] flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-700">Phí kiểm tra (kèm 2 PDF)</span>
                    <span className="font-mono text-sm font-bold text-[#12489B]">
                      {isInternalFree
                        ? '0 đ (Nội bộ)'
                        : `${TURNITIN_CHECK_PRICE_VND.toLocaleString('vi-VN')} đ`}
                    </span>
                  </div>
                  {!isInternalFree && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Số dư Ví hiện tại</span>
                      <span
                        className={`font-mono font-bold ${
                          (walletBalance ?? 0) >= TURNITIN_CHECK_PRICE_VND
                            ? 'text-emerald-700'
                            : 'text-rose-600'
                        }`}
                      >
                        {walletBalance !== null
                          ? `${walletBalance.toLocaleString('vi-VN')} đ`
                          : 'Đang kiểm tra...'}
                      </span>
                    </div>
                  )}
                </div>

                {!isInternalFree &&
                  walletBalance !== null &&
                  walletBalance < TURNITIN_CHECK_PRICE_VND && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11.5px] text-amber-900 space-y-2">
                      <p>
                        Số dư Ví của bạn cần ít nhất{' '}
                        <strong>{TURNITIN_CHECK_PRICE_VND.toLocaleString('vi-VN')} đ</strong> để
                        chạy lượt kiểm tra này.
                      </p>
                      {onOpenWallet && (
                        <button
                          type="button"
                          onClick={() => {
                            setPendingScanSpec(null);
                            onOpenWallet();
                          }}
                          className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>Nạp tiền vào Ví ngay</span>
                        </button>
                      )}
                    </div>
                  )}

                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Cam kết kiểm tra riêng tư, tuyệt đối không lưu bài lên kho trường học.
                  </span>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={confirmingCharge}
                    onClick={() => setPendingScanSpec(null)}
                    className="btn-press px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={
                      confirmingCharge ||
                      (!isInternalFree &&
                        (walletBalance === null || walletBalance < TURNITIN_CHECK_PRICE_VND))
                    }
                    onClick={() => void handleConfirmPaidScan()}
                    className="btn-press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2559] hover:bg-[#12489B] text-white text-xs font-bold disabled:opacity-55 disabled:cursor-not-allowed"
                  >
                    {confirmingCharge ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Đang xác nhận...</span>
                      </>
                    ) : (
                      <>
                        <span>
                          {isInternalFree
                            ? 'Đồng ý & Bắt đầu kiểm tra'
                            : `Đồng ý thanh toán ${TURNITIN_CHECK_PRICE_VND.toLocaleString('vi-VN')}đ & Kiểm tra`}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
