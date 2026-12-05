import { useEffect, useState } from 'react';
import {
  SITE_ORIGIN,
  parseSampleRouteFromLocation,
  syncDocumentSeoMeta,
  type OrderPrefillData,
} from '../../lib/sampleSeo';
import { ClientIntentHubView } from '../client/ClientIntentHubView';
import {
  ArchiveLibrarySvg,
  ArrowRightHairlineSvg,
  ArrowUpRightHairlineSvg,
  CircleVerifySvg,
  CloseXHairlineSvg,
  ConciergeChatSvg,
  HairlineCheckSvg,
  LaurelBranchLeftSvg,
  LaurelBranchRightSvg,
  ManuscriptEssaySvg,
  MortarboardSvg,
  PlusCrossHairlineSvg,
  QuantChartSvg,
  ScholarNibSvg,
  ShieldNonRepoSvg,
} from './AcademicIcons';
import { BrandLogo } from './BrandLogo';
import { HeroWorkspacePreview } from './HeroWorkspacePreview';
import { PolicyModal, PolicyTabKey } from './PolicyModal';
import { PublicTopNav, scrollToHomeSection } from './PublicTopNav';
import { RevealOnScroll } from './RevealOnScroll';
import { SampleLibraryView } from './SampleLibraryView';

export interface ClientPortalLaunchOptions {
  code?: string;
  tab?: 'lookup' | 'order' | 'checker';
  serviceType?: string;
  orderPrefill?: OrderPrefillData;
}

interface RoleSelectionGateProps {
  initialPage?: 'home' | 'samples';
  isAdmin?: boolean;
  onPageChange?: (page: 'home' | 'samples') => void;
  onSelectClient: (options?: ClientPortalLaunchOptions) => void;
  onSelectAdmin: () => void;
}

type FaqTopicKey = 'all' | 'security' | 'workflow' | 'academic';

interface FaqItemData {
  num: string;
  topic: Exclude<FaqTopicKey, 'all'>;
  tag: string;
  q: string;
  leadText: string;
  highlightPhrase: string;
  tailText: string;
  plainAnswer: string;
  proofBadge: string;
  proofTitle: string;
  proofDiagram: string;
  proofSummary: string;
  proofRows: { label: string; value: string; accent?: 'teal' | 'blue' }[];
  proofActionLabel?: string;
  proofActionType?: 'lookup' | 'checker' | 'samples';
}

interface SpotlightFeature {
  tag: string;
  title: string;
  desc: string;
  ctaLabel: string;
  actionType: 'order' | 'workbench' | 'checker' | 'samples' | 'lookup';
}

const HERO_SPOTLIGHTS: SpotlightFeature[] = [
  {
    tag: 'SLA 15 PHÚT',
    title: 'Báo giá riêng theo Marking Rubric trong 15 phút',
    desc: 'Tải đề bài không cần tạo tài khoản; Thạc sĩ đúng chuyên ngành đọc trọng số Rubric và lên cấu trúc lập luận chuẩn HD.',
    ctaLabel: 'Gửi Rubric ngay',
    actionType: 'order',
  },
  {
    tag: '100% LIVE DOI',
    title: 'Trích dẫn thực chứng từ Scopus, ScienceDirect, Emerald & IEEE',
    desc: 'Khung bản thảo BUSM2570 ngay bên dưới cho phép đối chiếu trực tiếp từng câu viết tay của Thạc sĩ với link DOI gốc.',
    ctaLabel: 'Xem khung BUSM2570',
    actionType: 'workbench',
  },
  {
    tag: 'CHECK FREE',
    title: 'Quét sơ bộ văn phong AI & trùng lặp hoàn toàn miễn phí',
    desc: 'Kéo thả file .docx hoặc .txt để kiểm tra nhanh từng câu ngay trên trình duyệt mà không lưu dữ liệu lên hệ thống.',
    ctaLabel: 'Mở Check AI Free',
    actionType: 'checker',
  },
  {
    tag: '122+ BÀI MẪU',
    title: 'Thư viện 122+ Bài mẫu phân tích theo Mã môn & 25 Đại học',
    desc: 'Tra cứu trực tiếp bài mẫu đạt Distinction & High Distinction tại RMIT (67 bài), Swinburne, Deakin, Melbourne, Coventry.',
    ctaLabel: 'Khám phá kho mẫu',
    actionType: 'samples',
  },
  {
    tag: 'ZERO TRACE',
    title: 'Ẩn danh bằng Passcode & Kiểm định Turnitin Không Lưu Kho',
    desc: 'Xuất đủ 02 báo cáo PDF gốc (Similarity + AI 0%) qua kênh Non-Repository nên bài nộp thật lên Canvas an toàn tuyệt đối.',
    ctaLabel: 'Tra cứu Passcode',
    actionType: 'lookup',
  },
];

const UNI_MARQUEE_LOGOS = [
  { name: 'RMIT University', logoUrl: '/samples/logos/7e93cf874f1abb.png' },
  { name: 'University of Melbourne', logoUrl: '/samples/logos/12e6745e9470dc.png' },
  { name: 'Swinburne University', logoUrl: '/samples/logos/e804455ef3b6c4.png' },
  { name: 'Deakin University', logoUrl: '/samples/logos/f384bbef370542.png' },
  { name: 'La Trobe University', logoUrl: '/samples/logos/fe8e012088bada.png' },
  { name: 'Coventry University', logoUrl: '/samples/logos/7fd8829c8b8c09.png' },
  { name: 'University of Northampton', logoUrl: '/samples/logos/cf6f40573978d0.png' },
  { name: 'Torrens University', logoUrl: '/samples/logos/902f6dab52bd75.png' },
  { name: 'University of South Australia', logoUrl: '/samples/logos/696d32ea8099d2.png' },
  { name: 'Kaplan Business School', logoUrl: '/samples/logos/4f053d55325e5a.png' },
];

const PIPELINE_STEPS = [
  {
    stepNum: 'BƯỚC 01 · 60 GIÂY',
    title: 'Gửi Đề bài & Rubric ẩn danh',
    lead: 'Không cần tạo tài khoản hay để lại tên thật:',
    body: 'Bạn chỉ tải file đề bài cùng bảng chấm điểm Marking Rubric, hệ thống lập tức cấp mã khóa Passcode riêng trên trình duyệt của bạn.',
    artifact: 'Đầu ra: Mã Passcode AT-XXXX',
  },
  {
    stepNum: 'BƯỚC 02 · 15 PHÚT',
    title: 'Thạc sĩ phân tích & Báo giá',
    lead: 'Đúng chuyên ngành ngay từ phút thứ 15:',
    body: 'Thạc sĩ phụ trách môn đọc kỹ trọng số từng phần trong Rubric và gửi báo giá trọn gói cố định, không phát sinh chi phí ẩn.',
    artifact: 'Đầu ra: Báo giá & Lộ trình MSc',
  },
  {
    stepNum: 'BƯỚC 03 · THEO DÕI SỐNG',
    title: 'Duyệt Outline & Nguồn DOI',
    lead: 'Kiểm soát tiến độ minh bạch:',
    body: 'Bạn xem trước dàn ý chi tiết (Outline), bản thảo từng chặng và danh sách tạp chí Q1 Scopus / DOI ngay trong Cổng tra cứu đơn.',
    artifact: 'Đầu ra: Outline + Danh mục DOI',
  },
  {
    stepNum: 'BƯỚC 04 · BÀN GIAO',
    title: 'Nhận bài + Turnitin Non-Repo',
    lead: 'Sẵn sàng nộp thẳng lên cổng trường:',
    body: 'Bàn giao file Word định dạng chuẩn Harvard/APA kèm 02 báo cáo PDF Turnitin Similarity & AI 0% quét chế độ không lưu kho.',
    artifact: 'Đầu ra: DOCX Final + 02 PDF Gốc',
  },
];

const COMPARISON_ASSIGNTRACK = [
  '100% do đội ngũ Thạc sĩ chuyên ngành trực tiếp viết · KHÔNG dùng AI viết bài',
  'Phủ đủ đa dạng ngành: Kinh tế, Tài chính, Marketing, CNTT/Dữ liệu, Luật, Y sinh',
  'Nguồn học thuật DOI / peer-reviewed có thật, bám sát Marking Rubric từng môn',
  'Kiểm định Turnitin không lưu kho, AI 0% & bảo hành chỉnh sửa miễn phí',
];

const MASTER_WRITER_DISCIPLINES = [
  { field: 'Kinh tế & Tài chính', degree: 'ThS. Finance / Economics' },
  { field: 'Quản trị & Marketing', degree: 'ThS. MBA / Strategic Mgmt' },
  { field: 'CNTT & Dữ liệu (SPSS/R)', degree: 'ThS. Data Science / CS' },
  { field: 'Luật & Xã hội học', degree: 'ThS. LL.M / Social Sciences' },
  { field: 'Kỹ thuật & Y sinh', degree: 'ThS. Engineering / Biomedical' },
  { field: 'Giáo dục & Ngôn ngữ', degree: 'ThS. TESOL / Education' },
];

const COMPARISON_GENERIC_AI = [
  'Dễ tự bịa tên tác giả, năm xuất bản và đường dẫn DOI không tồn tại',
  'Câu văn máy móc, lập luận hời hợt · thường dính 60-100% cờ AI Detector',
  'Không phân tích đúng trọng số Rubric hay định dạng bảng biểu theo chuẩn trường',
  'Không có đội ngũ chuyên môn bảo hành khi giảng viên yêu cầu giải trình',
];

