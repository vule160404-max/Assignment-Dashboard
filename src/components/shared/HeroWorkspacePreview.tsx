import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrderPrefillData } from '../../lib/sampleSeo';
import {
  ArchiveLibrarySvg,
  ArrowUpRightHairlineSvg,
  CircleVerifySvg,
  HairlineCheckSvg,
  ManuscriptEssaySvg,
  MortarboardSvg,
  QuantChartSvg,
  ScholarNibSvg,
  ShieldNonRepoSvg,
  SwapCycleSvg,
} from './AcademicIcons';

interface HeroWorkspacePreviewProps {
  onOpenOrder: (prefill?: OrderPrefillData) => void;
  onOpenChecker: () => void;
  onOpenSamples: () => void;
}

type PreviewTabKey = 'editor' | 'turnitin' | 'samples';
type SampleLang = 'en' | 'vi';

interface VerifiedReferenceEntry {
  id: string;
  tag: string;
  shortTitle: string;
  shortMeta: string;
  authorsYear: string;
  articleTitle: string;
  journalName: string;
  issuePages: string;
  doi: string;
  doiShort: string;
}

interface WorkspaceSampleDoc {
  id: string;
  lang: SampleLang;
  courseCode: string;
  subjectLabel: string;
  wordCountNum: string;
  citationStyle: 'Harvard' | 'APA';
  fileName: string;
  docHeaderMeta: string[];
  rubricBadge: string;
  authorLabel: string;
  sectionHeading: string;
  beforeMark: string;
  markText: string;
  afterMark: string;
  citation1: string;
  citation1RefId: string;
  sentence2Lead: string;
  citation2: string;
  citation2RefId: string;
  autocompleteLead: string;
  autocompleteText: string;
  citation3RefId: string;
  referencesHeading: string;
  footerMeta: string;
  orderCta: string;
  sourcesTitle: string;
  sourcesPill: string;
  qcTitle: string;
  qcScore: string;
  qcMetrics: { name: string; score: string; color: string }[];
  qcGiftTitle: string;
  qcGiftDesc: string;
  references: VerifiedReferenceEntry[];
}

const WORKSPACE_TABS: { key: PreviewTabKey; label: string; shortLabel: string }[] = [
  { key: 'editor', label: 'Soạn thảo & Trích dẫn', shortLabel: 'Soạn thảo' },
  { key: 'turnitin', label: 'Kiểm định Turnitin & AI', shortLabel: 'Turnitin & AI' },
  { key: 'samples', label: 'Thư viện Bài mẫu', shortLabel: 'Bài mẫu' },
];

