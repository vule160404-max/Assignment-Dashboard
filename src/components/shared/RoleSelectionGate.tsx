import type { User } from 'firebase/auth';
import type { UserProfile } from '../../types/domain';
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
  tab?: 'lookup' | 'order' | 'checker' | 'wallet';
  serviceType?: string;
  orderPrefill?: OrderPrefillData;
}

interface RoleSelectionGateProps {
  initialPage?: 'home' | 'samples';
  isAdmin?: boolean;
  currentUser?: User | null;
  userProfile?: UserProfile | null;
  canAccessAdminWorkspace?: boolean;
  onPageChange?: (page: 'home' | 'samples') => void;
  onSelectClient: (options?: ClientPortalLaunchOptions) => void;
  onOpenAuth?: (notice?: string) => void;
  onOpenAccountSettings?: () => void;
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
    tag: 'BÁO GIÁ 15 PHÚT',
    title: 'Gửi đề bài nhận báo giá trọn gói chỉ sau 15 phút',
    desc: 'Chuyên gia đọc kỹ yêu cầu môn học, tư vấn mức điểm phù hợp ngân sách và cam kết không phát sinh chi phí.',
    ctaLabel: 'Nhận báo giá ngay',
    actionType: 'order',
  },
  {
    tag: '100% VIẾT TAY',
    title: 'Thạc sĩ đúng chuyên ngành trực tiếp làm bài · Không dùng AI',
    desc: 'Bài làm lập luận tự nhiên, trích dẫn sách báo khoa học có thật 100% giúp bạn tự tin trước mọi đợt chấm điểm.',
    ctaLabel: 'Xem bài viết mẫu',
    actionType: 'workbench',
  },
  {
    tag: 'CHUẨN TURNITIN',
    title: 'Kiểm tra AI & Đạo văn chuẩn Turnitin trước khi nộp',
    desc: 'Xem trước miễn phí 250 từ ngay trên trình duyệt; đăng nhập tài khoản để tải tệp toàn bài (.docx, .pdf) và xuất 2 báo cáo PDF chuẩn Turnitin.',
    ctaLabel: 'Quét thử 250 từ',
    actionType: 'checker',
  },
  {
    tag: '73 BÀI MẪU',
    title: 'Đọc thử miễn phí 73 bài mẫu điểm cao từ 25 trường Đại học',
    desc: 'Tham khảo cách trình bày và lập luận thực tế của các bài đạt điểm Giỏi & Xuất sắc tại RMIT, Swinburne, Melbourne.',
    ctaLabel: 'Xem kho bài mẫu',
    actionType: 'samples',
  },
  {
    tag: 'AN TOÀN 100%',
    title: 'Bảo mật tuyệt đối thông tin cá nhân & An toàn khi nộp trường',
    desc: 'Không cần lộ tên thật hay tài khoản trường. Tặng kèm báo cáo kiểm tra Turnitin sạch, không bị lưu bài vào hệ thống.',
    ctaLabel: 'Theo dõi đơn hàng',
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
    stepNum: 'BƯỚC 01 · 1 PHÚT',
    title: 'Gửi đề bài & yêu cầu',
    lead: 'Nhanh gọn, không cần đăng ký tài khoản:',
    body: 'Bạn chỉ cần gửi file đề bài và hướng dẫn chấm điểm của môn học, hệ thống cấp ngay một mã riêng để bạn theo dõi tiến độ.',
    artifact: 'Nhận mã theo dõi riêng',
  },
  {
    stepNum: 'BƯỚC 02 · 15 PHÚT',
    title: 'Nhận báo giá trọn gói',
    lead: 'Báo giá rõ ràng ngay từ đầu:',
    body: 'Thạc sĩ đúng chuyên ngành đọc kỹ yêu cầu môn học và gửi mức phí trọn gói cố định, cam kết không phát sinh thêm chi phí.',
    artifact: 'Báo giá cố định · Rõ ràng',
  },
  {
    stepNum: 'BƯỚC 03 · THEO DÕI',
    title: 'Xem trước dàn ý & bản nháp',
    lead: 'Chủ động kiểm tra bài viết từng chặng:',
    body: 'Bạn được duyệt trước dàn ý và xem trước bản thảo ngay trên web để góp ý chỉnh sửa trước khi thanh toán hoàn tất.',
    artifact: 'Xem trước bản thảo trên web',
  },
  {
    stepNum: 'BƯỚC 04 · NHẬN BÀI',
    title: 'Nhận bài sạch AI & đạo văn',
    lead: 'Sẵn sàng nộp bài tự tin 100%:',
    body: 'Bàn giao file Word căn chỉnh chuẩn đẹp kèm báo cáo kiểm tra Turnitin sạch (không bị lưu bài) và hỗ trợ sửa miễn phí theo góp ý giảng viên.',
    artifact: 'File Word + Báo cáo Turnitin sạch',
  },
];

const COMPARISON_ASSIGNTRACK = [
  '100% Thạc sĩ đúng chuyên ngành trực tiếp viết tay · nói không với AI',
  'Nhận đủ các ngành: Kinh tế, Tài chính, Marketing, CNTT, Dữ liệu, Luật, Y sinh',
  'Sách báo tham khảo có thật 100%, bám sát yêu cầu chấm điểm từng môn',
  'Tặng báo cáo Turnitin không lưu bài, AI 0% & sửa bài miễn phí đến khi ưng ý',
];