const PACKAGES = [
  {
    name: 'Standard',
    badge: 'Tiêu chuẩn',
    score: '65% - 74%',
    gradeLabel: 'Pass / Credit',
    tagline: 'Đúng trọng tâm đề bài, cấu trúc mạch lạc và nguồn trích dẫn hợp lệ.',
    serviceType: 'Viết mới Assignment / Essay / Report',
    features: [
      'Bám sát Marking Rubric cơ bản của môn học',
      'Nguồn học thuật chuẩn APA / Harvard / IEEE',
      'Kèm báo cáo Turnitin & chỉnh sửa miễn phí 1 lần',
    ],
    featured: false,
  },
  {
    name: 'Premium',
    badge: 'Phổ biến nhất',
    score: '75% - 84%',
    gradeLabel: 'Distinction Target',
    tagline: 'Phân tích phản biện sâu (Critical Analysis) và dẫn chứng học thuật Q1/Q2.',
    serviceType: 'Viết mới Assignment / Essay / Report',
    features: [
      'Writer chuyên ngành lập luận phản biện đa chiều',
      'Tích hợp bảng số liệu, mô hình thực tế & DOI mới nhất',
      'Cam kết Turnitin < 10%, AI 0% & bảo hành theo feedback',
    ],
    featured: true,
  },
  {
    name: 'Ultra Premium',
    badge: 'Cứu gấp 24h · HD',
    score: '85%+',
    gradeLabel: 'High Distinction',
    tagline: 'Chuyên gia đầu ngành trực tiếp triển khai hoặc xử lý ca gấp sát giờ nộp.',
    serviceType: 'Luận văn / Dissertation / Khóa luận',
    features: [
      'Ưu tiên ghép Writer Top-tier hoàn thành đúng deadline gấp',
      'Chạy định lượng SPSS / R / SmartPLS & giải thích chuyên sâu',
      'Hỗ trợ 1-1 xuyên suốt cho tới khi giảng viên chấm điểm xong',
    ],
    featured: false,
  },
];

const SERVICES = [
  {
    code: '01',
    icon: ManuscriptEssaySvg,
    title: 'Tiểu luận & Case Study Quốc tế',
    desc: 'Viết mới 100% Essay, Report, Reflective Journal chuẩn văn phong Anh - Úc - Mỹ.',
    serviceType: 'Viết mới Assignment / Essay / Report',
    tags: ['RMIT · Swinburne', 'Harvard · APA 7th', 'Tiếng Anh / Tiếng Việt'],
  },
  {
    code: '02',
    icon: MortarboardSvg,
    title: 'Khóa luận & Luận văn Thạc sĩ',
    desc: 'Triển khai trọn bộ từ Proposal, Literature Review đến hoàn thiện chương thảo luận.',
    serviceType: 'Luận văn / Dissertation / Khóa luận',
    tags: ['Proposal · Capstone', 'Master Thesis', 'Chuẩn định dạng trường'],
  },
  {
    code: '03',
    icon: QuantChartSvg,
    title: 'Phân tích Dữ liệu SPSS · R · SmartPLS',
    desc: 'Làm sạch dữ liệu, chạy hồi quy OLS, SEM, EFA/CFA và xuất bảng phân tích chuẩn.',
    serviceType: 'Luận văn / Dissertation / Khóa luận',
    tags: ['SPSS · Stata · R', 'SmartPLS · SEM', 'Kèm file Output gốc'],
  },
  {
    code: '04',
    icon: ShieldNonRepoSvg,
    title: 'Giảm AI & Kiểm định Turnitin',
    desc: 'Biên tập thủ công câu chữ tự nhiên, hạ tỷ lệ AI/Similarity mà không làm biến nghĩa.',
    serviceType: 'Giảm tỷ lệ đạo văn & AI (Humanize)',
    tags: ['AI 0% Turnitin', 'Non-repository', 'Trả kết quả sau 5 phút'],
  },
];

const FAQ_TOPIC_FILTERS: { key: FaqTopicKey; label: string; count: string }[] = [
  { key: 'all', label: 'Tất cả', count: '06' },
  { key: 'security', label: 'Bảo mật & Turnitin', count: '02' },
  { key: 'workflow', label: 'Tiến độ & Bảo hành', count: '02' },
  { key: 'academic', label: 'Nguồn DOI & Bài mẫu', count: '02' },
];

const FAQS: FaqItemData[] = [
  {
    num: '01',
    topic: 'security',
    tag: 'Passcode',
    q: 'Thông tin đặt bài có được bảo mật tuyệt đối không?',
    leadText:
      'Có. Bạn không cần để lộ họ tên thật với người viết. Mọi trao đổi và file bài làm chỉ gắn với ',
    highlightPhrase: 'mã đơn Passcode bảo mật ẩn danh 100%',
    tailText: ' lưu riêng trên máy của bạn.',
    plainAnswer:
      'Có. Bạn không cần để lộ họ tên thật với người viết. Mọi trao đổi và file bài làm chỉ gắn với mã đơn Passcode bảo mật ẩn danh 100% lưu riêng trên máy của bạn.',
    proofBadge: 'ZERO-PII VAULT',
    proofTitle: 'Khóa Truy Cập Ẩn Danh Một Chiều',
    proofDiagram:
      'Tải đề bài -> Cấp mã AT-8942-X tại trình duyệt -> Tách biệt hoàn toàn Họ tên & MSSV.',
    proofSummary:
      'Ngay cả đội ngũ Thạc sĩ biên soạn cũng chỉ làm việc trên mã môn và Rubric kỹ thuật, bảo vệ danh tính sinh viên 100%.',
    proofRows: [
      { label: 'Họ tên, SĐT & Trường học', value: 'Ẩn 100% với Writer', accent: 'teal' },
      { label: 'Cổng theo dõi đơn hàng', value: 'Khóa mã Passcode riêng', accent: 'blue' },
      { label: 'Lưu trữ đám mây R2', value: 'Tự xóa sạch sau 30 ngày', accent: 'teal' },
    ],
    proofActionLabel: 'Mở cổng tra cứu Passcode',
    proofActionType: 'lookup',
  },
  {
    num: '02',
    topic: 'security',
    tag: 'Zero-Trace',
    q: 'Check Turnitin có làm bài bị lưu vào kho dữ liệu trường không?',
    leadText: 'Không bao giờ. AssignTrack sử dụng luồng kiểm tra ',
    highlightPhrase: 'Non-Repository chính hãng không lưu kho',
    tailText: ' nên tuyệt đối không lưu vết bài làm vào hệ thống đối chiếu của bất kỳ trường Đại học nào.',
    plainAnswer:
      'Không bao giờ. AssignTrack sử dụng luồng kiểm tra Non-Repository chính hãng không lưu kho nên tuyệt đối không lưu vết bài làm vào hệ thống đối chiếu của bất kỳ trường Đại học nào.',
    proofBadge: '0% LƯU KHO',
    proofTitle: 'Cơ Chế Quét Độc Lập Không Lưu Vết',
    proofDiagram:
      'File bài làm -> API Instructor Non-Repo -> Xuất 02 PDF -> Tự hủy bản lưu (0% khớp lại trên Canvas).',
    proofSummary:
      'Khác với tài khoản Student trôi nổi tự đẩy bài vào kho chung toàn cầu, kênh Non-Repository của AssignTrack giữ bài làm mới tinh 100% khi bạn nộp thật.',
    proofRows: [
      { label: 'Chế độ quét Turnitin', value: 'Instructor Non-Repo', accent: 'teal' },
      { label: 'Lưu vết kho toàn cầu', value: '0% Trace Saved', accent: 'teal' },
      { label: 'Báo cáo bàn giao kèm bài', value: '02 File PDF Gốc', accent: 'blue' },
    ],
    proofActionLabel: 'Thử công cụ Check AI Free',
    proofActionType: 'checker',
  },
  {
    num: '03',
    topic: 'workflow',
    tag: 'SLA 15p',
    q: 'Mất bao lâu để nhận báo giá và bản nháp đầu tiên?',
    leadText: 'Sau khi gửi đề qua Phiếu đặt nhanh, đội ngũ học thuật đọc Rubric và ',
    highlightPhrase: 'phản hồi báo giá trong 15 phút',
    tailText: '. Tiến độ chuẩn từ 3 đến 7 ngày hoặc hỗ trợ luồng ưu tiên gấp 12h - 24h.',
    plainAnswer:
      'Sau khi gửi đề qua Phiếu đặt nhanh, đội ngũ học thuật đọc Rubric và phản hồi báo giá trong 15 phút. Tiến độ chuẩn từ 3 đến 7 ngày hoặc hỗ trợ luồng ưu tiên gấp 12h - 24h.',
    proofBadge: 'SLA < 15 PHÚT',
    proofTitle: 'Cam Kết Phản Hồi & Lộ Trình 6 Mốc',
    proofDiagram:
      '00:00 Gửi Rubric -> 00:15 Nhận báo giá cố định -> Duyệt Outline -> Bàn giao trước hạn nộp.',
    proofSummary:
      'Hỗ trợ cả lộ trình tiêu chuẩn 3 - 7 ngày lẫn kênh cấp tốc 12h - 24h cho các môn gấp cuối kỳ tại RMIT, Swinburne, Melbourne.',
    proofRows: [
      { label: 'Thẩm định đề & Báo giá', value: 'Trong 15 phút', accent: 'blue' },
      { label: 'Tiến độ tiêu chuẩn', value: '3 - 7 ngày (6 mốc)', accent: 'blue' },
      { label: 'Ca trực cứu gấp đêm', value: '12h - 24h đúng hạn', accent: 'teal' },
    ],
  },
  {
    num: '04',
    topic: 'workflow',
    tag: 'Bảo hành',
    q: 'Nếu giảng viên góp ý thì có được chỉnh sửa thêm không?',
    leadText: 'Tất cả đơn hàng đều được ',
    highlightPhrase: 'bảo hành chỉnh sửa miễn phí theo phạm vi Rubric ban đầu',
    tailText: '. Bạn đính kèm nhận xét của giảng viên ngay trong Cổng theo dõi đơn.',
    plainAnswer:
      'Tất cả đơn hàng đều được bảo hành chỉnh sửa miễn phí theo phạm vi Rubric ban đầu. Bạn đính kèm nhận xét của giảng viên ngay trong Cổng theo dõi đơn.',
    proofBadge: 'RUBRIC WARRANTY',
    proofTitle: 'Bảo Hành Tinh Chỉnh Theo Nhận Xét Giảng Viên',
    proofDiagram:
      'Nhận feedback nháp -> Đánh dấu trong Cổng đơn -> Thạc sĩ phụ trách sửa miễn phí trong ngày.',
    proofSummary:
      'Đồng hành xuyên suốt từ bản Outline, bản Draft giữa kỳ cho tới khi bạn hoàn tất bản Final đạt đúng kỳ vọng Rubric.',
    proofRows: [
      { label: 'Chi phí chỉnh sửa Rubric', value: 'Miễn phí 0đ', accent: 'teal' },
      { label: 'Thời hạn tiếp nhận bảo hành', value: '07 ngày sau bàn giao', accent: 'blue' },
      { label: 'Người xử lý chỉnh sửa', value: 'Đúng Thạc sĩ phụ trách', accent: 'blue' },
    ],
  },
  {
    num: '05',
    topic: 'academic',
    tag: 'Live DOI',
    q: 'Nguồn tài liệu tham khảo có đảm bảo có thật 100% không?',
    leadText: 'Mọi bài làm đều trích xuất từ cơ sở dữ liệu học thuật thật (',
    highlightPhrase: 'ScienceDirect, Emerald, IEEE, Scopus, Springer',
    tailText: ') kèm đầy đủ mã DOI và liên kết đối chiếu trực tiếp.',
    plainAnswer:
      'Mọi bài làm đều trích xuất từ cơ sở dữ liệu học thuật thật (ScienceDirect, Emerald, IEEE, Scopus, Springer) kèm đầy đủ mã DOI và liên kết đối chiếu trực tiếp.',
    proofBadge: 'CROSSREF LIVE',
    proofTitle: 'Đối Chiếu Trực Tiếp Tạp Chí Q1 / Q2 Thật',
    proofDiagram:
      'Trích dẫn Harvard/APA -> Quét mã DOI Crossref -> Xác thực tạp chí Scopus / IEEE / Emerald.',
    proofSummary:
      'Loại bỏ triệt để rủi ro nguồn ảo (hallucinated references) thường gặp ở công cụ AI; giảng viên bấm link DOI mở ra đúng bài báo gốc.',
    proofRows: [
      { label: 'Nguồn tạp chí học thuật', value: 'Scopus · Q1/Q2 · IEEE', accent: 'blue' },
      { label: 'Xác thực đường dẫn DOI', value: '100% Cross-Checked', accent: 'teal' },
      { label: 'Trích dẫn ảo / Hallucination', value: '0 Detected', accent: 'teal' },
    ],
  },
  {
    num: '06',
    topic: 'academic',
    tag: '122+ Mẫu',
    q: 'Tôi muốn xem trước bài mẫu hoặc dùng công cụ Check AI thử trước được không?',
    leadText: 'Hoàn toàn được. Bạn mở đọc miễn phí ',
    highlightPhrase: '122+ bài mẫu từ 25 trường Đại học',
    tailText: ' hoặc tải tệp quét thử ngay bằng công cụ Check AI Free trên thanh điều hướng.',
    plainAnswer:
      'Hoàn toàn được. Bạn mở đọc miễn phí 122+ bài mẫu từ 25 trường Đại học hoặc tải tệp quét thử ngay bằng công cụ Check AI Free trên thanh điều hướng.',
    proofBadge: 'OPEN ARCHIVE',
    proofTitle: 'Trải Nghiệm Thực Tế Trước Khi Đặt Bài',
    proofDiagram:
      'Kho 122+ bài mẫu phân loại theo Mã môn & Trường ĐH + Công cụ Check AI miễn phí đầu trang.',
    proofSummary:
      'Bạn có thể tự kiểm chứng văn phong học thuật của đội ngũ qua 67 bài mẫu RMIT, Melbourne, Deakin, Coventry trước khi gửi đề.',
    proofRows: [
      { label: 'Thư viện bài mẫu mở', value: '122+ bài · 25 trường', accent: 'blue' },
      { label: 'Quét sơ bộ Đạo văn & AI', value: 'Miễn phí trên Web', accent: 'teal' },
      { label: 'Đặt bài mới theo mã môn', value: 'Độc bản 100%', accent: 'teal' },
    ],
    proofActionLabel: 'Mở kho 122+ Bài mẫu HD',
    proofActionType: 'samples',
  },
];