const EDITOR_SAMPLES: WorkspaceSampleDoc[] = [
  {
    id: 'en-strategy',
    lang: 'en',
    courseCode: 'BUSM2570',
    subjectLabel: 'BUSM2570 · Strategic Management & Supply Chain (RMIT)',
    wordCountNum: '2500',
    citationStyle: 'Harvard',
    fileName: 'BUSM2570 · Dynamic_Capabilities_HD.docx',
    docHeaderMeta: ['Academic English', 'Harvard Style', '2,500 words'],
    rubricBadge: 'Rubric Aligned',
    authorLabel: 'Written by MSc Business & Strategy',
    sectionHeading: '2.1 Dynamic Capabilities & Supply Chain Resilience',
    beforeMark:
      'The dynamic capabilities perspective emphasizes integrating, building, and reconfiguring internal and external competences to address ',
    markText: 'rapidly changing environments',
    afterMark: ' rather than relying solely on static resource ownership ',
    citation1: '(Teece, Pisano & Shuen, 1997)',
    citation1RefId: 'teece-1997',
    sentence2Lead:
      '. Building resilient supply networks similarly depends on systematic risk mitigation, structural flexibility, and end-to-end visibility across partner tiers ',
    citation2: '(Christopher & Peck, 2004)',
    citation2RefId: 'christopher-2004',
    autocompleteLead: '. Extending resource-based theory with empirical survey evidence, ',
    autocompleteText:
      'information sharing and supply chain visibility directly improve organizational resilience and robustness (Brandon-Jones et al., 2014).',
    citation3RefId: 'brandon-jones-2014',
    referencesHeading: 'References',
    footerMeta: 'Similarity 3% · AI 0% · Times New Roman 12pt · DOI Verified',
    orderCta: 'Order Similar Paper',
    sourcesTitle: 'Verified Sources (3/15)',
    sourcesPill: 'DOI Checked',
    qcTitle: 'Quality Audit',
    qcScore: 'HD 88/100',
    qcMetrics: [
      { name: 'Marking Rubric Coverage', score: '96%', color: 'bg-[#12489B]' },
      { name: 'Critical Analysis Depth', score: '92%', color: 'bg-[#0F766E]' },
      { name: 'Verified DOI Citations', score: '100%', color: 'bg-[#0F766E]' },
    ],
    qcGiftTitle: 'Included Free:',
    qcGiftDesc: 'Official Non-Repository Turnitin Similarity & AI PDF Report.',
    references: [
      {
        id: 'teece-1997',
        tag: 'SMJ · 1997',
        shortTitle: 'Dynamic Capabilities and Strategic Management',
        shortMeta: 'Teece, Pisano & Shuen · Vol. 18(7)',
        authorsYear: 'Teece, D.J., Pisano, G. & Shuen, A. (1997) ',
        articleTitle: "'Dynamic capabilities and strategic management', ",
        journalName: 'Strategic Management Journal',
        issuePages: ', 18(7), pp. 509-533.',
        doi: '10.1002/(SICI)1097-0266(199708)18:7<509::AID-SMJ882>3.0.CO;2-Z',
        doiShort: 'doi.org/10.1002/smj.882',
      },
      {
        id: 'christopher-2004',
        tag: 'IJLM · 2004',
        shortTitle: 'Building the Resilient Supply Chain',
        shortMeta: 'Christopher & Peck · Vol. 15(2)',
        authorsYear: 'Christopher, M. & Peck, H. (2004) ',
        articleTitle: "'Building the resilient supply chain', ",
        journalName: 'The International Journal of Logistics Management',
        issuePages: ', 15(2), pp. 1-14.',
        doi: '10.1108/09574090410700275',
        doiShort: 'doi.org/10.1108/095740904',
      },
      {
        id: 'brandon-jones-2014',
        tag: 'JSCM · 2014',
        shortTitle:
          'A Contingent Resource-Based Perspective of Supply Chain Resilience and Robustness',
        shortMeta: 'Brandon-Jones et al. · Vol. 50(3)',
        authorsYear: 'Brandon-Jones, E., Squire, B., Autry, C.W. & Petersen, K.J. (2014) ',
        articleTitle:
          "'A contingent resource-based perspective of supply chain resilience and robustness', ",
        journalName: 'Journal of Supply Chain Management',
        issuePages: ', 50(3), pp. 55-73.',
        doi: '10.1111/jscm.12050',
        doiShort: 'doi.org/10.1111/jscm.12050',
      },
    ],
  },
  {
    id: 'en-finance',
    lang: 'en',
    courseCode: 'BAFI2094',
    subjectLabel: 'BAFI2094 · Corporate Finance & Valuation (RMIT)',
    wordCountNum: '2500',
    citationStyle: 'APA',
    fileName: 'BAFI2094 · Capital_Structure_HD.docx',
    docHeaderMeta: ['Academic English', 'APA 7th Edition', '2,616 words'],
    rubricBadge: 'Rubric Aligned',
    authorLabel: 'Written by MSc Finance & Econometrics',
    sectionHeading: '3.2 Capital Structure & Multi-Factor Valuation',
    beforeMark:
      'In corporate financing theory, firms weigh interest tax shields against asymmetric information costs and ',
    markText: 'expected financial distress',
    afterMark: ' when balancing debt and equity issuance ',
    citation1: '(Myers, 1984)',
    citation1RefId: 'myers-1984',
    sentence2Lead:
      '. Cross-country panel evidence across major industrial economies further indicates that leverage relates negatively to profitability and market-to-book ratios ',
    citation2: '(Rajan & Zingales, 1995)',
    citation2RefId: 'rajan-1995',
    autocompleteLead: '. Within asset pricing models evaluating firm risk, ',
    autocompleteText:
      'incorporating profitability and investment patterns alongside size and value explains average stock returns more accurately (Fama & French, 2015).',
    citation3RefId: 'fama-2015',
    referencesHeading: 'References',
    footerMeta: 'Similarity 2% · AI 0% · Times New Roman 12pt · DOI Verified',
    orderCta: 'Order Similar Paper',
    sourcesTitle: 'Verified Sources (3/18)',
    sourcesPill: 'DOI Checked',
    qcTitle: 'Quality Audit',
    qcScore: 'H1 86/100',
    qcMetrics: [
      { name: 'Marking Rubric Coverage', score: '95%', color: 'bg-[#12489B]' },
      { name: 'Econometric Rigor', score: '94%', color: 'bg-[#0F766E]' },
      { name: 'Verified DOI Citations', score: '100%', color: 'bg-[#0F766E]' },
    ],
    qcGiftTitle: 'Included Free:',
    qcGiftDesc: 'Full Excel DCF Workbook, Stata Output & Turnitin AI Report.',
    references: [
      {
        id: 'myers-1984',
        tag: 'J. Finance · 1984',
        shortTitle: 'The Capital Structure Puzzle',
        shortMeta: 'Myers, S. C. · Vol. 39(3)',
        authorsYear: 'Myers, S. C. (1984). ',
        articleTitle: 'The capital structure puzzle. ',
        journalName: 'The Journal of Finance',
        issuePages: ', 39(3), 575-592.',
        doi: '10.1111/j.1540-6261.1984.tb03646.x',
        doiShort: 'doi.org/10.1111/jofi.1984.3646',
      },
      {
        id: 'rajan-1995',
        tag: 'J. Finance · 1995',
        shortTitle:
          'What Do We Know about Capital Structure? Some Evidence from International Data',
        shortMeta: 'Rajan & Zingales · Vol. 50(5)',
        authorsYear: 'Rajan, R. G., & Zingales, L. (1995). ',
        articleTitle:
          'What do we know about capital structure? Some evidence from international data. ',
        journalName: 'The Journal of Finance',
        issuePages: ', 50(5), 1421-1460.',
        doi: '10.1111/j.1540-6261.1995.tb05184.x',
        doiShort: 'doi.org/10.1111/jofi.1995.5184',
      },
      {
        id: 'fama-2015',
        tag: 'JFE · 2015',
        shortTitle: 'A Five-Factor Asset Pricing Model',
        shortMeta: 'Fama & French · Vol. 116(1)',
        authorsYear: 'Fama, E. F., & French, K. R. (2015). ',
        articleTitle: 'A five-factor asset pricing model. ',
        journalName: 'Journal of Financial Economics',
        issuePages: ', 116(1), 1-22.',
        doi: '10.1016/j.jfineco.2014.10.010',
        doiShort: 'doi.org/10.1016/j.jfineco.2014',
      },
    ],
  },
  {
    id: 'vi-strategy',
    lang: 'vi',
    courseCode: 'LV-QTKD',
    subjectLabel: 'Luận văn Thạc sĩ Quản trị Kinh doanh (UEH)',
    wordCountNum: '12000',
    citationStyle: 'APA',
    fileName: 'LV_ThacSi_QTKD_UEH.docx',
    docHeaderMeta: ['Tiếng Việt học thuật', 'Chuẩn APA 7th', '12,000 từ'],
    rubricBadge: 'Chuẩn Đề cương',
    authorLabel: 'Biên soạn: ThS. Quản trị Kinh doanh',
    sectionHeading: '2.1 Năng lực động và Chuyển đổi số Doanh nghiệp',
    beforeMark:
      'Theo khung lý thuyết năng lực động, doanh nghiệp duy trì lợi thế cạnh tranh dài hạn thông qua việc tích hợp, xây dựng và ',
    markText: 'tái cấu trúc năng lực cốt lõi',
    afterMark: ' nhằm thích ứng với môi trường biến động nhanh ',
    citation1: '(Teece et al., 1997)',
    citation1RefId: 'teece-1997-vi',
    sentence2Lead:
      '. Bằng chứng thực nghiệm tại các doanh nghiệp nhỏ và vừa ở Việt Nam cho thấy chuyển đổi số nâng cao năng lực cạnh tranh thông qua vai trò trung gian của năng lực đổi mới ',
    citation2: '(Bùi, 2024)',
    citation2RefId: 'bui-2024',
    autocompleteLead: '. Tương đồng về mặt quản trị chuỗi cung ứng, ',
    autocompleteText:
      'khả năng phục hồi hệ thống phân phối đòi hỏi sự minh bạch thông tin và phối hợp quản trị rủi ro giữa các đối tác (Christopher & Peck, 2004).',
    citation3RefId: 'christopher-2004-vi',
    referencesHeading: 'Tài liệu tham khảo',
    footerMeta: 'Tương đồng 4% · AI 0% · Times New Roman 12pt · Chuẩn DOI',
    orderCta: 'Đặt bài tương tự',
    sourcesTitle: 'Nguồn đối chiếu (3/22)',
    sourcesPill: 'Đã xác thực DOI',
    qcTitle: 'Kiểm định chất lượng',
    qcScore: '9.0 / 10',
    qcMetrics: [
      { name: 'Bám sát Đề cương & Rubric', score: '96%', color: 'bg-[#12489B]' },
      { name: 'Chiều sâu lập luận phản biện', score: '92%', color: 'bg-[#0F766E]' },
      { name: 'Trích dẫn tạp chí có DOI', score: '100%', color: 'bg-[#0F766E]' },
    ],
    qcGiftTitle: 'Tặng kèm:',
    qcGiftDesc: 'File kiểm định Turnitin chính hãng (Không lưu kho trường).',
    references: [
      {
        id: 'bui-2024',
        tag: 'KT&PT · 2024',
        shortTitle:
          'Vai trò trung gian của năng lực đổi mới trong chuyển đổi số doanh nghiệp vừa và nhỏ',
        shortMeta: 'Bùi Thành Khoa · Số 321(2)',
        authorsYear: 'Bùi, T. K. (2024). ',
        articleTitle:
          'Khám phá vai trò trung gian của năng lực đổi mới và định hướng sáng nghiệp trong ảnh hưởng của chuyển đổi số đối với năng lực cạnh tranh của doanh nghiệp nhỏ và vừa. ',
        journalName: 'Tạp chí Kinh tế và Phát triển',
        issuePages: ', 321(2), 70-78.',
        doi: '10.33301/JED.VI.1581',
        doiShort: 'doi.org/10.33301/JED.VI.1581',
      },
      {
        id: 'christopher-2004-vi',
        tag: 'IJLM · 2004',
        shortTitle: 'Building the Resilient Supply Chain',
        shortMeta: 'Christopher & Peck · Vol. 15(2)',
        authorsYear: 'Christopher, M., & Peck, H. (2004). ',
        articleTitle: 'Building the resilient supply chain. ',
        journalName: 'The International Journal of Logistics Management',
        issuePages: ', 15(2), 1-14.',
        doi: '10.1108/09574090410700275',
        doiShort: 'doi.org/10.1108/095740904',
      },
      {
        id: 'teece-1997-vi',
        tag: 'SMJ · 1997',
        shortTitle: 'Dynamic Capabilities and Strategic Management',
        shortMeta: 'Teece, Pisano & Shuen · Vol. 18(7)',
        authorsYear: 'Teece, D. J., Pisano, G., & Shuen, A. (1997). ',
        articleTitle: 'Dynamic capabilities and strategic management. ',
        journalName: 'Strategic Management Journal',
        issuePages: ', 18(7), 509-533.',
        doi: '10.1002/(SICI)1097-0266(199708)18:7<509::AID-SMJ882>3.0.CO;2-Z',
        doiShort: 'doi.org/10.1002/smj.882',
      },
    ],
  },
  {
    id: 'vi-spss',
    lang: 'vi',
    courseCode: 'KLTN-FGLS',
    subjectLabel: 'Khóa luận Tài chính Định lượng FGLS (UFM)',
    wordCountNum: '8500',
    citationStyle: 'APA',
    fileName: 'KLTN_TaiChinh_FGLS_UFM.docx',
    docHeaderMeta: ['Tiếng Việt học thuật', 'Chuẩn APA 7th', '8,500 từ'],
    rubricBadge: 'Chuẩn Hội đồng',
    authorLabel: 'Biên soạn: ThS. Tài chính · Kinh tế lượng',
    sectionHeading: '3.2 Các yếu tố tác động đến Khả năng sinh lời (ROA & ROE)',
    beforeMark:
      'Phân tích mô hình FGLS trên dữ liệu bảng của 652 công ty niêm yết Việt Nam giai đoạn 2018-2022 cho thấy quy mô và vòng quay tài sản thúc đẩy sinh lời, trong khi ',
    markText: 'đòn bẩy tài chính',
    afterMark: ' tác động ngược chiều đến cả ROA và ROE ',
    citation1: '(Lê & Nguyễn, 2024)',
    citation1RefId: 'le-2024',
    sentence2Lead:
      '. Xét riêng tác động của chuyển đổi số tại khối doanh nghiệp tư nhân niêm yết, chi phí đầu tư hạ tầng ban đầu tạo ra độ trễ nhất định lên hiệu quả tài chính ngắn hạn ',
    citation2: '(Phan et al., 2023)',
    citation2RefId: 'phan-2023',
    autocompleteLead: '. Đối chiếu với bằng chứng thực nghiệm quốc tế, ',
    autocompleteText:
      'mối tương quan nghịch giữa đòn bẩy nợ và khả năng sinh lời phù hợp với kết quả kiểm định tại các nền kinh tế G7 (Rajan & Zingales, 1995).',
    citation3RefId: 'rajan-1995-vi',
    referencesHeading: 'Tài liệu tham khảo',
    footerMeta: 'Tương đồng 3% · AI 0% · Times New Roman 12pt · Chuẩn DOI',
    orderCta: 'Đặt bài tương tự',
    sourcesTitle: 'Nguồn đối chiếu (3/20)',
    sourcesPill: 'Đã xác thực DOI',
    qcTitle: 'Kiểm định chất lượng',
    qcScore: '9.2 / 10',
    qcMetrics: [
      { name: 'Chuẩn mô hình Định lượng', score: '97%', color: 'bg-[#12489B]' },
      { name: 'Diễn giải FGLS / Stata / SPSS', score: '95%', color: 'bg-[#0F766E]' },
      { name: 'Trích dẫn tạp chí có DOI', score: '100%', color: 'bg-[#0F766E]' },
    ],
    qcGiftTitle: 'Tặng kèm:',
    qcGiftDesc: 'Toàn bộ file Data (.dta/.sav), Output & báo cáo Turnitin.',
    references: [
      {
        id: 'le-2024',
        tag: 'JFM · 2024',
        shortTitle:
          'Các yếu tố tác động đến khả năng sinh lời tại các công ty niêm yết trên thị trường chứng khoán Việt Nam',
        shortMeta: 'Lê Thị Bảo Như & Nguyễn Thị Thu Hậu · 15(6)',
        authorsYear: 'Lê, T. B. N., & Nguyễn, T. T. H. (2024). ',
        articleTitle:
          'Các yếu tố tác động đến khả năng sinh lời tại các công ty niêm yết trên thị trường chứng khoán Việt Nam. ',
        journalName: 'Tạp chí Nghiên cứu Tài chính - Marketing',
        issuePages: ', 15(6), 16-28.',
        doi: '10.52932/jfm.v15i6.456',
        doiShort: 'doi.org/10.52932/jfm.v15i6.456',
      },
      {
        id: 'phan-2023',
        tag: 'JFM · 2023',
        shortTitle:
          'Tác động của chuyển đổi số đến hiệu quả kinh doanh của các doanh nghiệp tư nhân Việt Nam',
        shortMeta: 'Phan Thị Hằng Nga et al. · 14(2)',
        authorsYear:
          'Phan, T. H. N., Thi, T. M. D., Nguyễn, T. H. N., Võ, H. N. H., Vương, T. V., & Trương, N. H. (2023). ',
        articleTitle:
          'Tác động của chuyển đổi số đến hiệu quả kinh doanh của các doanh nghiệp tư nhân Việt Nam. ',
        journalName: 'Tạp chí Nghiên cứu Tài chính - Marketing',
        issuePages: ', 14(2), 13-24.',
        doi: '10.52932/jfm.vi2.385',
        doiShort: 'doi.org/10.52932/jfm.vi2.385',
      },
      {
        id: 'rajan-1995-vi',
        tag: 'J. Finance · 1995',
        shortTitle:
          'What Do We Know about Capital Structure? Some Evidence from International Data',
        shortMeta: 'Rajan & Zingales · Vol. 50(5)',
        authorsYear: 'Rajan, R. G., & Zingales, L. (1995). ',
        articleTitle:
          'What do we know about capital structure? Some evidence from international data. ',
        journalName: 'The Journal of Finance',
        issuePages: ', 50(5), 1421-1460.',
        doi: '10.1111/j.1540-6261.1995.tb05184.x',
        doiShort: 'doi.org/10.1111/jofi.1995.5184',
      },
    ],
  },
];