const MASTER_WRITER_DISCIPLINES = [
  { field: 'Kinh tế & Tài chính', degree: 'Thạc sĩ Tài chính - Kinh tế' },
  { field: 'Quản trị & Marketing', degree: 'Thạc sĩ Quản trị Kinh doanh' },
  { field: 'CNTT & Phân tích dữ liệu', degree: 'Thạc sĩ Khoa học Dữ liệu' },
  { field: 'Luật & Xã hội học', degree: 'Thạc sĩ Luật & Xã hội' },
  { field: 'Kỹ thuật & Y sinh', degree: 'Thạc sĩ Kỹ thuật - Y sinh' },
  { field: 'Giáo dục & Ngôn ngữ', degree: 'Thạc sĩ Giáo dục Quốc tế' },
];

const COMPARISON_GENERIC_AI = [
  'Thường tự bịa tên sách báo, tác giả và đường link không có thật',
  'Câu văn máy móc, ý tứ chung chung · dễ bị giảng viên phát hiện dùng AI',
  'Không bám sát yêu cầu riêng của từng trường hay cách trình bày bảng biểu',
  'Không có người thật đồng hành sửa bài khi giảng viên yêu cầu chỉnh lại',
];

const PACKAGES = [
  {
    name: 'Standard',
    badge: 'Tiết kiệm',
    score: '65% - 74%',
    gradeLabel: 'Mức Đạt - Khá (Pass / Credit)',
    tagline: 'Đúng trọng tâm đề bài, trình bày rõ ràng và tài liệu tham khảo đầy đủ.',
    serviceType: 'Viết mới Assignment / Essay / Report',
    features: [
      'Làm đúng đầy đủ các ý trong yêu cầu đề bài',
      'Trích dẫn tài liệu chuẩn theo quy định của trường',
      'Tặng báo cáo kiểm tra đạo văn & hỗ trợ chỉnh sửa miễn phí',
    ],
    featured: false,
  },
  {
    name: 'Premium',
    badge: 'Được chọn nhiều nhất',
    score: '75% - 84%',
    gradeLabel: 'Mức Giỏi (Distinction)',
    tagline: 'Lập luận sắc bén, phân tích sâu và dẫn chứng thực tế thuyết phục.',
    serviceType: 'Viết mới Assignment / Essay / Report',
    features: [
      'Thạc sĩ chuyên ngành phân tích sâu và lập luận chặt chẽ',
      'Bổ sung bảng biểu, số liệu minh họa & nguồn tài liệu mới nhất',
      'Cam kết Turnitin dưới 10%, AI 0% & sửa miễn phí theo góp ý giảng viên',
    ],
    featured: true,
  },
  {
    name: 'Ultra Premium',
    badge: 'Điểm Xuất sắc · Nhận gấp 24h',
    score: '85%+',
    gradeLabel: 'Mức Xuất sắc (High Distinction)',
    tagline: 'Chuyên gia giàu kinh nghiệm nhất trực tiếp làm bài hoặc xử lý đơn gấp sát giờ nộp.',
    serviceType: 'Luận văn / Dissertation / Khóa luận',
    features: [
      'Ưu tiên chuyên gia đầu ngành hoàn thành chuẩn chỉnh cả đơn gấp',
      'Hỗ trợ chạy số liệu SPSS / R / SmartPLS & giải thích dễ hiểu',
      'Đồng hành 1 kèm 1 xuyên suốt tới khi bạn nộp bài xong xuôi',
    ],
    featured: false,
  },
];

const SERVICES = [
  {
    code: '01',
    icon: ManuscriptEssaySvg,
    title: 'Viết Assignment, Tiểu luận & Báo cáo',
    desc: 'Viết mới hoàn toàn Essay, Report, Case Study bằng tiếng Anh hoặc tiếng Việt theo đúng chuẩn trường.',
    serviceType: 'Viết mới Assignment / Essay / Report',
    tags: ['RMIT · Swinburne · Úc/Anh', 'Đúng chuẩn trích dẫn', 'Tiếng Anh & Tiếng Việt'],
  },
  {
    code: '02',
    icon: MortarboardSvg,
    title: 'Khóa luận Tốt nghiệp & Luận văn Thạc sĩ',
    desc: 'Đồng hành trọn gói từ chọn đề tài, lập đề cương đến hoàn thiện toàn bộ các chương.',
    serviceType: 'Luận văn / Dissertation / Khóa luận',
    tags: ['Đề cương · Trọn gói', 'Đại học & Cao học', 'Căn chỉnh chuẩn đẹp'],
  },
  {
    code: '03',
    icon: QuantChartSvg,
    title: 'Xử lý Số liệu Khảo sát (SPSS · R · SmartPLS)',
    desc: 'Làm sạch bảng hỏi, chạy phân tích thống kê và viết phần nhận xét kết quả dễ hiểu.',
    serviceType: 'Luận văn / Dissertation / Khóa luận',
    tags: ['SPSS · Stata · R', 'SmartPLS', 'Giao kèm file số liệu gốc'],
  },
  {
    code: '04',
    icon: ShieldNonRepoSvg,
    title: 'Sửa bài Giảm AI & Giảm Đạo văn Turnitin',
    desc: 'Viết lại thủ công các đoạn vướng AI hoặc trùng lặp cao thành văn phong tự nhiên, giữ nguyên ý chính.',
    serviceType: 'Giảm tỷ lệ đạo văn & AI (Humanize)',
    tags: ['Đưa AI về 0%', 'Không lưu bài khi quét', 'Nhận xử lý gấp trong ngày'],
  },
];

const FAQ_TOPIC_FILTERS: { key: FaqTopicKey; label: string; count: string }[] = [
  { key: 'all', label: 'Tất cả', count: '6' },
  { key: 'security', label: 'Bảo mật & An toàn', count: '2' },
  { key: 'workflow', label: 'Thời gian & Sửa bài', count: '2' },
  { key: 'academic', label: 'Chất lượng & Bài mẫu', count: '2' },
];