const HOME_SEO_TITLE =
  'AssignTrack · Hỗ trợ Assignment, Essay & Luận văn Đại học Quốc tế chuẩn High Distinction';
const HOME_SEO_DESC =
  'Viết bài Assignment, Essay, Report & Luận văn đúng chuyên ngành, bám sát Rubric RMIT, Swinburne, Melbourne, UK/Úc/Mỹ. Cam kết 100% nguồn trích dẫn thật, tặng báo cáo Turnitin & AI 0%.';

const HOME_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'EducationalOrganization',
      name: 'AssignTrack Academic Support',
      url: `${SITE_ORIGIN}/`,
      logo: `${SITE_ORIGIN}/assets/assigntrack-og.png`,
      description: HOME_SEO_DESC,
    },
    {
      '@type': 'WebSite',
      name: 'AssignTrack',
      url: `${SITE_ORIGIN}/`,
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQS.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.plainAnswer,
        },
      })),
    },
  ],
};

const VAULT_UNIS = ['RMIT', 'MELB', 'SWIN', 'DEAK', 'UNSW'];

function VerificationSealIcon({ topic }: { topic: Exclude<FaqTopicKey, 'all'> }) {
  if (topic === 'security') {
    return <ShieldNonRepoSvg className="w-5 h-5 text-[#12489B]" />;
  }
  if (topic === 'workflow') {
    return <CircleVerifySvg className="w-5 h-5 text-[#0F766E]" />;
  }
  return <ArchiveLibrarySvg className="w-5 h-5 text-[#12489B]" />;
}