const TURNITIN_CHECKS = [
  {
    label: 'Biên soạn 100% bởi Thạc sĩ chuyên ngành',
    value: 'Human Written',
    sub: 'Tuyệt đối không dùng AI sinh bài tự động, mạch văn phản biện học thuật tự nhiên.',
  },
  {
    label: 'Trích dẫn chuẩn DOI / Peer-Reviewed',
    value: '100% Live DOI',
    sub: 'Mọi tài liệu tham khảo đều mở thẳng tới bài báo gốc trên Scopus, Wiley, Emerald.',
  },
  {
    label: 'Tỷ lệ tương đồng Turnitin (Non-repository)',
    value: '3-4% Safe Match',
    sub: 'Quét qua tài khoản Instructor Non-Repository, không lưu bài vào kho đối chiếu.',
  },
  {
    label: 'AI Detection (Turnitin AI Module)',
    value: '0.0% AI Score',
    sub: 'Đính kèm miễn phí 02 file PDF báo cáo gốc (Similarity + AI Writing) khi bàn giao.',
  },
];

const SAMPLE_CARDS = [
  {
    code: 'BUSM2570',
    school: 'RMIT University',
    title: 'Business Decision Making · BUSM2570 · Sample DI',
    score: 'DI 78',
    meta: '1,813 words · Assignment/Essay/Report',
  },
  {
    code: 'BAFI2094',
    school: 'RMIT University',
    title: 'Corporate Finance · BAFI2094 Sample HD',
    score: 'HD 88',
    meta: '2,616 words · Finance & Banking',
  },
  {
    code: 'FIN80005',
    school: 'Swinburne University',
    title: 'FIN80005 · Corporate Financial Management',
    score: 'HD 86',
    meta: '1,516 words · 4 Data Tables',
  },
];