const FAQS: FaqItemData[] = [
  {
    num: '01',
    topic: 'security',
    tag: 'Bảo mật',
    q: 'Thông tin đặt bài của tôi có được giữ kín tuyệt đối không?',
    leadText:
      'Có. Bạn không cần cung cấp tên thật hay mã số sinh viên cho người viết. Mọi trao đổi và nhận bài đều qua ',
    highlightPhrase: 'mã đơn riêng tư bảo mật 100%',
    tailText: ' chỉ một mình bạn nắm giữ.',
    plainAnswer:
      'Có. Bạn không cần cung cấp tên thật hay mã số sinh viên cho người viết. Mọi trao đổi và nhận bài đều qua mã đơn riêng tư bảo mật 100% chỉ một mình bạn nắm giữ.',
    proofBadge: 'ẨN DANH 100%',
    proofTitle: 'Giữ Kín Hoàn Toàn Thông Tin Sinh Viên',
    proofDiagram:
      'Gửi đề bài -> Nhận mã theo dõi riêng -> Hoàn toàn tách biệt tên thật & trường học.',
    proofSummary:
      'Người viết chỉ nhận nội dung đề bài để làm việc, tuyệt đối không biết thông tin cá nhân của bạn.',
    proofRows: [
      { label: 'Họ tên, SĐT & Trường học', value: 'Giữ kín 100%', accent: 'teal' },
      { label: 'Theo dõi & Tải bài làm', value: 'Bằng mã đơn riêng', accent: 'blue' },
      { label: 'Tệp bài làm sau khi xong', value: 'Tự động xóa sau 30 ngày', accent: 'teal' },
    ],
    proofActionLabel: 'Mở trang tra cứu đơn',
    proofActionType: 'lookup',
  },
  {
    num: '02',
    topic: 'security',
    tag: 'An toàn',
    q: 'Kiểm tra Turnitin trước ở đây có sợ bị lưu bài vào hệ thống trường không?',
    leadText: 'Hoàn toàn không. AssignTrack kiểm tra bằng ',
    highlightPhrase: 'chế độ riêng không lưu bài vào kho dữ liệu',
    tailText: ' nên khi bạn nộp bài thật lên trường sẽ mới tinh 100%, không bao giờ bị báo trùng lặp lại.',
    plainAnswer:
      'Hoàn toàn không. AssignTrack kiểm tra bằng chế độ riêng không lưu bài vào kho dữ liệu nên khi bạn nộp bài thật lên trường sẽ mới tinh 100%, không bao giờ bị báo trùng lặp lại.',
    proofBadge: 'KHÔNG LƯU BÀI',
    proofTitle: 'Kiểm Tra Turnitin Sạch · An Toàn Khi Nộp Trường',
    proofDiagram:
      'Kiểm tra bài viết -> Xuất 2 file kết quả PDF -> Xóa ngay bản quét (an toàn 100% khi nộp trường).',
    proofSummary:
      'Khác với các trang quét trôi nổi dễ làm lộ hoặc lưu bài vào kho chung, bài làm tại AssignTrack luôn an toàn tuyệt đối khi nộp thật.',
    proofRows: [
      { label: 'Chế độ kiểm tra Turnitin', value: 'Không lưu vào kho chung', accent: 'teal' },
      { label: 'Khi nộp bài thật lên trường', value: 'An toàn 100%', accent: 'teal' },
      { label: 'Báo cáo gửi kèm bài làm', value: 'Đủ 2 file Đạo văn & AI', accent: 'blue' },
    ],
    proofActionLabel: 'Thử kiểm tra miễn phí',
    proofActionType: 'checker',
  },
  {
    num: '03',
    topic: 'workflow',
    tag: 'Nhanh chóng',
    q: 'Mất bao lâu để nhận báo giá và nhận bài hoàn chỉnh?',
    leadText: 'Sau khi bạn gửi đề bài, chuyên viên sẽ xem kỹ yêu cầu và ',
    highlightPhrase: 'gửi báo giá trọn gói trong 15 phút',
    tailText: '. Thời gian làm bài thông thường từ 3 đến 7 ngày, hoặc nhận làm gấp trong 12h - 24h.',
    plainAnswer:
      'Sau khi bạn gửi đề bài, chuyên viên sẽ xem kỹ yêu cầu và gửi báo giá trọn gói trong 15 phút. Thời gian làm bài thông thường từ 3 đến 7 ngày, hoặc nhận làm gấp trong 12h - 24h.',
    proofBadge: 'BÁO GIÁ 15 PHÚT',
    proofTitle: 'Phản Hồi Nhanh & Cam Kết Đúng Hạn',
    proofDiagram:
      'Gửi đề bài -> Báo giá sau 15 phút -> Xem trước bản thảo -> Nhận bài hoàn chỉnh trước hạn.',
    proofSummary:
      'Dù là bài tập dài ngày hay đơn cần gấp qua đêm sát giờ nộp, chúng tôi luôn chủ động giao sớm để bạn kịp đọc lại.',
    proofRows: [
      { label: 'Xem đề & Báo giá trọn gói', value: 'Trong 15 phút', accent: 'blue' },
      { label: 'Thời gian làm tiêu chuẩn', value: '3 - 7 ngày', accent: 'blue' },
      { label: 'Hỗ trợ đơn cần gấp', value: '12h - 24h đúng hẹn', accent: 'teal' },
    ],
  },
  {
    num: '04',
    topic: 'workflow',
    tag: 'Bảo hành',
    q: 'Nếu giảng viên góp ý hoặc cần sửa thêm thì có mất phí không?',
    leadText: 'Tất cả đơn hàng đều được ',
    highlightPhrase: 'chỉnh sửa miễn phí theo đúng yêu cầu đề bài ban đầu',
    tailText: '. Bạn chỉ cần nhắn nội dung giảng viên góp ý ngay trong trang theo dõi đơn.',
    plainAnswer:
      'Tất cả đơn hàng đều được chỉnh sửa miễn phí theo đúng yêu cầu đề bài ban đầu. Bạn chỉ cần nhắn nội dung giảng viên góp ý ngay trong trang theo dõi đơn.',
    proofBadge: 'SỬA MIỄN PHÍ',
    proofTitle: 'Đồng Hành Chỉnh Sửa Đến Khi Bạn Ưng Ý',
    proofDiagram:
      'Nhận góp ý từ giảng viên -> Gửi yêu cầu trên web -> Thạc sĩ phụ trách sửa lại miễn phí trong ngày.',
    proofSummary:
      'Chúng tôi đồng hành cùng bạn từ lúc lên dàn ý, gửi bản nháp cho đến khi hoàn tất bài nộp cuối cùng.',
    proofRows: [
      { label: 'Chi phí chỉnh sửa theo đề', value: 'Miễn phí 0đ', accent: 'teal' },
      { label: 'Thời gian hỗ trợ bảo hành', value: '7 ngày sau khi giao bài', accent: 'blue' },
      { label: 'Người trực tiếp chỉnh sửa', value: 'Đúng Thạc sĩ đã viết bài', accent: 'blue' },
    ],
  },
  {
    num: '05',
    topic: 'academic',
    tag: 'Nguồn thật',
    q: 'Tài liệu tham khảo trong bài có đảm bảo là sách báo thật 100% không?',
    leadText: 'Chắc chắn 100%. Mọi nguồn trích dẫn đều lấy từ ',
    highlightPhrase: 'tạp chí và sách khoa học uy tín có thật',
    tailText: ' kèm đường dẫn gốc rõ ràng để giảng viên bấm vào kiểm tra bất cứ lúc nào.',
    plainAnswer:
      'Chắc chắn 100%. Mọi nguồn trích dẫn đều lấy từ tạp chí và sách khoa học uy tín có thật kèm đường dẫn gốc rõ ràng để giảng viên bấm vào kiểm tra bất cứ lúc nào.',
    proofBadge: '100% NGUỒN THẬT',
    proofTitle: 'Không Bao Giờ Có Nguồn Ảo Do AI Tự Bịa',
    proofDiagram:
      'Tìm bài báo khoa học thật -> Trích dẫn đúng chuẩn trường -> Đính kèm đường dẫn gốc kiểm tra được ngay.',
    proofSummary:
      'Loại bỏ hoàn toàn nỗi lo bị trừ điểm nặng hoặc kỷ luật vì trích dẫn nguồn giả mạo thường gặp khi dùng ChatGPT.',
    proofRows: [
      { label: 'Nguồn sách & Tạp chí khoa học', value: 'Uy tín · Có thật 100%', accent: 'blue' },
      { label: 'Đường dẫn kiểm tra bài gốc', value: 'Mở xem được ngay', accent: 'teal' },
      { label: 'Tài liệu ảo / Bịa nguồn', value: 'Tuyệt đối 0%', accent: 'teal' },
    ],
  },
  {
    num: '06',
    topic: 'academic',
    tag: '73 Bài mẫu',
    q: 'Tôi có được xem thử bài mẫu hoặc kiểm tra AI Turnitin trước không?',
    leadText: 'Hoàn toàn được. Bạn có thể đọc miễn phí ',
    highlightPhrase: '73 bài mẫu điểm cao từ 25 trường Đại học',
    tailText: ' hoặc quét thử 250 từ trên công cụ Turnitin ngay đầu trang (đăng nhập để quét toàn bài & xuất PDF).',
    plainAnswer:
      'Hoàn toàn được. Bạn có thể đọc miễn phí 73 bài mẫu điểm cao từ 25 trường Đại học hoặc quét thử 250 từ trên công cụ Turnitin ngay đầu trang (đăng nhập để quét toàn bài & xuất PDF).',
    proofBadge: 'XEM THỬ 250 TỪ',
    proofTitle: 'Xem Chất Lượng Thực Tế Trước Khi Quyết Định',
    proofDiagram:
      'Đọc thử 73 bài mẫu thực tế + Quét thử 250 từ Turnitin (Đăng nhập để quét toàn bài & xuất 2 PDF).',
    proofSummary:
      'Bạn dễ dàng tự đánh giá cách hành văn, lập luận của đội ngũ và kiểm tra thử AI/Đạo văn chuẩn Turnitin.',
    proofRows: [
      { label: 'Kho bài mẫu mở công khai', value: '73 bài · 25 trường', accent: 'blue' },
      { label: 'Check Đạo văn & AI Turnitin', value: '250 từ thử · Login quét hết', accent: 'teal' },
      { label: 'Khi đặt làm bài mới', value: 'Viết mới riêng 100%', accent: 'teal' },
    ],
    proofActionLabel: 'Xem kho 73 bài mẫu',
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
  currentUser = null,
  userProfile = null,
  canAccessAdminWorkspace = false,
  onPageChange,
  onSelectClient,
  onOpenAuth,
  onOpenAccountSettings,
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
  const [vaultRepoMode, setVaultRepoMode] = useState<'safe' | 'risk'>('safe');

  const [faqTopic, setFaqTopic] = useState<FaqTopicKey>('all');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(1);
  const [focusedFaqIdx, setFocusedFaqIdx] = useState<number>(1);
  const [activePolicyTab, setActivePolicyTab] = useState<PolicyTabKey | null>(null);
  const [sampleResetNonce, setSampleResetNonce] = useState(0);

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
    setSampleResetNonce((n) => n + 1);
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
        currentUser={currentUser}
        userProfile={userProfile}
        canAccessAdminWorkspace={canAccessAdminWorkspace}
        onSelectFeature={setActiveFeatureIdx}
        onGoHome={openHomePage}
        onOpenOrder={handleOrderNow}
        onOpenLookup={(code) => onSelectClient({ code, tab: 'lookup' })}
        onOpenChecker={() => onSelectClient({ tab: 'checker' })}
        onOpenSamples={openSampleLibrary}
        onOpenAuth={onOpenAuth ? () => onOpenAuth() : undefined}
        onOpenAccountSettings={onOpenAccountSettings}
        onSelectAdmin={onSelectAdmin}
      />

      <main className="flex-1">
        {activePage === 'samples' ? (
          <SampleLibraryView
            isAdmin={isAdmin}
            resetToCatalogNonce={sampleResetNonce}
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
                <div className="hero-reveal max-w-[700px] mx-auto text-center pt-3 pb-7 sm:pt-5 sm:pb-9 space-y-4">
                  <h1 className="font-serif text-[30px] sm:text-[42px] lg:text-[48px] font-medium leading-[1.15] tracking-[-0.028em] text-[#0A162E]">
                    Hỗ trợ assignment
                    <br className="hidden sm:inline" />{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">
                      No AI
                    </em>{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">
                      No Plagiarism
                    </em>
                  </h1>

                  <p className="text-[14px] sm:text-[15.5px] leading-[1.66] text-[#475874] max-w-[560px] mx-auto">
                    100% Thạc sĩ viết tay đúng yêu cầu môn học, xem trước bản thảo mới thanh toán · cam kết đúng hạn, tặng báo cáo Turnitin sạch và sửa bài miễn phí đến khi ưng ý.
                  </p>

                  {/* Sculptural 3D Pill CTAs */}
                  <div className="pt-1.5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={handleOrderNow}
                      className="pill-cta-primary min-h-[44px] px-6 py-2.5 text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <span>Nhận báo giá sau 15 phút</span>
                      <ArrowUpRightHairlineSvg className="w-3.5 h-3.5 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectClient({ tab: 'checker' })}
                      className="pill-cta-secondary min-h-[44px] px-5 py-2.5 text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <span>Kiểm tra AI &amp; Đạo văn chuẩn Turnitin</span>
                    </button>
                  </div>

                  {/* Delicate Academic Laurels */}
                  <div className="pt-1 inline-flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[11.5px] font-semibold text-[#64748B]">
                    <span className="inline-flex items-center gap-1.5">
                      <LaurelBranchLeftSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                      <span>Hỗ trợ 25+ Đại học Quốc tế</span>
                      <LaurelBranchRightSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                    </span>

                    <span className="inline-flex items-center gap-1.5">
                      <LaurelBranchLeftSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                      <span>Xem trước bài làm · Sửa bài miễn phí</span>
                      <LaurelBranchRightSvg className="w-4 h-5 text-[#94A3B8] shrink-0" />
                    </span>
                  </div>
                </div>

                {/* 5-Card Interactive Feature Fan */}
                <div
                  role="region"
                  aria-label="5 quyền lợi cốt lõi của AssignTrack"
                  className="hero-reveal hero-delay-2 max-w-[1120px] mx-auto pt-1 pb-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 items-stretch"
                >
                  {/* Card 0: Stepped Grade Target Selector */}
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
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-2.5 min-h-[224px] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                          activeFeatureIdx === 0
                            ? 'bg-[#12489B] border-[#12489B] text-white'
                            : 'bg-[#F2F6FD] border-[#DCE6F7] text-[#12489B]'
                        }`}
                      >
                        <MortarboardSvg className="w-3.5 h-3.5" />
                      </span>
                      <span
                        className={`text-[12px] font-semibold leading-[1.3] transition-colors ${
                          activeFeatureIdx === 0 ? 'text-[#0B2559]' : 'text-[#334155]'
                        }`}
                      >
                        Chọn mức điểm mong muốn
                      </span>
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E2ECF9] flex flex-col justify-between gap-1.5">
                      <div className="space-y-1">
                        <div className="bg-white/80 border border-[#E2ECF9] rounded-lg px-2.5 py-1 flex items-center justify-between gap-2 text-[10px] text-[#586882]">
                          <span>Đạt chuẩn</span>
                          <span className="font-mono font-semibold text-[#334155] tabular-nums">
                            65+
                          </span>
                        </div>

                        <div className="bg-white border border-[#DCE6F7] rounded-lg px-2.5 py-1 flex items-center justify-between gap-2 text-[10px] font-medium text-[#334155]">
                          <span>Khá - Giỏi (DI)</span>
                          <span className="font-mono font-bold text-[#0B2559] tabular-nums">
                            75+
                          </span>
                        </div>

                        <div className="bg-gradient-to-r from-[#0B2559] to-[#12489B] text-white rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 shadow-[0_4px_12px_rgba(18,72,155,0.2)]">
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold whitespace-nowrap">
                            <HairlineCheckSvg className="w-3 h-3 text-[#93C5FD] shrink-0" />
                            <span>Xuất sắc · HD</span>
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-white/15 font-mono text-[10px] font-bold text-white tabular-nums shrink-0">
                            85+
                          </span>
                        </div>
                      </div>

                      <div className="pt-1 border-t border-[#E2ECF9] flex items-center justify-between text-[9.5px] text-[#586882]">
                        <span>Cam kết đầu ra</span>
                        <span className="font-semibold text-[#12489B]">Báo giá 15p →</span>
                      </div>
                    </div>
                  </button>

                  {/* Card 1: 100% Human Master Writers */}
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
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-2.5 min-h-[224px] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                          activeFeatureIdx === 1
                            ? 'bg-[#12489B] border-[#12489B] text-white'
                            : 'bg-[#F2F6FD] border-[#DCE6F7] text-[#12489B]'
                        }`}
                      >
                        <ScholarNibSvg className="w-3.5 h-3.5" />
                      </span>
                      <span
                        className={`text-[12px] font-semibold leading-[1.3] transition-colors ${
                          activeFeatureIdx === 1 ? 'text-[#0B2559]' : 'text-[#334155]'
                        }`}
                      >
                        100% Thạc sĩ viết từ đầu
                      </span>
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#081533] border border-[#163068] text-[#E2E8F0] flex flex-col justify-between gap-2">
                      <div className="flex items-center gap-2 pb-2 border-b border-white/10">
                        <span className="relative w-7 h-7 rounded-full bg-[#12489B] border border-[#60A5FA]/40 text-[9.5px] font-bold text-white flex items-center justify-center shrink-0">
                          ThS
                          <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#10B981] ring-2 ring-[#081533]" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[10.5px] font-semibold text-white whitespace-nowrap">
                            Thạc sĩ Chuyên ngành
                          </div>
                          <div className="text-[9px] text-[#93C5FD] whitespace-nowrap">
                            100% người thật viết bài
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg bg-white/[0.06] border border-white/10 px-2.5 py-1.5 space-y-1">
                        <div className="text-[9.5px] text-slate-200 leading-snug">
                          Lập luận tự nhiên, bám sát đề bài môn học
                          <span className="inline-block w-[1.5px] h-2.5 bg-[#38BDF8] ml-0.5 align-middle animate-pulse" />
                        </div>
                        <div className="flex items-center gap-1 text-[9px] text-[#6EE7B7] font-medium whitespace-nowrap">
                          <CircleVerifySvg className="w-2.5 h-2.5 shrink-0" />
                          <span>Không dùng AI · Nguồn thật</span>
                        </div>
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
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-2.5 min-h-[224px] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                          activeFeatureIdx === 2
                            ? 'bg-[#12489B] border-[#12489B] text-white'
                            : 'bg-[#F2F6FD] border-[#DCE6F7] text-[#12489B]'
                        }`}
                      >
                        <ManuscriptEssaySvg className="w-3.5 h-3.5" />
                      </span>
                      <span
                        className={`text-[12px] font-semibold leading-[1.3] transition-colors ${
                          activeFeatureIdx === 2 ? 'text-[#0B2559]' : 'text-[#334155]'
                        }`}
                      >
                        Kiểm tra AI Turnitin
                      </span>
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E2ECF9] flex flex-col justify-between gap-2">
                      <div className="bg-white border border-[#DCE6F7] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5">
                        <span className="text-[10px] font-medium text-[#334155] whitespace-nowrap">
                          Tieu_luan.docx
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#E6F6EE] text-[9px] font-semibold text-[#0D8A52] shrink-0 whitespace-nowrap">
                          Đạt chuẩn
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="bg-white border border-[#DCE6F7] rounded-lg px-2 py-1.5 text-center">
                          <div className="font-mono text-xs font-bold text-[#0D8A52] tabular-nums">
                            0%
                          </div>
                          <div className="text-[9px] font-medium text-[#586882]">
                            Dấu vết AI
                          </div>
                        </div>
                        <div className="bg-white border border-[#DCE6F7] rounded-lg px-2 py-1.5 text-center">
                          <div className="font-mono text-xs font-bold text-[#12489B] tabular-nums">
                            4%
                          </div>
                          <div className="text-[9px] font-medium text-[#586882]">
                            Trùng lặp
                          </div>
                        </div>
                      </div>

                      <div className="pt-1 border-t border-[#E2ECF9] flex items-center justify-between text-[9.5px]">
                        <span className="text-[#586882]">250 từ thử · Login PDF</span>
                        <span className="font-semibold text-[#12489B]">Quét thử ngay →</span>
                      </div>
                    </div>
                  </button>

                  {/* Card 3: 73 University Samples */}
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
                    className="fan-card p-3.5 text-left flex flex-col justify-between gap-2.5 min-h-[224px] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                          activeFeatureIdx === 3
                            ? 'bg-[#12489B] border-[#12489B] text-white'
                            : 'bg-[#F2F6FD] border-[#DCE6F7] text-[#12489B]'
                        }`}
                      >
                        <ArchiveLibrarySvg className="w-3.5 h-3.5" />
                      </span>
                      <span
                        className={`text-[12px] font-semibold leading-[1.3] transition-colors ${
                          activeFeatureIdx === 3 ? 'text-[#0B2559]' : 'text-[#334155]'
                        }`}
                      >
                        Xem 73 Bài mẫu điểm cao
                      </span>
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E2ECF9] flex flex-col justify-between gap-1.5">
                      <div className="space-y-1.5">
                        <div className="bg-white border border-[#DCE6F7] rounded-lg px-2.5 py-1.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10.5px] font-bold text-[#0A162E] whitespace-nowrap">
                              ĐH RMIT
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#EBF2FE] text-[9px] font-bold text-[#12489B] whitespace-nowrap shrink-0">
                              35 bài mẫu
                            </span>
                          </div>
                          <div className="text-[9px] text-[#586882]">
                            Kinh tế · Quản trị · Tài chính
                          </div>
                        </div>

                        <div className="bg-white border border-[#DCE6F7] rounded-lg px-2.5 py-1.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10.5px] font-bold text-[#0A162E] whitespace-nowrap">
                              ĐH Úc &amp; Anh
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#E6F6EE] text-[9px] font-bold text-[#0D8A52] whitespace-nowrap shrink-0">
                              HD 85+
                            </span>
                          </div>
                          <div className="text-[9px] text-[#586882]">
                            Melbourne · Swinburne · Deakin
                          </div>
                        </div>
                      </div>

                      <div className="pt-1 border-t border-[#E2ECF9] flex items-center justify-between text-[9.5px]">
                        <span className="text-[#586882]">25 trường ĐH</span>
                        <span className="font-semibold text-[#12489B]">Đọc miễn phí →</span>
                      </div>
                    </div>
                  </button>

                  {/* Card 4: Privacy & Safe Submission */}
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
                    className="fan-card sm:col-span-2 lg:col-span-1 p-3.5 text-left flex flex-col justify-between gap-2.5 min-h-[190px] lg:min-h-[224px] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                          activeFeatureIdx === 4
                            ? 'bg-[#12489B] border-[#12489B] text-white'
                            : 'bg-[#F2F6FD] border-[#DCE6F7] text-[#12489B]'
                        }`}
                      >
                        <ShieldNonRepoSvg className="w-3.5 h-3.5" />
                      </span>
                      <span
                        className={`text-[12px] font-semibold leading-[1.3] transition-colors ${
                          activeFeatureIdx === 4 ? 'text-[#0B2559]' : 'text-[#334155]'
                        }`}
                      >
                        Giữ kín danh tính · Nộp an toàn
                      </span>
                    </div>

                    <div className="flex-1 rounded-xl p-2.5 bg-[#F6F9FF] border border-[#E2ECF9] flex flex-col justify-between gap-1.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
                        <div className="bg-white border border-[#DCE6F7] rounded-lg px-2.5 py-1.5 space-y-0.5">
                          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#0A162E] whitespace-nowrap">
                            <ShieldNonRepoSvg className="w-3 h-3 text-[#12489B] shrink-0" />
                            <span>Ẩn danh thông tin</span>
                          </div>
                          <div className="text-[9px] text-[#586882] pl-[18px]">
                            Không lộ tên &amp; trường học
                          </div>
                        </div>

                        <div className="bg-[#E6F6EE]/85 border border-[#B8E6CE] rounded-lg px-2.5 py-1.5 space-y-0.5">
                          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#0D8A52] whitespace-nowrap">
                            <CircleVerifySvg className="w-3 h-3 shrink-0" />
                            <span>Không bị lưu bài</span>
                          </div>
                          <div className="text-[9px] text-[#0F766E] pl-[18px]">
                            Mới tinh khi nộp trường
                          </div>
                        </div>
                      </div>

                      <div className="pt-1 border-t border-[#E2ECF9] flex items-center justify-between text-[9.5px]">
                        <span className="text-[#586882]">Mã đơn riêng tư</span>
                        <span className="font-semibold text-[#12489B]">Tra cứu đơn →</span>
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
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#12489B]">
                    XEM TRƯỚC CHẤT LƯỢNG BÀI LÀM THỰC TẾ
                  </div>
                  <h2 className="text-xl sm:text-3xl font-medium tracking-[-0.022em] text-[#0A162E]">
                    Bài viết mạch lạc,{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">
                      trích dẫn nguồn thật rõ ràng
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
                  Đồng hành cùng sinh viên tại hơn{' '}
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
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#12489B]">
                      QUY TRÌNH 4 BƯỚC ĐƠN GIẢN · MINH BẠCH
                    </div>
                    <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
                      Từ lúc gửi đề bài đến{' '}
                      <em className="italic text-[#12489B] hero-em-highlight">
                        nhận bài điểm cao
                      </em>
                    </h2>
                  </div>

                  <span className="text-xs font-semibold text-[#12489B]">
                    Nhận báo giá chỉ sau 15 phút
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
                  <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#93C5FD]">
                    <ScholarNibSvg className="w-3.5 h-3.5 text-[#93C5FD]" />
                    <span>CAM KẾT CHẤT LƯỢNG &amp; BẢO MẬT TUYỆT ĐỐI</span>
                  </div>
                  <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-white">
                    100% Thạc sĩ trực tiếp viết ·{' '}
                    <em className="italic text-[#BFDBFE]">an toàn tuyệt đối khi nộp trường</em>
                  </h2>
                  <p className="text-sm sm:text-[15px] text-[#CBD5E1] leading-[1.65]">
                    Mỗi bài làm đều được viết mới hoàn toàn theo đúng yêu cầu môn học, giữ kín thông tin sinh viên và tặng kèm báo cáo kiểm tra Turnitin sạch.
                  </p>
                </div>

                <RevealOnScroll>
                  <div className="space-y-5">
                    {/* Human MSc Writers vs Generic AI Comparison */}
                    <div className="rounded-3xl border border-sky-300/20 bg-white/[0.04] p-2.5 sm:p-3.5 shadow-[0_24px_60px_rgba(3,10,28,0.45)] grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <div className="rounded-2xl bg-white/[0.08] border border-sky-300/30 p-6 sm:p-7 space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <BrandLogo size="sm" theme="dark" />
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6EE7B7]">
                            <CircleVerifySvg className="w-3.5 h-3.5 shrink-0" />
                            <span>100% Thạc sĩ viết tay</span>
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
                            Dùng ChatGPT / AI tự viết
                          </span>
                          <span className="text-xs font-medium text-rose-300/90">
                            Dễ bị phát hiện &amp; trừ điểm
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

                    {/* Clear Student Privacy & Safe Turnitin Cards (Replaces ZERO-ACCOUNT VAULT & TURNITIN SCAN MODE) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <div className="rounded-2xl bg-white/[0.06] border border-sky-300/20 p-5 sm:p-6 flex flex-col justify-between gap-4">
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm sm:text-base font-semibold text-white">
                              Giữ kín hoàn toàn thông tin sinh viên
                            </h3>
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-400/15 border border-emerald-400/30 text-[11px] font-semibold text-[#6EE7B7] shrink-0">
                              Ẩn danh 100%
                            </span>
                          </div>
                          <p className="text-xs sm:text-[13px] text-[#CBD5E1] leading-relaxed">
                            Bạn không cần đăng ký tài khoản hay cho biết tên thật, trường học. Mỗi đơn hàng có một mã riêng để bạn tự xem tiến độ và tải bài bất cứ lúc nào.
                          </p>
                        </div>

                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-white/10">
                          <span className="text-[11.5px] text-[#93C5FD]">
                            Tự động xóa sạch file sau khi hoàn tất
                          </span>
                          <button
                            type="button"
                            onClick={() => onSelectClient({ tab: 'lookup' })}
                            className="btn-press px-3.5 py-1.5 rounded-lg bg-white text-[#071636] text-xs font-semibold cursor-pointer"
                          >
                            Tra cứu đơn hàng
                          </button>
                        </div>
                      </div>

                      <div className="rounded-2xl bg-white/[0.06] border border-sky-300/20 p-5 sm:p-6 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm sm:text-base font-semibold text-white">
                            Kiểm tra Turnitin không lo bị lưu bài
                          </h3>
                          <span className="text-[11px] font-medium text-[#93C5FD] shrink-0">
                            So sánh thực tế
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setVaultRepoMode('safe')}
                            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              vaultRepoMode === 'safe'
                                ? 'bg-white text-[#071636]'
                                : 'bg-[#050E22]/55 text-[#CBD5E1] border border-sky-300/20 hover:text-white'
                            }`}
                          >
                            Tại AssignTrack
                          </button>
                          <button
                            type="button"
                            onClick={() => setVaultRepoMode('risk')}
                            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              vaultRepoMode === 'risk'
                                ? 'bg-white text-[#071636]'
                                : 'bg-[#050E22]/55 text-[#CBD5E1] border border-sky-300/20 hover:text-white'
                            }`}
                          >
                            Nơi quét trôi nổi
                          </button>
                        </div>
                        <div
                          className={`text-xs leading-relaxed px-3.5 py-2.5 rounded-xl bg-[#050E22]/70 border ${
                            vaultRepoMode === 'safe'
                              ? 'text-[#A7F3D0] border-emerald-400/30'
                              : 'text-[#FECACA] border-rose-400/40'
                          }`}
                        >
                          {vaultRepoMode === 'safe'
                            ? 'Kiểm tra bằng chế độ riêng không lưu bài: Xuất đủ 2 báo cáo Đạo văn & AI sạch -> Khi bạn nộp bài thật lên trường sẽ mới tinh 100%.'
                            : 'Cảnh báo nơi quét giá rẻ trôi nổi: Tự động lưu bài của bạn vào kho chung -> Đến lúc nộp bài thật lên trường sẽ bị báo đạo văn 98 - 100%.'}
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
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#12489B]">
                    CÁC GÓI HỖ TRỢ LÀM BÀI
                  </div>
                  <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
                    Chọn mức điểm phù hợp{' '}
                    <em className="italic text-[#12489B] hero-em-highlight">
                      mục tiêu của bạn
                    </em>
                  </h2>
                  <p className="text-sm text-[#586882] leading-[1.6]">
                    Mọi gói đều cam kết giao đúng hẹn, giữ kín thông tin và tặng kèm báo cáo kiểm tra Turnitin sạch.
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
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#12489B]">
                      GIẢI ĐÁP THẮC MẮC THƯỜNG GẶP
                    </div>
                    <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
                      Câu hỏi thường gặp &amp;{' '}
                      <em className="italic text-[#12489B] hero-em-highlight">
                        cam kết thực tế
                      </em>
                    </h2>
                    <p className="text-xs sm:text-[13.5px] text-[#586882] leading-[1.6]">
                      Bấm vào từng câu hỏi bên phải để xem chi tiết cách AssignTrack bảo vệ quyền lợi và điểm số cho bạn.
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
                      73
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
                Dịch vụ hỗ trợ viết Assignment, Tiểu luận &amp; Luận văn chuẩn Đại học Quốc tế · 100% Thạc sĩ viết tay, bảo mật thông tin và kiểm tra Turnitin sạch.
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
                  Xem bản thảo mẫu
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
                  Câu hỏi thường gặp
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
                  Thư viện 73 Bài mẫu
                </button>
                <button
                  type="button"
                  onClick={() => onSelectClient({ tab: 'lookup' })}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Tra cứu đơn hàng
                </button>
                <button
                  type="button"
                  onClick={() => onSelectClient({ tab: 'checker' })}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Check AI Turnitin (10k)
                </button>
                <button
                  type="button"
                  onClick={() => onSelectClient({ tab: 'wallet' })}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Ví dịch vụ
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
            <span>Bảo mật danh tính · Cam kết No AI &amp; No Plagiarism</span>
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