export function RoleSelectionGate({
  initialPage = 'home',
  isAdmin = false,
  onPageChange,
  onSelectClient,
  onSelectAdmin,
}: RoleSelectionGateProps) {
  const [activePage, setActivePage] = useState<'home' | 'samples'>(() => {
    if (typeof window !== 'undefined') {
      return parseSampleRouteFromLocation(window.location).isSamplesRoute
        ? 'samples'
        : initialPage;
    }
    return initialPage;
  });

  const [activeFeatureIdx, setActiveFeatureIdx] = useState(0);
  const [spotlightSwitching, setSpotlightSwitching] = useState(false);
  const [displayedSpotlightIdx, setDisplayedSpotlightIdx] = useState(0);

  const [activePipelineStep, setActivePipelineStep] = useState(0);
  const [vaultDemoCode, setVaultDemoCode] = useState('AT-8942-RMIT');
  const [vaultRepoMode, setVaultRepoMode] = useState<'safe' | 'risk'>('safe');

  const [faqTopic, setFaqTopic] = useState<FaqTopicKey>('all');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(1);
  const [focusedFaqIdx, setFocusedFaqIdx] = useState<number>(1);
  const [activePolicyTab, setActivePolicyTab] = useState<PolicyTabKey | null>(null);

  useEffect(() => {
    if (activePage !== 'home') return;
    syncDocumentSeoMeta({
      title: HOME_SEO_TITLE,
      description: HOME_SEO_DESC,
      canonicalUrl: 'https://assigntrack.site/',
      jsonLd: HOME_JSON_LD,
    });
  }, [activePage]);

  // Smooth spotlight drawer crossfade when activeFeatureIdx changes
  useEffect(() => {
    if (activeFeatureIdx === displayedSpotlightIdx) return;
    setSpotlightSwitching(true);
    const timer = window.setTimeout(() => {
      setDisplayedSpotlightIdx(activeFeatureIdx);
      setSpotlightSwitching(false);
    }, 115);
    return () => window.clearTimeout(timer);
  }, [activeFeatureIdx, displayedSpotlightIdx]);

  const openSampleLibrary = () => {
    setActivePage('samples');
    onPageChange?.('samples');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openHomePage = () => {
    setActivePage('home');
    onPageChange?.('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOrderNow = () => onSelectClient({ tab: 'order' });

  const handleOrderWithPrefill = (prefill?: OrderPrefillData) =>
    onSelectClient({
      tab: 'order',
      serviceType: prefill?.serviceType,
      orderPrefill: prefill,
    });

  const triggerSpotlightAction = (actionType: SpotlightFeature['actionType']) => {
    if (actionType === 'order') {
      handleOrderNow();
      return;
    }
    if (actionType === 'workbench') {
      scrollToHomeSection('ban-thao', openHomePage, activePage === 'home');
      return;
    }
    if (actionType === 'checker') {
      onSelectClient({ tab: 'checker' });
      return;
    }
    if (actionType === 'samples') {
      openSampleLibrary();
      return;
    }
    onSelectClient({ tab: 'lookup' });
  };

  const handleRegenerateDemoPasscode = () => {
    const num = Math.floor(1000 + Math.random() * 9000);
    const uni = VAULT_UNIS[Math.floor(Math.random() * VAULT_UNIS.length)];
    setVaultDemoCode(`AT-${num}-${uni}`);
  };

  const handleSelectFaqTopic = (nextTopic: FaqTopicKey) => {
    setFaqTopic(nextTopic);
    if (nextTopic === 'all') {
      if (openFaqIdx === null) {
        setOpenFaqIdx(1);
        setFocusedFaqIdx(1);
      }
      return;
    }
    const firstMatchIndex = FAQS.findIndex((item) => item.topic === nextTopic);
    if (firstMatchIndex !== -1) {
      setOpenFaqIdx(firstMatchIndex);
      setFocusedFaqIdx(firstMatchIndex);
    }
  };

  const currentSpotlight = HERO_SPOTLIGHTS[displayedSpotlightIdx] || HERO_SPOTLIGHTS[0];
  const currentStepDetail = PIPELINE_STEPS[activePipelineStep] || PIPELINE_STEPS[0];
  const activeProofFaq = FAQS[focusedFaqIdx] || FAQS[1];

  return (
    <div className="min-h-screen bg-white text-[#0A162E] flex flex-col overflow-x-clip">
      <PublicTopNav
        activeNav={activePage === 'samples' ? 'samples' : 'home'}
        activeFeatureIdx={activeFeatureIdx}
        onSelectFeature={setActiveFeatureIdx}
        onGoHome={openHomePage}
        onOpenOrder={handleOrderNow}
        onOpenLookup={(code) => onSelectClient({ code, tab: 'lookup' })}
        onOpenChecker={() => onSelectClient({ tab: 'checker' })}
        onOpenSamples={openSampleLibrary}
        onSelectAdmin={onSelectAdmin}
      />

      <main className="flex-1">
        {activePage === 'samples' ? (
          <SampleLibraryView
            isAdmin={isAdmin}
            onOrderNow={handleOrderWithPrefill}
            onBackHome={openHomePage}
          />
        ) : (
          <>
            {/* 1. BRILLIANT AIRY HERO + 5-CARD FEATURE FAN + SYNCHRONIZED SPOTLIGHT (12c Approved Spec) */}
            <section
              className="relative overflow-hidden border-b border-[#DCE6F7] pt-5 pb-12 sm:pt-8 sm:pb-16"
              style={{
                background:
                  'linear-gradient(180deg, #F8FAFF 0%, #FFFFFF 46%, #F2F6FD 100%)',
              }}
            >
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                {/* Airy Sculptural Center Hero */}
                <div className="hero-reveal max-w-[680px] mx-auto text-center pt-3 pb-7 sm:pt-5 sm:pb-9 space-y-4">
                  <h1 className="font-serif text-[30px] sm:text-[42px] lg:text-[48px] font-medium leading-[1.15] tracking-[-0.028em] text-[#0A162E]">
                    Trợ lý học thuật cá nhân cho
                    <br className="hidden sm:inline" />{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">Assignment</em>{' '}
                    và{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">
                      Luận văn quốc tế
                    </em>
                  </h1>

                  <p className="text-[14px] sm:text-[15px] leading-[1.64] text-[#586882] max-w-[540px] mx-auto">
                    Từ phân tích Marking Rubric, trích dẫn 100% nguồn Q1 DOI thật đến báo cáo Turnitin không lưu kho · trực tiếp bởi Thạc sĩ chuyên ngành.
                  </p>

                  {/* Sculptural 3D Pill CTAs */}
                  <div className="pt-1.5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={handleOrderNow}
                      className="pill-cta-primary min-h-[44px] px-6 py-2.5 text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <span>Đặt bài ngay · Báo giá 15p</span>
                      <ArrowUpRightHairlineSvg className="w-3.5 h-3.5 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectClient({ tab: 'checker' })}
                      className="pill-cta-secondary min-h-[44px] px-5 py-2.5 text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <span>Quét Đạo văn &amp; AI Free</span>
                    </button>
                  </div>

                  {/* Delicate Academic Laurels (12c Trust Motif) */}
                  <div className="pt-1 inline-flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[11px] font-semibold text-[#64748B]">
                    <span className="inline-flex items-center gap-1.5">
                      <LaurelBranchLeftSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                      <span>Chuẩn HD 85+ · 25 ĐH Quốc tế</span>
                      <LaurelBranchRightSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                    </span>

                    <span className="inline-flex items-center gap-1.5">
                      <LaurelBranchLeftSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                      <span>Turnitin Non-Repo · 0% AI</span>
                      <LaurelBranchRightSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                    </span>
                  </div>
                </div>

                {/* 5-Card Interactive Feature Fan (12c Spec) */}
                <div
                  role="region"
                  aria-label="5 thế mạnh cốt lõi của AssignTrack"
                  className="hero-reveal hero-delay-2 max-w-[980px] mx-auto pt-1 pb-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-stretch"
                >
                  {/* Card 0: Rubric & 15m Quote */}
                  <button
                    type="button"
                    data-fan="0"
                    data-selected={activeFeatureIdx === 0 ? 'true' : 'false'}
                    onMouseEnter={() => setActiveFeatureIdx(0)}
                    onFocus={() => setActiveFeatureIdx(0)}
                    onClick={() => {
                      if (activeFeatureIdx === 0) {
                        handleOrderNow();
                      } else {
                        setActiveFeatureIdx(0);
                      }
                    }}
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-3 min-h-[196px] cursor-pointer"
                  >
                    <div
                      className={`text-[11.5px] font-semibold leading-[1.35] transition-colors ${
                        activeFeatureIdx === 0 ? 'text-[#12489B]' : 'text-[#586882]'
                      }`}
                    >
                      Chọn mốc điểm theo Rubric
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E4ECF9] flex flex-col justify-center gap-2">
                      <div className="flex items-center justify-between font-mono text-[10px] font-semibold">
                        <span className="text-[#0B2559]">BUSM2570</span>
                        <span className="text-[#12489B]">HD 88/100</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#DCE7F8] overflow-hidden">
                        <span className="block h-full w-[94%] rounded-full bg-[#12489B]" />
                      </div>
                      <div className="flex items-center justify-between font-mono text-[9px] font-semibold text-[#586882]">
                        <span>CR 65</span>
                        <span>DI 75</span>
                        <span className="text-[#0B2559]">HD 85+</span>
                      </div>
                      <div className="relative h-1 rounded-full bg-[#CBD9F0] mt-1">
                        <span className="w-3 h-3 rounded-full bg-[#12489B] border-2 border-white shadow-[0_1px_4px_rgba(11,37,89,0.3)] absolute -top-1 left-[74%]" />
                      </div>
                    </div>
                  </button>

                  {/* Card 1: Verified Scopus DOI (Dark Contrast Card) */}
                  <button
                    type="button"
                    data-fan="1"
                    data-selected={activeFeatureIdx === 1 ? 'true' : 'false'}
                    onMouseEnter={() => setActiveFeatureIdx(1)}
                    onFocus={() => setActiveFeatureIdx(1)}
                    onClick={() => {
                      setActiveFeatureIdx(1);
                      scrollToHomeSection('ban-thao', openHomePage, true);
                    }}
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-3 min-h-[196px] cursor-pointer"
                  >
                    <div
                      className={`text-[11.5px] font-semibold leading-[1.35] transition-colors ${
                        activeFeatureIdx === 1 ? 'text-[#12489B]' : 'text-[#586882]'
                      }`}
                    >
                      100% Trích dẫn Q1 DOI thật
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#081533] border border-[#163068] text-[#E2E8F0] font-mono text-[9.8px] leading-[1.55] flex flex-col justify-center gap-1">
                      <div className="text-[#93C5FD] inline-flex items-center gap-1">
                        <span>SMJ · Q1 SCOPUS</span>
                        <HairlineCheckSvg className="w-2.5 h-2.5 text-[#6EE7B7]" />
                      </div>
                      <div className="text-white font-medium">Teece et al. (1997)</div>
                      <div className="text-[#60A5FA] text-[9px]">doi:10.1002/smj.882</div>
                      <div className="mt-1 inline-flex items-center gap-1 text-[9.5px] text-[#6EE7B7]">
                        <CircleVerifySvg className="w-2.5 h-2.5 shrink-0" />
                        <span>15/15 Verified</span>
                      </div>
                    </div>
                  </button>

                  {/* Card 2: Free AI & Plagiarism Checker */}
                  <button
                    type="button"
                    data-fan="2"
                    data-selected={activeFeatureIdx === 2 ? 'true' : 'false'}
                    onMouseEnter={() => setActiveFeatureIdx(2)}
                    onFocus={() => setActiveFeatureIdx(2)}
                    onClick={() => {
                      setActiveFeatureIdx(2);
                      onSelectClient({ tab: 'checker' });
                    }}
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-3 min-h-[196px] cursor-pointer"
                  >
                    <div
                      className={`text-[11.5px] font-semibold leading-[1.35] transition-colors ${
                        activeFeatureIdx === 2 ? 'text-[#12489B]' : 'text-[#586882]'
                      }`}
                    >
                      Công cụ Check AI &amp; Đạo văn Free
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E4ECF9] flex flex-col items-center justify-center text-center gap-1.5">
                      <svg width="52" height="52" viewBox="0 0 56 56" fill="none" aria-hidden="true">
                        <circle cx="28" cy="28" r="22" stroke="#DCE7F8" strokeWidth="4.5" />
                        <circle
                          cx="28"
                          cy="28"
                          r="22"
                          stroke="#12489B"
                          strokeWidth="4.5"
                          strokeDasharray="128 140"
                          strokeLinecap="round"
                          transform="rotate(-90 28 28)"
                        />
                        <text
                          x="28"
                          y="31"
                          textAnchor="middle"
                          fontFamily="JetBrains Mono, monospace"
                          fontSize="11"
                          fontWeight="600"
                          fill="#0B2559"
                        >
                          0% AI
                        </text>
                      </svg>
                      <span className="font-mono text-[9.5px] text-[#0F766E] font-medium">
                        Tải .docx quét ngay
                      </span>
                    </div>
                  </button>

                  {/* Card 3: 122+ University Samples */}
                  <button
                    type="button"
                    data-fan="3"
                    data-selected={activeFeatureIdx === 3 ? 'true' : 'false'}
                    onMouseEnter={() => setActiveFeatureIdx(3)}
                    onFocus={() => setActiveFeatureIdx(3)}
                    onClick={() => {
                      setActiveFeatureIdx(3);
                      openSampleLibrary();
                    }}
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-3 min-h-[196px] cursor-pointer"
                  >
                    <div
                      className={`text-[11.5px] font-semibold leading-[1.35] transition-colors ${
                        activeFeatureIdx === 3 ? 'text-[#12489B]' : 'text-[#586882]'
                      }`}
                    >
                      Kho 122+ Bài mẫu Quốc tế
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E4ECF9] flex flex-col justify-center gap-1.5">
                      <div className="bg-white border border-[#D5E2F6] rounded-lg px-2 py-1.5 flex items-center justify-between text-[10px] font-semibold">
                        <span className="text-[#0A162E]">RMIT Univ.</span>
                        <span className="font-mono text-[#12489B]">67 mẫu</span>
                      </div>
                      <div className="bg-white border border-[#D5E2F6] rounded-lg px-2 py-1.5 flex items-center justify-between text-[10px] font-semibold">
                        <span className="text-[#0A162E]">Melbourne</span>
                        <span className="font-mono text-[#12489B]">HD 85+</span>
                      </div>
                      <div className="text-[9.5px] text-[#586882] text-center pt-0.5">
                        Đọc thử miễn phí 25 trường
                      </div>
                    </div>
                  </button>

                  {/* Card 4: Non-Repository & Passcode */}
                  <button
                    type="button"
                    data-fan="4"
                    data-selected={activeFeatureIdx === 4 ? 'true' : 'false'}
                    onMouseEnter={() => setActiveFeatureIdx(4)}
                    onFocus={() => setActiveFeatureIdx(4)}
                    onClick={() => {
                      setActiveFeatureIdx(4);
                      onSelectClient({ tab: 'lookup' });
                    }}
                    className="fan-card sm:col-span-2 lg:col-span-1 p-3.5 text-left flex flex-col justify-between gap-3 min-h-[172px] lg:min-h-[196px] cursor-pointer"
                  >
                    <div
                      className={`text-[11.5px] font-semibold leading-[1.35] transition-colors ${
                        activeFeatureIdx === 4 ? 'text-[#12489B]' : 'text-[#586882]'
                      }`}
                    >
                      Bảo mật Passcode &amp; Non-Repo
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E4ECF9] flex flex-col justify-center gap-2">
                      <div className="font-mono text-[10px] font-semibold text-[#0B2559] bg-white px-2 py-1.5 rounded-md border border-[#CBD9F0] text-center">
                        #AT-8942-VAULT
                      </div>
                      <div className="flex items-center justify-between font-mono text-[9.5px] font-medium text-[#0F766E]">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                          <span>Non-Repo</span>
                        </span>
                        <span>0% Lưu vết</span>
                      </div>
                    </div>
                  </button>
                </div>

                {/* Synchronized Feature Spotlight Drawer (12c Spec) */}
                <div
                  className={`max-w-[880px] mx-auto mt-3.5 rounded-2xl bg-white border border-[#C9DBF5] px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 shadow-[0_8px_24px_rgba(11,37,89,0.05)] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                    spotlightSwitching
                      ? 'opacity-0 translate-y-1'
                      : 'opacity-100 translate-y-0'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3.5 max-w-[630px] min-w-0">
                    <span className="self-start sm:self-center font-mono text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-[#EBF2FE] text-[#12489B] shrink-0">
                      {currentSpotlight.tag}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#0A162E] leading-snug">
                        {currentSpotlight.title}
                      </div>
                      <div className="text-[12px] text-[#586882] leading-[1.48] mt-0.5">
                        {currentSpotlight.desc}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => triggerSpotlightAction(currentSpotlight.actionType)}
                    className="btn-press min-h-[40px] px-4 py-2 rounded-full bg-[#EBF2FE] hover:bg-[#D6E6FF] text-[#0B2559] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <span>{currentSpotlight.ctaLabel}</span>
                    <ArrowUpRightHairlineSvg className="w-3 h-3 shrink-0" />
                  </button>
                </div>
              </div>
            </section>

            {/* 2. REFINED MACBOOK BUSM2570 WORKBENCH SHOWCASE (13b Approved Spec) */}
            <section className="py-10 sm:py-14 bg-white">
              <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 space-y-5">
                <div className="max-w-2xl mx-auto text-center space-y-1.5">
                  <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#12489B]">
                    KHÔNG GIAN BIÊN SOẠN HỌC THUẬT TRỰC QUAN
                  </div>
                  <h2 className="text-xl sm:text-3xl font-medium tracking-[-0.022em] text-[#0A162E]">
                    Kiểm chứng trực tiếp{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">
                      bản thảo Thạc sĩ &amp; trích dẫn DOI
                    </em>
                  </h2>
                </div>

                <HeroWorkspacePreview
                  onOpenOrder={handleOrderWithPrefill}
                  onOpenChecker={() => onSelectClient({ tab: 'checker' })}
                  onOpenSamples={openSampleLibrary}
                />
              </div>
            </section>

            {/* 3. UNIVERSITY LOGO MARQUEE STRIP (#F4F8FE Porcelain Layer) */}
            <section
              aria-label="Các trường Đại học tiêu biểu"
              className="py-10 sm:py-12 bg-[#F4F8FE] border-y border-[#D5E2F6]"
            >
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
                <p className="text-center text-xs sm:text-sm font-medium text-[#586882]">
                  Bài mẫu &amp; chuẩn Marking Rubric được đối chiếu theo{' '}
                  <span className="font-mono font-semibold text-[#0B2559]">25+</span>{' '}
                  trường Đại học Quốc tế
                </p>

                <div className="logo-marquee-wrap logo-marquee-mask overflow-hidden">
                  <div className="logo-marquee-track items-center gap-5 sm:gap-7 py-1">
                    {[...UNI_MARQUEE_LOGOS, ...UNI_MARQUEE_LOGOS].map((uni, idx) => (
                      <button
                        key={`${uni.name}-${idx}`}
                        type="button"
                        onClick={openSampleLibrary}
                        title={`Xem bài mẫu ${uni.name}`}
                        className="group shrink-0 inline-flex items-center gap-3.5 px-3.5 py-2 rounded-2xl bg-white border border-[#D5E2F6] hover:border-[#12489B] shadow-[0_2px_8px_rgba(11,37,89,0.03)] opacity-95 hover:opacity-100 transition-[border-color,opacity,box-shadow] cursor-pointer"
                      >
                        <span className="w-14 h-12 sm:w-16 sm:h-14 rounded-xl bg-white border border-[#EBF2FE] p-1.5 flex items-center justify-center shrink-0">
                          <img
                            src={uni.logoUrl}
                            alt={uni.name}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
                          />
                        </span>
                        <span className="text-[13px] sm:text-sm font-semibold text-[#0A162E] whitespace-nowrap pr-1">
                          {uni.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 4. INTERACTIVE 4-STEP CLOSED-LOOP ACADEMIC PIPELINE (8b2 Spec on #FFFFFF) */}
            <section id="quy-trinh" className="scroll-mt-24 py-14 sm:py-20 bg-white">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div className="space-y-1.5 max-w-xl">
                    <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#12489B]">
                      QUY TRÌNH HỌC THUẬT KHÉP KÍN · BẤM TỪNG BƯỚC
                    </div>
                    <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
                      Từ đề bài &amp; Rubric đến{' '}
                      <em className="italic text-[#12489B] hero-em-highlight">
                        bản Final chuẩn chỉnh
                      </em>
                    </h2>
                  </div>

                  <span className="font-mono text-xs font-semibold text-[#12489B]">
                    SLA Báo giá: &lt; 15 phút
                  </span>
                </div>

                <RevealOnScroll>
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {PIPELINE_STEPS.map((step, idx) => {
                        const active = activePipelineStep === idx;
                        return (
                          <button
                            key={step.stepNum}
                            type="button"
                            onClick={() => setActivePipelineStep(idx)}
                            className={`text-left rounded-2xl p-4 sm:p-5 border transition-[transform,background-color,border-color,box-shadow] cursor-pointer ${
                              active
                                ? 'bg-[#0B2559] border-[#051230] text-white shadow-[0_3px_0_#051230,0_10px_24px_rgba(11,37,89,0.16)] -translate-y-0.5'
                                : 'bg-[#F4F8FE] hover:bg-white border-[#D5E2F6] hover:border-[#12489B] text-[#0A162E] shadow-[0_2px_0_#D5E2F6]'
                            }`}
                          >
                            <div
                              className={`font-mono text-[10px] font-semibold mb-1.5 ${
                                active ? 'text-[#93C5FD]' : 'text-[#12489B]'
                              }`}
                            >
                              {step.stepNum}
                            </div>
                            <div className="text-sm font-bold leading-snug">
                              {step.title}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="rounded-2xl bg-[#F8FAFF] border border-[#C2D5F2] border-l-[3.5px] border-l-[#12489B] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                      <p className="text-xs sm:text-[13.5px] text-[#4A5B78] leading-[1.6] max-w-3xl">
                        <strong className="text-[#0A162E] font-semibold">
                          {currentStepDetail.lead}
                        </strong>{' '}
                        {currentStepDetail.body}
                      </p>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#D5E2F6] font-mono text-[11px] font-semibold text-[#0B2559]">
                          <HairlineCheckSvg className="w-3 h-3 text-[#0F766E] shrink-0" />
                          <span>{currentStepDetail.artifact}</span>
                        </span>

                        <button
                          type="button"
                          onClick={handleOrderNow}
                          className="pill-cta-primary min-h-[38px] px-4 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>Bắt đầu Bước 01</span>
                          <ArrowUpRightHairlineSvg className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </RevealOnScroll>
              </div>
            </section>

            {/* 5. 10% DEEP OXFORD NAVY CONTRAST VAULT (#071636 -> #0B2559: MASTER TEAM + PASSCODE & NON-REPO) */}
            <section
              id="bao-chung"
              className="scroll-mt-24 relative overflow-hidden py-16 sm:py-22 text-white border-y border-[#93C5FD]/20"
              style={{
                background:
                  'linear-gradient(135deg, #071636 0%, #0B2559 62%, #0F347C 100%)',
              }}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 right-1/4 w-[480px] h-[240px] rounded-full bg-[#2563EB]/20 blur-3xl"
              />

              <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
                <div className="text-center max-w-2xl mx-auto space-y-3">
                  <div className="inline-flex items-center gap-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#93C5FD]">
                    <ScholarNibSvg className="w-3.5 h-3.5 text-[#93C5FD]" />
                    <span>CAM KẾT HỌC THUẬT &amp; LÁ CHẮN NON-REPOSITORY</span>
                  </div>
                  <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-white">
                    Đội ngũ Thạc sĩ trực tiếp viết ·{' '}
                    <em className="italic text-[#BFDBFE]">không để lại dấu vết lưu kho</em>
                  </h2>
                  <p className="text-sm sm:text-[15px] text-[#CBD5E1] leading-[1.65]">
                    Mỗi bài làm do Thạc sĩ đúng chuyên ngành chấp bút độc bản, ẩn danh danh tính bằng Passcode và xuất báo cáo Turnitin Non-Repository chính hãng.
                  </p>
                </div>

                <RevealOnScroll>
                  <div className="space-y-5">
                    {/* Human MSc Writers vs Generic AI Comparison */}
                    <div className="rounded-3xl border border-sky-300/20 bg-white/[0.04] p-2.5 sm:p-3.5 shadow-[0_24px_60px_rgba(3,10,28,0.45)] grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <div className="rounded-2xl bg-white/[0.08] border border-sky-300/30 p-6 sm:p-7 space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <BrandLogo size="sm" theme="dark" />
                          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#6EE7B7]">
                            <CircleVerifySvg className="w-3.5 h-3.5 shrink-0" />
                            <span>100% Human MSc</span>
                          </span>
                        </div>
                        <ul className="divide-y divide-white/12">
                          {COMPARISON_ASSIGNTRACK.map((item) => (
                            <li
                              key={item}
                              className="py-3 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs sm:text-[13.5px] text-white leading-[1.6]"
                            >
                              <HairlineCheckSvg className="w-4 h-4 text-[#6EE7B7] shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="rounded-2xl bg-[#051230]/75 border border-white/10 p-6 sm:p-7 space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-base font-semibold text-slate-200">
                            AI Chatbot đại trà
                          </span>
                          <span className="font-mono text-[10.5px] font-medium text-rose-300/90">
                            Rủi ro học thuật cao
                          </span>
                        </div>
                        <ul className="divide-y divide-white/10">
                          {COMPARISON_GENERIC_AI.map((item) => (
                            <li
                              key={item}
                              className="py-3 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs sm:text-[13.5px] text-slate-300/90 leading-[1.6]"
                            >
                              <CloseXHairlineSvg className="w-3.5 h-3.5 text-rose-300/80 shrink-0 mt-1" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Interactive Passcode Vault + Non-Repository Mode Comparator (8b2 Spec) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <div className="rounded-2xl bg-white/[0.06] border border-sky-300/20 p-5 space-y-3">
                        <div className="flex items-center justify-between font-mono text-[10px] font-semibold text-[#93C5FD]">
                          <span>ZERO-ACCOUNT VAULT</span>
                          <span>LOCAL KEY</span>
                        </div>
                        <div className="rounded-xl bg-[#050E22]/70 border border-sky-300/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs sm:text-[13px] font-semibold text-white">
                            {vaultDemoCode}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleRegenerateDemoPasscode}
                              className="btn-press px-2.5 py-1 rounded-lg bg-sky-200/15 hover:bg-sky-200/25 border border-sky-200/35 text-[11px] font-semibold text-[#EFF6FF] cursor-pointer"
                            >
                              Đổi mã thử
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectClient({ tab: 'lookup' })}
                              className="btn-press px-2.5 py-1 rounded-lg bg-white text-[#071636] text-[11px] font-semibold cursor-pointer"
                            >
                              Tra đơn thật
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-[#CBD5E1] leading-relaxed">
                          Không lưu email trường hay MSSV cho người viết. Toàn bộ file đính kèm hỗ trợ xóa sạch vĩnh viễn sau 30 ngày.
                        </p>
                      </div>

                      <div className="rounded-2xl bg-white/[0.06] border border-sky-300/20 p-5 space-y-3">
                        <div className="flex items-center justify-between font-mono text-[10px] font-semibold text-[#93C5FD]">
                          <span>TURNITIN SCAN MODE</span>
                          <span>SO SÁNH TRỰC QUAN</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setVaultRepoMode('safe')}
                            className={`py-1.5 px-2.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer ${
                              vaultRepoMode === 'safe'
                                ? 'bg-white text-[#071636]'
                                : 'bg-[#050E22]/55 text-[#CBD5E1] border border-sky-300/20 hover:text-white'
                            }`}
                          >
                            AssignTrack Non-Repo
                          </button>
                          <button
                            type="button"
                            onClick={() => setVaultRepoMode('risk')}
                            className={`py-1.5 px-2.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer ${
                              vaultRepoMode === 'risk'
                                ? 'bg-white text-[#071636]'
                                : 'bg-[#050E22]/55 text-[#CBD5E1] border border-sky-300/20 hover:text-white'
                            }`}
                          >
                            Quét trôi nổi ngoài
                          </button>
                        </div>
                        <div
                          className={`font-mono text-[11px] leading-[1.52] px-3 py-2 rounded-xl bg-[#050E22]/70 border ${
                            vaultRepoMode === 'safe'
                              ? 'text-[#A7F3D0] border-emerald-400/30'
                              : 'text-[#FECACA] border-rose-400/40'
                          }`}
                        >
                          {vaultRepoMode === 'safe'
                            ? 'Luồng Non-Repository: Xuất PDF Similarity & AI 0% -> Tự xóa khỏi máy chủ -> Nộp Canvas trường an toàn 100%.'
                            : 'Cảnh báo tài khoản Student Repo trôi nổi: Tự động lưu bài vào kho toàn cầu -> Khi nộp thật bị báo đạo văn 98 - 100%.'}
                        </div>
                      </div>
                    </div>

                    {/* Multidisciplinary Master-Degree Writer Roster Strip */}
                    <div className="rounded-2xl bg-white/[0.06] border border-sky-300/20 p-5 sm:p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs sm:text-[13px] font-semibold text-white">
                          <MortarboardSvg className="w-4 h-4 text-[#93C5FD] shrink-0" />
                          <span>Đội ngũ Thạc sĩ đa dạng chuyên ngành (100% Người viết thật)</span>
                        </div>
                        <span className="text-[11px] text-[#D6E6FF]/80">
                          Ghép đúng người viết có bằng cấp cùng ngành học
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {MASTER_WRITER_DISCIPLINES.map((item) => (
                          <div
                            key={item.field}
                            className="px-3.5 py-2.5 rounded-xl bg-[#071636]/75 border border-white/12 flex items-center justify-between gap-2"
                          >
                            <span className="text-xs font-semibold text-white">
                              {item.field}
                            </span>
                            <span className="text-[10.5px] font-mono font-medium text-[#93C5FD] shrink-0">
                              {item.degree}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </RevealOnScroll>
              </div>
            </section>

            {/* 6. 3 GRADE-COMMITMENT PACKAGES (#F4F8FE Porcelain Layer) */}
            <section
              id="cam-ket"
              className="scroll-mt-24 py-16 sm:py-20 bg-[#F4F8FE] border-b border-[#D5E2F6]"
            >
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
                <div className="text-center max-w-xl mx-auto space-y-2">
                  <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#12489B]">
                    GÓI CAM KẾT ĐẦU RA
                  </div>
                  <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
                    Chọn mốc điểm theo{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">
                      Marking Rubric
                    </em>
                  </h2>
                  <p className="text-sm text-[#586882] leading-[1.6]">
                    Mọi gói đều đảm bảo đúng hạn, bảo mật danh tính và gửi kèm báo cáo Turnitin Non-Repository.
                  </p>
                </div>

                <RevealOnScroll>
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
                    {PACKAGES.map((pkg) => (
                      <div
                        key={pkg.name}
                        className={`motion-card-lift rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-6 border ${
                          pkg.featured
                            ? 'bg-[#0B2559] text-white border-[#12489B] shadow-[0_18px_46px_-14px_rgba(11,37,89,0.28)]'
                            : 'bg-white text-[#0A162E] border-[#C4D5F0] shadow-[0_6px_22px_rgba(11,37,89,0.04)]'
                        }`}
                      >
                        <div className="space-y-5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold">{pkg.name}</span>
                            <span
                              className={`font-mono text-[10.5px] font-medium ${
                                pkg.featured
                                  ? 'text-[#93C5FD] border-b border-[#93C5FD]/50 pb-0.5'
                                  : 'text-[#12489B] border-b border-[#12489B]/40 pb-0.5'
                              }`}
                            >
                              {pkg.badge}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-baseline gap-2.5">
                            <span
                              className={`text-3xl sm:text-4xl font-bold font-mono tracking-tight tabular-nums ${
                                pkg.featured ? 'text-[#93C5FD]' : 'text-[#0B2559]'
                              }`}
                            >
                              {pkg.score}
                            </span>
                            <span
                              className={`text-xs font-medium ${
                                pkg.featured ? 'text-[#D6E6FF]/85' : 'text-[#586882]'
                              }`}
                            >
                              {pkg.gradeLabel}
                            </span>
                          </div>

                          <p
                            className={`text-xs sm:text-[13px] leading-[1.6] ${
                              pkg.featured ? 'text-[#D6E6FF]/90' : 'text-[#586882]'
                            }`}
                          >
                            {pkg.tagline}
                          </p>

                          <ul
                            className={`space-y-2.5 pt-3 border-t ${
                              pkg.featured ? 'border-white/12' : 'border-[#D5E2F6]'
                            }`}
                          >
                            {pkg.features.map((feat) => (
                              <li
                                key={feat}
                                className="flex items-start gap-2.5 text-xs leading-[1.6]"
                              >
                                <HairlineCheckSvg
                                  className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                    pkg.featured ? 'text-[#93C5FD]' : 'text-[#0F766E]'
                                  }`}
                                />
                                <span
                                  className={
                                    pkg.featured ? 'text-white' : 'text-[#0A162E]'
                                  }
                                >
                                  {feat}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleOrderWithPrefill({
                              serviceType: pkg.serviceType,
                              notes: `Mục tiêu gói: ${pkg.name} (${pkg.score} · ${pkg.gradeLabel})`,
                            })
                          }
                          className={`w-full min-h-[42px] py-2.5 px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                            pkg.featured
                              ? 'pill-cta-secondary text-[#0B2559]'
                              : 'pill-cta-primary'
                          }`}
                        >
                          <span>Chọn gói {pkg.name}</span>
                          <ArrowUpRightHairlineSvg className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </RevealOnScroll>
              </div>
            </section>

            {/* 7. COMPACT 2x2 SERVICE CATALOG (#FFFFFF Paper Layer) */}
            <section id="dich-vu" className="scroll-mt-24 py-16 sm:py-20 bg-white">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div className="space-y-2 max-w-xl">
                    <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#12489B]">
                      DANH MỤC HỖ TRỢ HỌC THUẬT
                    </div>
                    <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
                      Trọn gói cho{' '}
                      <em className="italic text-[#12489B] hero-em-highlight">
                        mọi học phần
                      </em>
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleOrderNow}
                    className="pill-cta-secondary self-start sm:self-auto min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    <span>Tư vấn &amp; báo giá nhanh</span>
                    <ArrowRightHairlineSvg className="w-3.5 h-3.5 text-[#12489B]" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {SERVICES.map((srv) => {
                    const Icon = srv.icon;
                    return (
                      <div
                        key={srv.code}
                        className="card-interactive group rounded-2xl bg-[#F4F8FE] hover:bg-white border border-[#D5E2F6] hover:border-[#12489B] p-6 flex flex-col justify-between gap-5"
                      >
                        <div className="space-y-3.5">
                          <div className="flex items-center justify-between">
                            <span className="w-10 h-10 rounded-xl bg-white border border-[#C4D5F0] text-[#0B2559] flex items-center justify-center shadow-2xs">
                              <Icon className="w-4 h-4" />
                            </span>
                            <span className="font-mono text-xs font-semibold text-[#12489B]">
                              {srv.code}
                            </span>
                          </div>

                          <div className="space-y-1.5">
                            <h3 className="text-base sm:text-lg font-semibold text-[#0A162E]">
                              {srv.title}
                            </h3>
                            <p className="text-xs sm:text-[13.5px] text-[#586882] leading-[1.65]">
                              {srv.desc}
                            </p>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {srv.tags.map((tag) => (
                              <span
                                key={tag}
                                className="px-2.5 py-0.5 rounded-full bg-white border border-[#DCE6F7] text-[11px] font-medium text-[#0B2559]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleOrderWithPrefill({ serviceType: srv.serviceType })
                          }
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#12489B] hover:text-[#0B2559] transition-colors self-start cursor-pointer"
                        >
                          <span>Đặt dịch vụ này</span>
                          <ArrowRightHairlineSvg className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 8. UNIFIED QUICK ACTION HUB (#F4F8FE Porcelain Layer) */}
            <section
              id="dich-vu-nhanh"
              className="scroll-mt-24 py-16 sm:py-20 bg-[#F4F8FE] border-y border-[#D5E2F6]"
            >
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <ClientIntentHubView
                  onSelectOrder={(svc) =>
                    onSelectClient({ tab: 'order', serviceType: svc })
                  }
                  onSelectLookup={() => onSelectClient({ tab: 'lookup' })}
                  onSelectChecker={() => onSelectClient({ tab: 'checker' })}
                />
              </div>
            </section>

            {/* 9. UPGRADED #FAQ: STICKY LIVE PROOF INSPECTOR + 6 REAL FAQ LEDGER (8b2 Spec + Zero Clunky Pills) */}
            <section id="faq" className="scroll-mt-24 py-16 sm:py-22 bg-white">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
                {/* Left Sticky Column: Topic Filters + Live Proof Inspector Card */}
                <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-5">
                  <div className="space-y-2">
                    <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#12489B]">
                      SỔ TAY GIẢI ĐÁP &amp; CHỨNG THỰC SỐNG
                    </div>
                    <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
                      Câu hỏi thường gặp &amp;{' '}
                      <em className="italic text-[#12489B] hero-em-highlight">
                        minh chứng sống
                      </em>
                    </h2>
                    <p className="text-xs sm:text-[13.5px] text-[#586882] leading-[1.6]">
                      Chọn nhóm chủ đề hoặc mở từng câu hỏi{' '}
                      <span className="font-mono font-semibold text-[#0B2559]">01..06</span>{' '}
                      bên phải: thẻ minh chứng dưới đây tự động chuyển sang cơ chế bảo vệ tương ứng.
                    </p>
                  </div>

                  {/* Filter Pills */}
                  <div
                    role="group"
                    aria-label="Bộ lọc chủ đề câu hỏi thường gặp"
                    className="flex flex-wrap gap-1.5"
                  >
                    {FAQ_TOPIC_FILTERS.map((filter) => {
                      const active = faqTopic === filter.key;
                      return (
                        <button
                          key={filter.key}
                          type="button"
                          onClick={() => handleSelectFaqTopic(filter.key)}
                          className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                            active
                              ? 'pill-oxford-active'
                              : 'bg-white text-[#4A5B78] border border-[#C4D5F0] hover:border-[#12489B] hover:text-[#0B2559] transition-colors'
                          }`}
                        >
                          <span>{filter.label}</span>
                          <span
                            className={`font-mono text-[10.5px] ${
                              active ? 'text-[#93C5FD]' : 'text-[#12489B]'
                            }`}
                          >
                            ({filter.count})
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Live Proof Inspector Card (8b2 + 13b Whisper-Quiet Refinement) */}
                  <div className="rounded-2xl bg-[#F4F8FE] border border-[#B6CCEC] border-l-[3.5px] border-l-[#12489B] p-5 space-y-3.5 shadow-[0_10px_28px_rgba(11,37,89,0.06)]">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[#12489B]">
                        MINH CHỨNG #{activeProofFaq.num} · {activeProofFaq.tag.toUpperCase()}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium text-[#0F766E]">
                        <CircleVerifySvg className="w-3 h-3 shrink-0" />
                        <span>{activeProofFaq.proofBadge}</span>
                      </span>
                    </div>

                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-white border border-[#C4D5F0] flex items-center justify-center shrink-0 shadow-2xs">
                        <VerificationSealIcon topic={activeProofFaq.topic} />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <h3 className="font-serif text-[18px] font-semibold text-[#0A162E] leading-snug">
                          {activeProofFaq.proofTitle}
                        </h3>
                        <p className="text-xs text-[#4A5B78] leading-[1.56]">
                          {activeProofFaq.proofSummary}
                        </p>
                      </div>
                    </div>

                    {/* Architectural Flow Diagram */}
                    <div className="rounded-xl bg-[#EBF2FE] border border-[#C5D8F6] px-3.5 py-2.5 font-mono text-[11px] text-[#0B2559] leading-[1.52]">
                      {activeProofFaq.proofDiagram}
                    </div>

                    {/* Dynamic Proof Telemetry Rows (Zero Clunky Green Boxes) */}
                    <div className="rounded-xl bg-white border border-[#D5E2F6] divide-y divide-[#EBF2FE] overflow-hidden">
                      {activeProofFaq.proofRows.map((row) => (
                        <div
                          key={row.label}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <span className="text-[#4A5B78] font-medium">{row.label}</span>
                          <span
                            className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold shrink-0 ${
                              row.accent === 'teal' ? 'text-[#0F766E]' : 'text-[#12489B]'
                            }`}
                          >
                            {row.accent === 'teal' && (
                              <HairlineCheckSvg className="w-3 h-3 shrink-0" />
                            )}
                            <span>{row.value}</span>
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={handleOrderNow}
                        className="pill-cta-primary min-h-[40px] px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>Đặt bài ngay</span>
                        <ArrowUpRightHairlineSvg className="w-3 h-3" />
                      </button>

                      {activeProofFaq.proofActionLabel && activeProofFaq.proofActionType && (
                        <button
                          type="button"
                          onClick={() => {
                            if (activeProofFaq.proofActionType === 'samples') {
                              openSampleLibrary();
                            } else if (activeProofFaq.proofActionType === 'checker') {
                              onSelectClient({ tab: 'checker' });
                            } else {
                              onSelectClient({ tab: 'lookup' });
                            }
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#12489B] hover:text-[#0B2559] transition-colors cursor-pointer"
                        >
                          <span>{activeProofFaq.proofActionLabel}</span>
                          <ArrowRightHairlineSvg className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Column: All 6 Real FAQ Items (01..06) with Sapphire Highlight Sweep */}
                <div className="lg:col-span-7 space-y-2.5">
                  {FAQS.map((item, idx) => {
                    const isOpen = openFaqIdx === idx;
                    const matchesFilter = faqTopic === 'all' || item.topic === faqTopic;
                    return (
                      <div
                        key={item.num}
                        className={`rounded-2xl border overflow-hidden transition-[border-color,background-color,box-shadow,opacity] duration-200 ${
                          !matchesFilter ? 'opacity-40' : 'opacity-100'
                        } ${
                          isOpen
                            ? 'bg-[#FCFDFF] border-[#9BBBE8] border-l-[3px] border-l-[#12489B] shadow-[0_6px_18px_rgba(11,37,89,0.06)]'
                            : 'bg-white hover:border-[#A8C3EA] border-[#D5E2F6]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (!matchesFilter) {
                              setFaqTopic('all');
                            }
                            setFocusedFaqIdx(idx);
                            setOpenFaqIdx(isOpen ? null : idx);
                          }}
                          aria-expanded={isOpen}
                          className="w-full px-4 sm:px-5 py-3.5 text-left flex items-start sm:items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="flex items-start sm:items-center gap-3 min-w-0">
                            <span className="font-mono text-xs font-semibold text-[#12489B] w-6 shrink-0 pt-0.5 sm:pt-0">
                              {item.num}
                            </span>
                            <span className="text-[13.5px] sm:text-[14.5px] font-semibold text-[#0A162E] leading-snug">
                              {item.q}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`hidden sm:inline-block font-mono text-[10px] font-semibold px-2.5 py-0.5 rounded-full transition-colors ${
                                isOpen
                                  ? 'bg-[#0B2559] text-white'
                                  : 'bg-[#EBF2FE] text-[#12489B]'
                              }`}
                            >
                              {item.tag}
                            </span>

                            <span
                              aria-hidden="true"
                              className={`w-6 h-6 rounded-md border flex items-center justify-center transition-[transform,background-color,border-color,color] duration-200 ${
                                isOpen
                                  ? 'rotate-45 bg-[#EBF2FE] border-[#9BBBE8] text-[#0B2559]'
                                  : 'border-[#D5E2F6] text-[#586882]'
                              }`}
                            >
                              <PlusCrossHairlineSvg className="w-3 h-3" />
                            </span>
                          </div>
                        </button>

                        <div className="faq-collapse" data-open={isOpen ? 'true' : 'false'}>
                          <div className="faq-collapse-inner">
                            <div className="px-4 sm:px-5 pb-4 pt-1 sm:pl-[3.25rem] text-xs sm:text-[13.2px] text-[#4A5B78] leading-[1.65]">
                              <span>{item.leadText}</span>
                              <span className="sapphire-highlight">
                                {item.highlightPhrase}
                              </span>
                              <span>{item.tailText}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 10. CLEAN CLOSING CONCIERGE BAR & HAIRLINE METRICS (#F4F8FE Porcelain Layer) */}
            <section className="py-14 sm:py-20 bg-[#F4F8FE] border-t border-[#D5E2F6]">
              <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
                <div className="rounded-3xl bg-white border border-[#C4D5F0] p-6 sm:p-8 shadow-[0_12px_32px_rgba(11,37,89,0.05)] flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="space-y-2 max-w-xl">
                    <h2 className="text-2xl sm:text-3xl font-medium tracking-[-0.022em] text-[#0A162E]">
                      Hoàn thành bài làm chuẩn{' '}
                      <em className="italic text-[#12489B] hero-em-highlight">
                        High Distinction
                      </em>{' '}
                      ngay hôm nay
                    </h2>
                    <p className="text-xs sm:text-sm text-[#586882] leading-relaxed">
                      Không cần đăng nhập rườm rà · Gửi đề bài trong 60 giây · Nhận báo giá trong 15 phút.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <a
                      href="https://zalo.me/0916045202"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pill-cta-secondary min-h-[44px] px-4 py-2.5 text-xs font-semibold inline-flex items-center gap-2"
                    >
                      <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                      <ConciergeChatSvg className="w-3.5 h-3.5 text-[#12489B]" />
                      <span>Tư vấn trực tiếp Zalo</span>
                    </a>

                    <button
                      type="button"
                      onClick={handleOrderNow}
                      className="pill-cta-primary min-h-[44px] px-5 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Đặt bài ngay · Báo giá 15p</span>
                      <ArrowUpRightHairlineSvg className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Hairline Metrics Strip */}
                <div className="pt-2 grid grid-cols-1 sm:grid-cols-3 gap-6 text-center">
                  <div>
                    <div className="text-2xl sm:text-3xl font-semibold text-[#0B2559] font-mono tabular-nums">
                      5.200+
                    </div>
                    <div className="text-xs text-[#586882] mt-1">
                      Sinh viên Úc, Anh, Mỹ &amp; Việt Nam đồng hành
                    </div>
                  </div>
                  <div>
                    <div className="text-2xl sm:text-3xl font-semibold text-[#0B2559] font-mono tabular-nums">
                      100%
                    </div>
                    <div className="text-xs text-[#586882] mt-1">
                      Bàn giao đúng hạn Deadline cam kết
                    </div>
                  </div>
                  <div>
                    <div className="text-2xl sm:text-3xl font-semibold text-[#0B2559] font-mono tabular-nums">
                      122+
                    </div>
                    <div className="text-xs text-[#586882] mt-1">
                      Bài mẫu điểm HD mở đọc thử tại 25 trường
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {/* 11. GROUNDED DEEP ACADEMIC NAVY FOOTER (#071636 - Inverted BrandLogo) */}
      <footer className="bg-[#071636] text-slate-300 pt-12 pb-22 sm:pb-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-5 space-y-3.5">
              <BrandLogo size="sm" theme="dark" />
              <p className="text-xs sm:text-[13px] text-slate-300/80 max-w-sm leading-[1.65]">
                Hệ thống hỗ trợ học thuật chuẩn Rubric quốc tế, kiểm định Turnitin Non-Repository chính hãng và theo dõi đơn hàng minh bạch 24/7.
              </p>
              <button
                type="button"
                onClick={handleOrderNow}
                className="btn-press inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full bg-[#12489B] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-[0_2px_0_#051230] cursor-pointer"
              >
                <span>Đặt bài ngay</span>
                <ArrowUpRightHairlineSvg className="w-3 h-3" />
              </button>
            </div>

            <div className="md:col-span-2 space-y-2.5 text-xs">
              <div className="font-semibold text-white">Điều hướng</div>
              <div className="flex flex-col items-start gap-2 text-slate-300/80">
                <button
                  type="button"
                  onClick={() =>
                    scrollToHomeSection('ban-thao', openHomePage, activePage === 'home')
                  }
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Khung bản thảo DOI
                </button>
                <button
                  type="button"
                  onClick={() =>
                    scrollToHomeSection('quy-trinh', openHomePage, activePage === 'home')
                  }
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Quy trình 4 bước
                </button>
                <button
                  type="button"
                  onClick={() =>
                    scrollToHomeSection('bao-chung', openHomePage, activePage === 'home')
                  }
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Đội ngũ Thạc sĩ
                </button>
                <button
                  type="button"
                  onClick={() =>
                    scrollToHomeSection('faq', openHomePage, activePage === 'home')
                  }
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Câu hỏi #FAQ
                </button>
              </div>
            </div>

            <div className="md:col-span-2 space-y-2.5 text-xs">
              <div className="font-semibold text-white">Công cụ &amp; Tài liệu</div>
              <div className="flex flex-col items-start gap-2 text-slate-300/80">
                <button
                  type="button"
                  onClick={openSampleLibrary}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Thư viện 122+ Bài mẫu
                </button>
                <button
                  type="button"
                  onClick={() => onSelectClient({ tab: 'lookup' })}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Tra cứu Passcode
                </button>
                <button
                  type="button"
                  onClick={() => onSelectClient({ tab: 'checker' })}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Check AI Miễn phí
                </button>
              </div>
            </div>

            <div className="md:col-span-3 space-y-2.5 text-xs">
              <div className="font-semibold text-white">Chính sách &amp; Hệ thống</div>
              <div className="flex flex-col items-start gap-2 text-slate-300/80">
                <button
                  type="button"
                  onClick={() => setActivePolicyTab('refund')}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Chính sách Hoàn tiền
                </button>
                <button
                  type="button"
                  onClick={() => setActivePolicyTab('privacy')}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Chính sách Bảo mật
                </button>
                <button
                  type="button"
                  onClick={() => setActivePolicyTab('terms')}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Điều khoản Sử dụng
                </button>
                <button
                  type="button"
                  onClick={onSelectAdmin}
                  className="hover:text-[#93C5FD] transition-colors cursor-pointer"
                >
                  Đăng nhập Quản trị viên
                </button>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-[11.5px] text-slate-400">
            <span>
              © {new Date().getFullYear()} AssignTrack Academic Support · Zalo tư vấn 24/7: 0916.045.202
            </span>
            <span>Bảo mật danh tính · Turnitin Non-repository</span>
          </div>
        </div>
      </footer>

      <PolicyModal
        initialTab={activePolicyTab}
        onClose={() => setActivePolicyTab(null)}
      />
    </div>
  );
}