export function HeroWorkspacePreview({
  onOpenOrder,
  onOpenChecker,
  onOpenSamples,
}: HeroWorkspacePreviewProps) {
  const [activeTab, setActiveTab] = useState<PreviewTabKey>('editor');
  const [sampleIdx, setSampleIdx] = useState(0);
  const [highlightedRefId, setHighlightedRefId] = useState<string | null>('teece-1997');
  const [flashRefId, setFlashRefId] = useState<string | null>(null);
  const [typedLen, setTypedLen] = useState(34);
  const [typingSettled, setTypingSettled] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [tabSlider, setTabSlider] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 132,
    ready: false,
  });

  const tabsContainerRef = useRef<HTMLDivElement | null>(null);
  const tabBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const currentSample = EDITOR_SAMPLES[sampleIdx];
  const fullTail = currentSample.autocompleteText;
  const citeStartIdx = fullTail.lastIndexOf('(');
  const bodyPart = citeStartIdx >= 0 ? fullTail.slice(0, citeStartIdx) : fullTail;

  const syncTabPill = useCallback(() => {
    const tabIdx = WORKSPACE_TABS.findIndex((t) => t.key === activeTab);
    const parentEl = tabsContainerRef.current;
    const btnEl = tabBtnRefs.current[tabIdx];
    if (!parentEl || !btnEl) return;
    const pRect = parentEl.getBoundingClientRect();
    const bRect = btnEl.getBoundingClientRect();
    if (bRect.width <= 0) return;
    setTabSlider({
      x: Math.max(0, bRect.left - pRect.left - 2.5),
      w: bRect.width,
      ready: true,
    });
  }, [activeTab]);

  useEffect(() => {
    syncTabPill();
    const t = window.setTimeout(syncTabPill, 60);
    window.addEventListener('resize', syncTabPill);
    let cancelled = false;
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready
        .then(() => {
          if (!cancelled) syncTabPill();
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(t);
      window.removeEventListener('resize', syncTabPill);
    };
  }, [syncTabPill, maximized]);

  // Natural human MSc typing cadence over #CBD5E1 faint draft (0px shift, 0px empty gap)
  useEffect(() => {
    if (activeTab !== 'editor' || minimized) return;

    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setTypedLen(fullTail.length);
      setTypingSettled(true);
      return;
    }

    let timer: number | null = null;
    let cancelled = false;

    const tick = (pos: number) => {
      if (cancelled) return;
      if (pos < fullTail.length) {
        const nextPos = pos + 1;
        setTypedLen(nextPos);
        const ch = fullTail[nextPos - 1] || '';
        let delay = 26 + Math.floor(Math.random() * 24);
        if (ch === ',' || ch === '(') delay = 155;
        timer = window.setTimeout(() => tick(nextPos), delay);
      } else {
        setTypingSettled(true);
        setHighlightedRefId(currentSample.citation3RefId);
        setFlashRefId(currentSample.citation3RefId);
        timer = window.setTimeout(() => {
          if (cancelled) return;
          setFlashRefId(null);
          setHighlightedRefId(currentSample.citation1RefId);
          setTypingSettled(false);
          const restartAt = Math.min(16, Math.max(8, bodyPart.length - 4));
          setTypedLen(restartAt);
          tick(restartAt);
        }, 4200);
      }
    };

    const startPos = Math.min(typedLen, fullTail.length);
    setTypingSettled(startPos >= fullTail.length);
    timer = window.setTimeout(() => tick(startPos), 90);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, minimized, sampleIdx, replayNonce, fullTail]);

  const restartTypingFromStart = (nextIdx = sampleIdx) => {
    const targetSample = EDITOR_SAMPLES[nextIdx];
    setFlashRefId(null);
    setTypingSettled(false);
    setHighlightedRefId(targetSample.citation1RefId);
    setTypedLen(14);
    setReplayNonce((n) => n + 1);
  };

  const handleSelectLanguage = (targetLang: SampleLang) => {
    const firstMatchIdx = EDITOR_SAMPLES.findIndex((s) => s.lang === targetLang);
    if (firstMatchIdx !== -1) {
      setSampleIdx(firstMatchIdx);
      restartTypingFromStart(firstMatchIdx);
    }
  };

  const handleSwitchNextSample = () => {
    const sameLangSamples = EDITOR_SAMPLES.map((item, idx) => ({ item, idx })).filter(
      ({ item }) => item.lang === currentSample.lang
    );

    if (sameLangSamples.length > 1) {
      const curPos = sameLangSamples.findIndex((entry) => entry.idx === sampleIdx);
      const nextEntry = sameLangSamples[(curPos + 1) % sameLangSamples.length];
      setSampleIdx(nextEntry.idx);
      restartTypingFromStart(nextEntry.idx);
    } else {
      const nextIdx = (sampleIdx + 1) % EDITOR_SAMPLES.length;
      setSampleIdx(nextIdx);
      restartTypingFromStart(nextIdx);
    }
  };

  const handleOrderCurrentSample = () => {
    onOpenOrder({
      serviceType:
        currentSample.lang === 'vi'
          ? 'Luận văn / Dissertation / Khóa luận'
          : 'Viết mới Assignment / Essay / Report',
      subject: currentSample.subjectLabel,
      wordCount: currentSample.wordCountNum,
      citationStyle: currentSample.citationStyle,
      sourceBadge: `Mẫu tham chiếu: ${currentSample.fileName} · Viết mới độc bản 100%`,
      notes: `Đặt viết bài mới tương tự chuẩn ${currentSample.fileName} (${currentSample.qcScore}), 100% nguồn DOI thật kèm báo cáo Turnitin Non-Repository.`,
    });
  };

  const typedBody = fullTail.slice(0, Math.min(typedLen, bodyPart.length));
  const typedCite =
    typedLen > bodyPart.length ? fullTail.slice(bodyPart.length, typedLen) : '';
  const untypedFaint = fullTail.slice(typedLen);

  return (
    <div
      id="ban-thao"
      className={`scroll-mt-24 mx-auto transition-[max-width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${
        maximized ? 'max-w-7xl' : 'max-w-6xl'
      }`}
    >
      <div className="rounded-[22px] bg-[#F5F8FD] border border-[#CFDDF0] p-2.5 sm:p-3.5">
        <div
          className={`rounded-2xl bg-white border border-[#D8E3F2] overflow-hidden text-left transition-shadow duration-300 ${
            maximized
              ? 'shadow-[0_24px_56px_rgba(11,37,89,0.13)] ring-1 ring-[#93B6EA]/50'
              : 'shadow-[0_16px_40px_rgba(11,37,89,0.065),0_1px_2px_rgba(11,37,89,0.03)]'
          }`}
        >
          {/* Single-Line MacBook Traffic-Light Titlebar + Smooth Sliding Tabs (13b Spec) */}
          <div className="px-3.5 sm:px-4 py-2.5 bg-[#FAFBFD] border-b border-[#E6EEF8] flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex items-center gap-2.5 min-w-0">
              <div
                className="group/mac inline-flex items-center gap-[7px] shrink-0 py-1"
                role="group"
                aria-label="Điều khiển cửa sổ bản thảo"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMinimized(false);
                    setMaximized(false);
                    restartTypingFromStart(sampleIdx);
                  }}
                  title="Đặt lại cửa sổ & gõ lại bản thảo"
                  aria-label="Đặt lại bản thảo"
                  className="w-[12px] h-[12px] rounded-full bg-[#FF5F57] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.18)] grid place-items-center active:scale-90 transition-transform cursor-pointer"
                >
                  <svg
                    viewBox="0 0 8 8"
                    fill="none"
                    aria-hidden="true"
                    className="w-[6.5px] h-[6.5px] opacity-0 group-hover/mac:opacity-100 transition-opacity"
                  >
                    <path
                      d="M1.8 1.8L6.2 6.2M6.2 1.8L1.8 6.2"
                      stroke="#4D0000"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>

                <button
                  type="button"
                  onClick={() => setMinimized((v) => !v)}
                  title={minimized ? 'Mở lại khung bản thảo' : 'Thu gọn khung bản thảo'}
                  aria-label={minimized ? 'Mở lại khung bản thảo' : 'Thu gọn khung bản thảo'}
                  className="w-[12px] h-[12px] rounded-full bg-[#FEBC2E] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.18)] grid place-items-center active:scale-90 transition-transform cursor-pointer"
                >
                  <svg
                    viewBox="0 0 8 8"
                    fill="none"
                    aria-hidden="true"
                    className="w-[6.5px] h-[6.5px] opacity-0 group-hover/mac:opacity-100 transition-opacity"
                  >
                    <path
                      d="M1.5 4H6.5"
                      stroke="#995700"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMinimized(false);
                    setMaximized((v) => !v);
                  }}
                  title={maximized ? 'Thu về kích thước chuẩn' : 'Phóng rộng khung bản thảo'}
                  aria-label={maximized ? 'Thu về kích thước chuẩn' : 'Phóng rộng khung bản thảo'}
                  className="w-[12px] h-[12px] rounded-full bg-[#28C840] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.18)] grid place-items-center active:scale-90 transition-transform cursor-pointer"
                >
                  <svg
                    viewBox="0 0 8 8"
                    fill="none"
                    aria-hidden="true"
                    className="w-[6.5px] h-[6.5px] opacity-0 group-hover/mac:opacity-100 transition-opacity"
                  >
                    <path
                      d="M1.8 6.2L6.2 1.8M3.4 1.8H6.2V4.6M4.6 6.2H1.8V3.4"
                      stroke="#006500"
                      strokeWidth="1.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>

              <span aria-hidden="true" className="hidden sm:inline-block w-px h-3.5 bg-[#DCE6F4]" />

              <span className="font-mono text-[11px] font-medium text-[#5B6B84] tracking-[-0.01em] truncate">
                {currentSample.fileName}
              </span>
            </div>

            {/* 3-Mode Sliding Pill Tab Switcher */}
            <div
              ref={tabsContainerRef}
              role="tablist"
              aria-label="Chế độ xem trước không gian học thuật"
              className="relative inline-flex items-center bg-[#EFF4FB] p-[2.5px] rounded-full gap-0.5 overflow-x-auto no-scrollbar max-w-full"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-[2.5px] bottom-[2.5px] left-[2.5px] rounded-full bg-[#0B2559] shadow-[0_1px_4px_rgba(11,37,89,0.18)]"
                style={{
                  width: `${tabSlider.w}px`,
                  transform: `translateX(${tabSlider.x}px)`,
                  opacity: tabSlider.ready ? 1 : 0,
                  transition:
                    'transform 260ms cubic-bezier(0.23, 1, 0.32, 1), width 260ms cubic-bezier(0.23, 1, 0.32, 1), opacity 150ms ease',
                }}
              />

              {WORKSPACE_TABS.map((tab, idx) => {
                const selected = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    ref={(el) => {
                      tabBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setMinimized(false);
                      setActiveTab(tab.key);
                    }}
                    className={`relative z-10 shrink-0 whitespace-nowrap px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                      selected ? 'text-white' : 'text-[#5B6B84] hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="sm:hidden">{tab.shortLabel}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible Window Body */}
          <div className="wb-collapse" data-minimized={minimized ? 'true' : 'false'}>
            <div className="overflow-hidden">
              {activeTab === 'editor' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch divide-y lg:divide-y-0 lg:divide-x divide-[#E6EEF8]">
                  {/* Left Column (3/12): Verified DOI Sources (Whisper-Quiet, Zero Clunky Pills) */}
                  <div className="lg:col-span-3 p-4 bg-[#FBFDFF] flex flex-col gap-2 min-w-0">
                    <div className="flex items-center justify-between gap-2 pb-1">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[#8494AC]">
                        {currentSample.sourcesTitle}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#0F766E] shrink-0">
                        <HairlineCheckSvg className="w-3 h-3 shrink-0" />
                        <span>{currentSample.sourcesPill}</span>
                      </span>
                    </div>

                    <div className="flex flex-col gap-2">
                      {currentSample.references.map((ref) => {
                        const isSelected = highlightedRefId === ref.id;
                        const isFlashing = flashRefId === ref.id;
                        return (
                          <button
                            key={ref.id}
                            type="button"
                            onClick={() =>
                              setHighlightedRefId((prev) => (prev === ref.id ? null : ref.id))
                            }
                            className={`relative w-full text-left px-3 py-2.5 rounded-[10px] border transition-[border-color,background-color,box-shadow] cursor-pointer ${
                              isFlashing
                                ? 'bg-[#F7FCFB] border-[#99CFC7]'
                                : isSelected
                                ? 'bg-[#F9FBFF] border-[#C2D5F0] shadow-[0_3px_10px_rgba(11,37,89,0.04)]'
                                : 'bg-white border-[#E6EEF8] hover:border-[#C5D6EE]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`absolute left-0 top-2 bottom-2 w-[2px] rounded-full bg-[#12489B] transition-opacity ${
                                isSelected ? 'opacity-100' : 'opacity-0'
                              }`}
                            />
                            <div className="flex items-center justify-between gap-1 font-mono text-[9.5px] font-medium text-[#12489B] mb-1">
                              <span>{ref.tag}</span>
                              <span
                                className={`inline-flex items-center gap-0.5 transition-colors ${
                                  isSelected || isFlashing ? 'text-[#0F766E]' : 'text-[#8494AC]'
                                }`}
                              >
                                <span>DOI</span>
                                <HairlineCheckSvg className="w-2.5 h-2.5" />
                              </span>
                            </div>
                            <div className="text-[11.3px] font-semibold text-[#0F172A] leading-[1.36] line-clamp-2">
                              {ref.shortTitle}
                            </div>
                            <div className="text-[10.2px] text-[#5B6B84] mt-0.5 truncate">
                              {ref.shortMeta}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Center Column (6/12): Editorial Manuscript + Zero-Shift Faint Draft Live Typing */}
                  <div className="lg:col-span-6 p-4 sm:px-6 sm:py-5 bg-white flex flex-col justify-between gap-4 min-w-0">
                    <div className="space-y-3.5">
                      {/* Manuscript Metadata Row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E6EEF8]">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.2px] text-[#5B6B84]">
                          {currentSample.docHeaderMeta.map((item, i) => (
                            <span key={item} className="inline-flex items-center gap-1.5">
                              {i > 0 && <span className="text-[#CBD5E1]">·</span>}
                              <span
                                className={
                                  i === 0 ? 'text-[#0F172A] font-semibold' : undefined
                                }
                              >
                                {item}
                              </span>
                            </span>
                          ))}
                          <span className="text-[#CBD5E1]">·</span>
                          <span className="inline-flex items-center gap-1 text-[#0F766E] font-medium">
                            <HairlineCheckSvg className="w-3 h-3 shrink-0" />
                            <span>{currentSample.rubricBadge}</span>
                          </span>
                        </div>
                      </div>

                      {/* Language Toggle + Sample Switcher + Replay Typing */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex flex-wrap items-center gap-1.5">
                          <div
                            role="group"
                            aria-label="Chọn ngôn ngữ bài mẫu"
                            className="inline-flex bg-[#F2F6FC] p-0.5 rounded-lg border border-[#E6EEF8]"
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectLanguage('en')}
                              className={`px-2.5 py-1 rounded-md text-[10.8px] font-semibold transition-colors cursor-pointer ${
                                currentSample.lang === 'en'
                                  ? 'bg-white text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                                  : 'text-[#5B6B84] hover:text-[#0F172A]'
                              }`}
                            >
                              English
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectLanguage('vi')}
                              className={`px-2.5 py-1 rounded-md text-[10.8px] font-semibold transition-colors cursor-pointer ${
                                currentSample.lang === 'vi'
                                  ? 'bg-white text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                                  : 'text-[#5B6B84] hover:text-[#0F172A]'
                              }`}
                            >
                              Tiếng Việt
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={handleSwitchNextSample}
                            title="Chuyển sang bài mẫu khác"
                            className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#E6EEF8] hover:border-[#BBD0EE] text-[10.8px] font-medium text-[#5B6B84] hover:text-[#0B2559] cursor-pointer"
                          >
                            <SwapCycleSvg className="w-3 h-3 shrink-0" />
                            <span>Đổi bài mẫu</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => restartTypingFromStart(sampleIdx)}
                          className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#E6EEF8] hover:border-[#BBD0EE] text-[10.8px] font-medium text-[#5B6B84] hover:text-[#0B2559] cursor-pointer"
                        >
                          <span className="text-[#12489B]">
                            {typingSettled ? 'Đã khớp DOI' : 'Đang gõ...'}
                          </span>
                          <span className="text-[#CBD5E1]">·</span>
                          <span>Gõ lại</span>
                        </button>
                      </div>

                      {/* Whisper-Quiet Editorial Byline (Replaces Clunky Blue Pill) */}
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#12489B] tracking-[0.01em]">
                        <MortarboardSvg className="w-3.5 h-3.5 opacity-85 shrink-0" />
                        <span>{currentSample.authorLabel}</span>
                      </div>

                      {/* Essay Heading & Zero-Jump Live Prose over #CBD5E1 Faint Draft */}
                      <div className="space-y-2.5">
                        <h3 className="font-serif text-[19px] sm:text-[20px] font-medium tracking-[-0.018em] leading-[1.25] text-[#0F172A]">
                          {currentSample.sectionHeading}
                        </h3>

                        <p className="font-serif text-[14.5px] leading-[1.68] text-[#1E293B]">
                          <span>{currentSample.beforeMark}</span>
                          <span className="sapphire-mark">{currentSample.markText}</span>
                          <span>{currentSample.afterMark}</span>
                          <button
                            type="button"
                            onClick={() => setHighlightedRefId(currentSample.citation1RefId)}
                            className={`text-[#12489B] underline underline-offset-[3px] transition-colors cursor-pointer ${
                              highlightedRefId === currentSample.citation1RefId
                                ? 'bg-[#BAD6FF]/35 decoration-[#12489B] rounded-[2px]'
                                : 'decoration-[#12489B]/25 hover:decoration-[#12489B]'
                            }`}
                          >
                            {currentSample.citation1}
                          </button>
                          <span>{currentSample.sentence2Lead}</span>
                          <button
                            type="button"
                            onClick={() => setHighlightedRefId(currentSample.citation2RefId)}
                            className={`text-[#12489B] underline underline-offset-[3px] transition-colors cursor-pointer ${
                              highlightedRefId === currentSample.citation2RefId
                                ? 'bg-[#BAD6FF]/35 decoration-[#12489B] rounded-[2px]'
                                : 'decoration-[#12489B]/25 hover:decoration-[#12489B]'
                            }`}
                          >
                            {currentSample.citation2}
                          </button>
                          <span>{currentSample.autocompleteLead}</span>
                          <span
                            className={`transition-colors duration-300 ${
                              typingSettled ? 'text-[#1E293B]' : 'text-[#475569]'
                            }`}
                          >
                            {typedBody}
                          </span>
                          {typedCite && (
                            <button
                              type="button"
                              onClick={() => setHighlightedRefId(currentSample.citation3RefId)}
                              className={`text-[#12489B] underline underline-offset-[3px] cursor-pointer ${
                                highlightedRefId === currentSample.citation3RefId
                                  ? 'bg-[#BAD6FF]/35 decoration-[#12489B] rounded-[2px]'
                                  : 'decoration-[#12489B]/35'
                              }`}
                            >
                              {typedCite}
                            </button>
                          )}
                          <span
                            aria-hidden="true"
                            className={`ink-caret ${typingSettled ? 'ink-caret-idle' : ''}`}
                          />
                          {untypedFaint && (
                            <span className="text-[#CBD5E1] select-none">{untypedFaint}</span>
                          )}
                        </p>
                      </div>

                      {/* Editorial Harvard References (Newsreader Hanging Indent, 1.5px Left Hairline, Zero Boxes) */}
                      <div className="pt-3 border-t border-[#E6EEF8] space-y-2 font-['Newsreader',Georgia,serif]">
                        <div className="flex items-center justify-between gap-2 font-['Newsreader',Georgia,serif]">
                          <h4 className="font-['Newsreader',Georgia,serif] text-[14.5px] font-semibold tracking-[-0.01em] text-[#0F172A]">
                            {currentSample.referencesHeading}
                          </h4>
                          <span className="inline-flex items-center gap-1 font-sans text-[10.5px] font-medium text-[#0F766E]">
                            <CircleVerifySvg className="w-3 h-3 shrink-0" />
                            <span>
                              {currentSample.lang === 'vi'
                                ? 'Đã đối chiếu DOI'
                                : 'DOI Cross-Checked'}
                            </span>
                          </span>
                        </div>

                        <div className="flex flex-col gap-1.5 font-['Newsreader',Georgia,serif]">
                          {currentSample.references.map((ref) => {
                            const isLit = highlightedRefId === ref.id;
                            return (
                              <div
                                key={ref.id}
                                onClick={() => setHighlightedRefId(ref.id)}
                                className={`font-['Newsreader',Georgia,serif] text-[12.6px] leading-[1.56] pl-5 -indent-3.5 border-l-[1.5px] transition-[color,border-color] duration-200 cursor-pointer ${
                                  isLit
                                    ? 'text-[#0F172A] border-l-[#12489B]'
                                    : 'text-[#52627A] border-l-transparent hover:text-[#1E293B]'
                                }`}
                              >
                                <span>{ref.authorsYear}</span>
                                <span>{ref.articleTitle}</span>
                                <em className="italic">{ref.journalName}</em>
                                <span>{ref.issuePages} </span>
                                <a
                                  href={`https://doi.org/${encodeURI(ref.doi)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ textIndent: 0 }}
                                  className="inline-flex items-center gap-0.5 font-sans text-[10.5px] font-medium text-[#12489B] opacity-90 hover:opacity-100 hover:underline ml-0.5"
                                >
                                  <span>{ref.doiShort}</span>
                                  <ArrowUpRightHairlineSvg className="w-2.5 h-2.5 shrink-0" />
                                </a>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Bottom Telemetry & Order Similar Paper Action */}
                    <div className="pt-2.5 border-t border-[#E6EEF8] flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10.8px] text-[#8494AC] tabular-nums">
                        {currentSample.footerMeta}
                      </span>
                      <button
                        type="button"
                        onClick={handleOrderCurrentSample}
                        className="btn-press inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#0B2559] hover:text-[#12489B] cursor-pointer shrink-0"
                      >
                        <span>{currentSample.orderCta}</span>
                        <ArrowUpRightHairlineSvg className="w-3 h-3 shrink-0" />
                      </button>
                    </div>
                  </div>

                  {/* Right Column (3/12): Hairline Quality Audit (4px Progress Tracks, Underlined HD) */}
                  <div className="lg:col-span-3 p-4 bg-[#FBFDFF] flex flex-col justify-between gap-4 min-w-0">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 pb-1">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[#8494AC]">
                          {currentSample.qcTitle}
                        </span>
                        <span className="font-mono text-[10.5px] font-medium text-[#0B2559] tracking-[-0.02em] border-b-[1.5px] border-[#12489B] pb-0.5 shrink-0">
                          {currentSample.qcScore}
                        </span>
                      </div>

                      <div className="flex flex-col gap-2.5">
                        {currentSample.qcMetrics.map((metric) => (
                          <div
                            key={metric.name}
                            className="p-2.5 rounded-[10px] bg-white border border-[#E6EEF8] space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#1E293B]">
                              <span>{metric.name}</span>
                              <span className="font-mono text-[10.5px] font-medium text-[#0F172A] tabular-nums shrink-0">
                                {metric.score}
                              </span>
                            </div>
                            <div className="h-1 rounded-full bg-[#EAF0F9] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${metric.color}`}
                                style={{ width: metric.score }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[#E6EEF8] text-[11px] leading-[1.5] text-[#5B6B84]">
                      <strong className="font-semibold text-[#0F172A]">
                        {currentSample.qcGiftTitle}
                      </strong>{' '}
                      {currentSample.qcGiftDesc}
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 2: Turnitin & AI Verification */}
              {activeTab === 'turnitin' && (
                <div className="p-5 sm:p-7 bg-white grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                  <div className="lg:col-span-5 space-y-3.5">
                    <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono font-semibold uppercase tracking-[0.08em] text-[#12489B]">
                      <ShieldNonRepoSvg className="w-3.5 h-3.5 shrink-0" />
                      <span>Kiểm định độc lập trước bàn giao</span>
                    </div>
                    <h3 className="font-serif text-xl sm:text-2xl font-medium text-[#0F172A] tracking-[-0.02em] leading-snug">
                      Thạc sĩ trực tiếp viết · AI 0% &amp; Turnitin không lưu kho
                    </h3>
                    <p className="text-xs sm:text-[13.5px] text-[#5B6B84] leading-relaxed">
                      Mỗi bài làm do đội ngũ Thạc sĩ chuyên ngành biên soạn trực tiếp, đối chiếu DOI thật và đính kèm 02 file PDF báo cáo Turnitin Non-Repository chính hãng.
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={onOpenChecker}
                        className="pill-cta-primary inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold cursor-pointer"
                      >
                        <span>Thử Check AI Free ngay</span>
                        <ArrowUpRightHairlineSvg className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenOrder({
                            serviceType: 'Giảm tỷ lệ đạo văn & AI (Humanize)',
                          })
                        }
                        className="pill-cta-secondary inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold cursor-pointer"
                      >
                        <span>Đặt giảm AI / Đạo văn</span>
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {TURNITIN_CHECKS.map((item) => (
                      <div
                        key={item.label}
                        className="p-4 rounded-xl bg-[#FBFDFF] border border-[#E6EEF8] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8494AC]">
                            {item.label}
                          </span>
                          <HairlineCheckSvg className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                        </div>
                        <div className="font-serif text-xl font-medium text-[#0B2559]">
                          {item.value}
                        </div>
                        <p className="text-[11.5px] text-[#5B6B84] leading-relaxed">
                          {item.sub}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tab 3: Open University Sample Library */}
              {activeTab === 'samples' && (
                <div className="p-5 sm:p-7 bg-white space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono font-semibold uppercase tracking-[0.08em] text-[#12489B]">
                        <ArchiveLibrarySvg className="w-3.5 h-3.5 shrink-0" />
                        <span>Thư viện toàn văn · 122+ bài mẫu · 25 trường</span>
                      </div>
                      <h3 className="font-serif text-lg sm:text-2xl font-medium text-[#0F172A] tracking-[-0.02em]">
                        Đọc nguyên văn bài điểm High Distinction trước khi đặt
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenSamples}
                      className="pill-cta-primary inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold cursor-pointer"
                    >
                      <span>Mở toàn bộ Thư viện</span>
                      <ArrowUpRightHairlineSvg className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                    {SAMPLE_CARDS.map((card) => (
                      <button
                        key={card.code}
                        type="button"
                        onClick={onOpenSamples}
                        className="card-interactive group text-left p-4 rounded-xl bg-[#FBFDFF] hover:bg-white border border-[#E6EEF8] hover:border-[#12489B] cursor-pointer flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-[#12489B]">
                              {card.code}
                            </span>
                            <span className="font-mono text-[10.5px] font-medium text-[#0B2559] border-b border-[#12489B]">
                              {card.score}
                            </span>
                          </div>
                          <div className="text-[11px] font-medium text-[#5B6B84]">
                            {card.school}
                          </div>
                          <h4 className="text-sm font-semibold text-[#0F172A] group-hover:text-[#12489B] transition-colors leading-snug line-clamp-2">
                            {card.title}
                          </h4>
                        </div>
                        <div className="pt-2.5 border-t border-[#E6EEF8] flex items-center justify-between text-[11px] text-[#5B6B84] font-mono">
                          <span>{card.meta}</span>
                          <ManuscriptEssaySvg className="w-3.5 h-3.5 text-[#8494AC] group-hover:text-[#12489B] shrink-0" />
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-[11.5px] text-[#5B6B84] pt-1">
                    <span className="inline-flex items-center gap-1.5">
                      <QuantChartSvg className="w-3.5 h-3.5 text-[#12489B]" />
                      <span>Giữ nguyên bảng số liệu &amp; biểu đồ</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <ArchiveLibrarySvg className="w-3.5 h-3.5 text-[#12489B]" />
                      <span>Đầy đủ mục lục &amp; References chuẩn trường</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <ScholarNibSvg className="w-3.5 h-3.5 text-[#12489B]" />
                      <span>Xem trước miễn phí · Hỗ trợ đặt viết mới độc bản</span>
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
