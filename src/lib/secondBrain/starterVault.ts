import JSZip from 'jszip';
import { buildSecondBrainIndex } from './markdownVaultParser.js';
import type { RawVaultFileInput, SecondBrainIndexSnapshot } from './types';

export const STARTER_OBSIDIAN_VAULT_FILES: ReadonlyArray<RawVaultFileInput> = [
  {
    relativePath: 'README_VAULT.md',
    content: `---
id: vault-readme
title: Hướng dẫn sử dụng Bộ não thứ 2 Học thuật AssignMart
category: moc
doc_types: [vn_thesis, vn_research, vn_report, essay]
languages: [Vietnamese, English, Bilingual]
priority: 3
status: draft
---
# Bộ não thứ 2 Học thuật — AssignMart Obsidian Vault

Cấu trúc 7 thư mục chuẩn:
- \`00_MOCs/\`: Bản đồ tri thức (Maps of Content) nối các môn học và lý thuyết bằng \`[[wikilinks]]\`.
- \`01_Writing_Playbooks/\`: Khung cấu trúc & nguyên tắc lập luận theo từng thể loại bài.
- \`02_Theories_Frameworks/\`: Khung lý thuyết và mô hình học thuật kèm trích dẫn kinh điển.
- \`03_Research_Methods/\`: Phương pháp nghiên cứu định lượng (SPSS, EFA, Hồi quy, PLS-SEM) và định tính.
- \`04_University_Rubrics/\`: Quy chuẩn trình bày, trích dẫn và lưu ý chấm điểm từng trường.
- \`05_Verified_Sources/\`: Kho nguồn học thuật xác thực (chỉ các nguồn trong \`citation_keys\` được phép đưa vào \`[OB*]\`).
- \`06_Distilled_Exemplars/\`: Khung bảng biểu, cấu trúc lập luận đúc kết từ bài điểm cao.
- \`_templates/\`: Mẫu ghi chú Obsidian (tự động bỏ qua khi lập chỉ mục).
`,
  },
  {
    relativePath: '00_MOCs/MOC_Tong_Quan_Bo_Nao_Hoc_Thuat.md',
    content: `---
id: moc-academic-overview
title: Bản đồ Tri thức Học thuật Tổng quan (MOC)
aliases: [Academic MOC, Bản đồ học thuật]
category: moc
doc_types: [vn_thesis, vn_research, vn_report, essay]
languages: [Vietnamese, English, Bilingual]
subjects: [Quản trị kinh doanh, Marketing, Thương mại điện tử, Kinh tế, Logistics]
keywords: [bản đồ tri thức, khung lý thuyết, phương pháp nghiên cứu, luận văn, tiểu luận]
universities: [ALL]
priority: 6
status: active
---
# Bản đồ Tri thức Học thuật

## 1. Playbook theo thể loại bài viết
- Tiểu luận & Khóa luận Việt Nam: [[Playbook_Tieu_Luan_Khoa_Luan_Viet_Nam]]
- Bài luận & Case Study quốc tế chuẩn HD: [[Playbook_International_Essay_Case_Study_HD]]
- Bài Nghiên cứu khoa học định lượng (IMRaD): [[Playbook_NCKH_Dinh_Luong_IMRaD]]

## 2. Khung lý thuyết trọng tâm
- Chấp nhận công nghệ & Fintech: [[Framework_TAM_UTAUT2_Chap_Nhan_Cong_Nghe]]
- Chất lượng dịch vụ & Hài lòng khách hàng: [[Framework_SERVQUAL_Chat_Luong_Dich_Vu]]
- Quản trị chiến lược & Lợi thế cạnh tranh: [[Framework_Quan_Tri_Chien_Luoc_PESTEL_Porter_RBV_SWOT]]
- Marketing & Hành vi người tiêu dùng: [[Framework_Marketing_STP_7Ps_Consumer_Behavior_TPB]]

## 3. Phương pháp nghiên cứu & Quy chuẩn trường
- Định lượng SPSS (Cronbach's Alpha, EFA, Hồi quy): [[Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy]]
- Định tính & Case Study: [[Method_Nghien_Cuu_Dinh_Tinh_Case_Study]]
- Quy chuẩn RMIT, UK/Aus & Đại học Việt Nam: [[Rubric_RMIT_UK_Aus_Va_Dai_Hoc_Viet_Nam]]
- Kho nguồn kinh điển xác thực: [[SourcePack_Seminal_Method_And_Business_Citations]]
- Mẫu bảng kế hoạch hành động SMART/KPI: [[Exemplar_Bang_Ke_Hoach_Hanh_Dong_SMART_KPI_90_Ngay]]
`,
  },
  {
    relativePath: '01_Writing_Playbooks/Playbook_Tieu_Luan_Khoa_Luan_Viet_Nam.md',
    content: `---
id: pb-vn-thesis-essay
title: Playbook Viết Tiểu luận, Báo cáo và Khóa luận Chuẩn Đại học Việt Nam
aliases: [Playbook Luận văn VN, Cấu trúc 3 chương]
category: playbook
doc_types: [vn_thesis, vn_report]
languages: [Vietnamese, Bilingual]
subjects: [Quản trị kinh doanh, Marketing, Tài chính, Nhân sự, Logistics, Kinh tế]
keywords: [tiểu luận, khóa luận, luận văn, cấu trúc 3 chương, thực trạng, nguyên nhân, giải pháp]
universities: [ALL]
priority: 9
status: active
---
Liên kết quy chuẩn trình bày: [[Rubric_RMIT_UK_Aus_Va_Dai_Hoc_Viet_Nam]] và bảng thực thi [[Exemplar_Bang_Ke_Hoach_Hanh_Dong_SMART_KPI_90_Ngay]].

## 1. Kiến trúc 3 Chương đồng bộ Thực trạng — Nguyên nhân — Giải pháp
- **Chương 1 (Cơ sở lý thuyết):** Khái niệm cốt lõi, đặc điểm, vai trò, các nhân tố ảnh hưởng và khung phân tích tổng hợp. Kết thúc bằng một bảng tổng hợp tiêu chí đánh giá sẽ dùng xuyên suốt Chương 2.
- **Chương 2 (Phân tích thực trạng):** Giới thiệu ngắn đơn vị/ngành, phân tích từng tiêu chí đã nêu ở Chương 1 kèm bảng số liệu 3 năm liên tiếp, sau đó đúc kết Thành tựu, Hạn chế và Nguyên nhân gốc rễ (chủ quan vs. khách quan).
- **Chương 3 (Giải pháp & Kiến nghị):** Mỗi nhóm giải pháp phải ánh xạ 1-1 với một Hạn chế và Nguyên nhân ở Chương 2. Không đề xuất chung chung; phải có mục tiêu định lượng, lộ trình và nguồn lực.

## 2. Văn phong học thuật Việt Nam chuẩn mực
- Sử dụng đại từ khách quan ("nghiên cứu chỉ ra", "kết quả phân tích cho thấy", "nhóm tác giả đề xuất"); tránh ngôi thứ nhất thân mật ("mình", "em thấy").
- Không dùng gạch đầu dòng rời rạc thay cho lập luận; mỗi đoạn văn có câu chủ đề, dẫn chứng/số liệu và câu tiểu kết liên kết sang đoạn kế tiếp.
`,
  },
  {
    relativePath: '01_Writing_Playbooks/Playbook_International_Essay_Case_Study_HD.md',
    content: `---
id: pb-intl-essay-hd
title: International HD Academic Essay & Case Study Playbook
aliases: [HD Essay Playbook, PEEL MEAL, Case Study Rubric]
category: playbook
doc_types: [essay]
languages: [English, Bilingual]
subjects: [Business, Management, Marketing, Supply Chain, Finance, HRM, Strategy]
keywords: [essay, case study, critical analysis, PEEL, MEAL, high distinction, HD rubric, command verbs]
universities: [RMIT, ALL]
priority: 9
status: active
---
Cross-references: [[Rubric_RMIT_UK_Aus_Va_Dai_Hoc_Viet_Nam]], [[Framework_Quan_Tri_Chien_Luoc_PESTEL_Porter_RBV_SWOT]], [[Exemplar_Bang_Ke_Hoach_Hanh_Dong_SMART_KPI_90_Ngay]].

## 1. Paragraph Architecture (PEEL / MEAL) & Critical Voice
- Every analytical paragraph follows **Point → Evidence (peer-reviewed citation or case data) → Evaluation/Analysis (why it matters, trade-offs, counter-evidence) → Link** back to the thesis.
- Respect command verbs strictly: *Critically evaluate* requires weighing strengths, limitations, and competing scholarly perspectives—never pure description.
- Avoid bullet-point dumping in essays; synthesize arguments in cohesive academic prose and use structured Markdown tables only for comparative matrices, frameworks, or SMART action plans.

## 2. Fictional vs. Real Case Study Evidence Discipline
- When analyzing a named real-world company, anchor claims in verifiable annual reports, industry databases, or peer-reviewed studies.
- When the brief provides a fictional case scenario, ground operational metrics strictly in the brief's figures and explicitly label any illustrative assumptions as scenario projections rather than fabricated empirical facts.
`,
  },
  {
    relativePath: '01_Writing_Playbooks/Playbook_NCKH_Dinh_Luong_IMRaD.md',
    content: `---
id: pb-nckh-imrad
title: Playbook Nghiên cứu Khoa học Định lượng (IMRaD)
aliases: [NCKH Định lượng, IMRaD Playbook, Bài báo khoa học]
category: playbook
doc_types: [vn_research]
languages: [Vietnamese, English, Bilingual]
subjects: [Kinh tế, Quản trị kinh doanh, Marketing, Thương mại điện tử, Tài chính]
keywords: [nghiên cứu khoa học, NCKH, IMRaD, khoảng trống nghiên cứu, giả thuyết, H1, định lượng]
universities: [ALL]
priority: 9
status: active
---
Liên kết chặt với [[Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy]] và [[SourcePack_Seminal_Method_And_Business_Citations]].

## 1. Cấu trúc IMRaD & Khoảng trống Nghiên cứu (Research Gap)
- **Introduction:** Bối cảnh thực tiễn → Tổng quan nhanh các nghiên cứu trước → Chỉ rõ khoảng trống lý thuyết/bối cảnh (Research Gap) → Mục tiêu và câu hỏi nghiên cứu.
- **Literature Review & Hypotheses:** Trình bày nền tảng lý thuyết (ví dụ TAM/UTAUT2/SERVQUAL/TPB), biện luận cơ chế tác động từng biến độc lập tới biến phụ thuộc bằng tối thiểu 2 nghiên cứu trước rồi mới phát biểu giả thuyết **H1, H2, ..., Hn**.
- **Methodology → Results → Discussion:** Mô tả thang đo Likert 5/7 mức độ, phương pháp chọn mẫu, cỡ mẫu tối thiểu, trình tự kiểm định SPSS và đối chiếu kết quả thực nghiệm với các nghiên cứu tiền nhiệm (giải thích cả giả thuyết bị bác bỏ).
`,
  },
  {
    relativePath: '02_Theories_Frameworks/Framework_TAM_UTAUT2_Chap_Nhan_Cong_Nghe.md',
    content: `---
id: fw-tam-utaut2
title: Mô hình Chấp nhận Công nghệ TAM & UTAUT / UTAUT2
aliases: [TAM, UTAUT, UTAUT2, Technology Acceptance Model]
category: framework
doc_types: [vn_thesis, vn_research, essay, vn_report]
languages: [Vietnamese, English, Bilingual]
subjects: [Thương mại điện tử, Hệ thống thông tin, Marketing, Fintech, Quản trị kinh doanh]
keywords: [chấp nhận công nghệ, ví điện tử, fintech, AI, ứng dụng di động, ý định sử dụng, TAM, UTAUT2]
universities: [ALL]
citation_keys:
  - "Davis, F. D. (1989). Perceived usefulness, perceived ease of use, and user acceptance of information technology. MIS Quarterly, 13(3), 319-340."
  - "Venkatesh, V., Morris, M. G., Davis, G. B., & Davis, F. D. (2003). User acceptance of information technology: Toward a unified view. MIS Quarterly, 27(3), 425-478."
  - "Venkatesh, V., Thong, J. Y., & Xu, X. (2012). Consumer acceptance and use of information technology: Extending the unified theory of acceptance and use of technology. MIS Quarterly, 36(1), 157-178."
priority: 8
status: active
---
Thường kết hợp kiểm định định lượng tại [[Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy]] và [[Playbook_NCKH_Dinh_Luong_IMRaD]].

## 1. Hệ biến cốt lõi của TAM và UTAUT2
- **TAM (Davis, 1989):** Nhận thức sự hữu ích (*Perceived Usefulness — PU*) và Nhận thức tính dễ sử dụng (*Perceived Ease of Use — PEOU*) tác động tới Thái độ và Ý định hành vi (*Behavioral Intention*).
- **UTAUT2 (Venkatesh et al., 2012):** Mở rộng sang bối cảnh người tiêu dùng với 7 nhân tố: Kỳ vọng hiệu quả (*Performance Expectancy*), Kỳ vọng nỗ lực (*Effort Expectancy*), Ảnh hưởng xã hội (*Social Influence*), Điều kiện thuận lợi (*Facilitating Conditions*), Động lực hưởng thụ (*Hedonic Motivation*), Giá trị chi phí (*Price Value*) và Thói quen (*Habit*).

## 2. Hướng dẫn áp dụng & Mở rộng biến trong bài viết
- Khi viết về ví điện tử, ngân hàng số hoặc AI, bổ sung biến mở rộng như *Perceived Risk / Security* (Rủi ro cảm nhận) hoặc *Trust* (Niềm tin) để tạo khoảng trống nghiên cứu thuyết phục.
- Luôn trình bày bảng ma trận thang đo gồm: Tên biến, Mã hóa biến quan sát (3–5 item/biến), và Nguồn kế thừa gốc.
`,
  },
  {
    relativePath: '02_Theories_Frameworks/Framework_SERVQUAL_Chat_Luong_Dich_Vu.md',
    content: `---
id: fw-servqual
title: Mô hình Chất lượng Dịch vụ SERVQUAL (5 Khoảng cách & RATER)
aliases: [SERVQUAL, RATER, 5 Gaps Service Quality]
category: framework
doc_types: [vn_thesis, vn_research, essay, vn_report]
languages: [Vietnamese, English, Bilingual]
subjects: [Marketing, Quản trị dịch vụ, Du lịch - Khách sạn, Logistics, Bán lẻ, Ngân hàng]
keywords: [chất lượng dịch vụ, sự hài lòng khách hàng, lòng trung thành, RATER, bán lẻ, ngân hàng, SERVQUAL]
universities: [ALL]
citation_keys:
  - "Parasuraman, A., Zeithaml, V. A., & Berry, L. L. (1988). SERVQUAL: A multiple-item scale for measuring consumer perceptions of service quality. Journal of Retailing, 64(1), 12-40."
  - "Cronin, J. J., & Taylor, S. A. (1992). Measuring service quality: A reexamination and extension. Journal of Marketing, 56(3), 55-68."
priority: 8
status: active
---
Liên kết trực tiếp với [[Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy]] để kiểm định 5 nhân tố RATER.

## 1. Năm thành phần RATER & So sánh SERVPERF
- **5 chiều kích RATER (Parasuraman et al., 1988):** Độ tin cậy (*Reliability*), Sự phản hồi (*Responsiveness*), Năng lực phục vụ (*Assurance*), Sự đồng cảm (*Empathy*) và Phương tiện hữu hình (*Tangibles*).
- **Phản biện học thuật (Critical Evaluation):** Trong nghiên cứu thực nghiệm, thường đối chiếu SERVQUAL (đo khoảng cách *Perception − Expectation*) với **SERVPERF** (Cronin & Taylor, 1992 — chỉ đo cảm nhận thực tế *Performance*) để lý giải vì sao bảng hỏi chọn thang đo cảm nhận trực tiếp giúp giảm gánh nặng khảo sát.

## 2. Bảng thang đo và Hàm ý Quản trị
- Đề xuất giải pháp ở Chương 3 phải ưu tiên theo hệ số Beta chuẩn hóa từ lớn đến nhỏ: nhân tố nào có hệ số hồi quy cao nhất nhưng điểm trung bình (Mean) hiện tại thấp nhất sẽ là điểm nghẽn ưu tiên khắc phục trước.
`,
  },
  {
    relativePath: '02_Theories_Frameworks/Framework_Quan_Tri_Chien_Luoc_PESTEL_Porter_RBV_SWOT.md',
    content: `---
id: fw-strategic-management
title: Khung Quản trị Chiến lược (PESTEL, Porter's 5 Forces, RBV/VRIO & SWOT-TOWS)
aliases: [PESTEL, Porter 5 Forces, RBV, VRIO, SWOT TOWS]
category: framework
doc_types: [vn_thesis, vn_report, essay]
languages: [Vietnamese, English, Bilingual]
subjects: [Quản trị chiến lược, Quản trị kinh doanh, Kinh doanh quốc tế, Chuỗi cung ứng]
keywords: [chiến lược, lợi thế cạnh tranh, PESTEL, Porter, 5 áp lực cạnh tranh, RBV, VRIO, SWOT, TOWS]
universities: [ALL]
citation_keys:
  - "Porter, M. E. (1980). Competitive Strategy: Techniques for Analyzing Industries and Competitors. Free Press."
  - "Porter, M. E. (1985). Competitive Advantage: Creating and Sustaining Superior Performance. Free Press."
  - "Barney, J. (1991). Firm resources and sustained competitive advantage. Journal of Management, 17(1), 99-120."
priority: 8
status: active
---
Áp dụng cùng [[Playbook_International_Essay_Case_Study_HD]] và [[Exemplar_Bang_Ke_Hoach_Hanh_Dong_SMART_KPI_90_Ngay]].

## 1. Liên kết Phân tích Vĩ mô — Ngành — Nội bộ
- **Outside-In (Môi trường bên ngoài):** Dùng **PESTEL** phân tích 6 lực vĩ mô (chỉ chọn các yếu tố thực sự tác động tới ngành mục tiêu, tránh liệt kê dàn trải) kết hợp **Porter's Five Forces (1980)** đánh giá mức độ hấp dẫn ngành (quyền lực nhà cung cấp, khách hàng, đối thủ mới, sản phẩm thay thế, cạnh tranh nội ngành).
- **Inside-Out (Nội lực doanh nghiệp):** Dùng **RBV / VRIO (Barney, 1991)** kiểm tra nguồn lực nào đạt đủ *Valuable, Rare, Inimitable, Organized* để tạo lợi thế cạnh tranh bền vững.

## 2. Chuyển hóa SWOT sang Ma trận TOWS hành động
- Tuyệt đối không dừng ở bảng liệt kê SWOT 4 ô tĩnh. Phải kéo sang **ma trận TOWS** (SO, WO, ST, WT) để sinh ra các phương án chiến lược cụ thể gắn với mục tiêu KPI ở phần giải pháp.
`,
  },
  {
    relativePath: '02_Theories_Frameworks/Framework_Marketing_STP_7Ps_Consumer_Behavior_TPB.md',
    content: `---
id: fw-marketing-stp-7ps-tpb
title: Khung Marketing (STP, 4Ps/7Ps) & Thuyết Hành vi Hoạch định TPB
aliases: [STP, 4Ps, 7Ps, Marketing Mix, TPB, Theory of Planned Behavior]
category: framework
doc_types: [vn_thesis, vn_research, vn_report, essay]
languages: [Vietnamese, English, Bilingual]
subjects: [Marketing, Truyền thông, Thương mại điện tử, Quản trị thương hiệu]
keywords: [marketing, STP, 4Ps, 7Ps, hành vi người tiêu dùng, ý định mua, TPB, định vị thương hiệu]
universities: [ALL]
citation_keys:
  - "Ajzen, I. (1991). The theory of planned behavior. Organizational Behavior and Human Decision Processes, 50(2), 179-211."
  - "Kotler, P., & Keller, K. L. (2016). Marketing Management (15th ed.). Pearson Education."
priority: 7
status: active
---
Kết hợp cùng [[Framework_SERVQUAL_Chat_Luong_Dich_Vu]] và [[Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy]].

## 1. Chiến lược STP và Marketing Mix 4Ps/7Ps
- Luôn định nghĩa rõ **Segmentation → Targeting → Positioning (STP)** trước khi triển khai 4Ps/7Ps (Kotler & Keller, 2016); mọi quyết định về Product, Price, Place, Promotion (cộng thêm People, Process, Physical Evidence cho ngành dịch vụ) phải nhất quán với định vị mục tiêu.

## 2. Thuyết Hành vi Hoạch định TPB (Ajzen, 1991)
- Ba tiền đề dự báo Ý định hành vi (*Behavioral Intention*): Thái độ (*Attitude*), Chuẩn chủ quan (*Subjective Norms*), và Kiểm soát hành vi cảm nhận (*Perceived Behavioral Control*). Rất hiệu quả cho đề tài tiêu dùng xanh, mua sắm trực tuyến và hành vi khách hàng Gen Z.
`,
  },
  {
    relativePath: '03_Research_Methods/Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy.md',
    content: `---
id: method-spss-quant
title: Quy trình Kiểm định Định lượng trên SPSS (Cronbach's Alpha, EFA, Pearson, Hồi quy bội)
aliases: [SPSS Quantitative Protocol, Cronbach Alpha, EFA, Multiple Regression, VIF]
category: method
doc_types: [vn_thesis, vn_research]
languages: [Vietnamese, English, Bilingual]
subjects: [Phương pháp nghiên cứu, Kinh tế, Quản trị kinh doanh, Marketing, Tài chính]
keywords: [định lượng, SPSS, Cronbach Alpha, EFA, KMO, Bartlett, Pearson, hồi quy bội, VIF, Durbin-Watson, cỡ mẫu]
universities: [ALL]
citation_keys:
  - "Hair, J. F., Black, W. C., Babin, B. J., & Anderson, R. E. (2019). Multivariate Data Analysis (8th ed.). Cengage Learning."
  - "Nunnally, J. C., & Bernstein, I. H. (1994). Psychometric Theory (3rd ed.). McGraw-Hill."
  - "Tabachnick, B. G., & Fidell, L. S. (2013). Using Multivariate Statistics (6th ed.). Pearson."
priority: 9
status: active
---
Được gọi kèm qua wikilink từ [[Framework_SERVQUAL_Chat_Luong_Dich_Vu]] và [[Framework_TAM_UTAUT2_Chap_Nhan_Cong_Nghe]].

## 1. Công thức Cỡ mẫu & Ngưỡng Kiểm định Độ tin cậy — EFA
- **Cỡ mẫu tối thiểu:** Theo Hair et al. (2019), tỷ lệ tối thiểu 5 quan sát trên 1 biến quan sát (tốt hơn là 10:1) cho EFA; với hồi quy bội theo Tabachnick & Fidell (2013), công thức $n \ge 50 + 8m$ (với $m$ là số biến độc lập).
- **Cronbach's Alpha (Nunnally & Bernstein, 1994):** Chấp nhận thang đo khi $\alpha \ge 0.60$ (tốt khi $\ge 0.70$) và hệ số tương quan biến – tổng (*Corrected Item-Total Correlation*) $\ge 0.30$.
- **Phân tích nhân tố khám phá EFA (Hair et al., 2019):** $0.5 \le \text{KMO} \le 1.0$; kiểm định Bartlett có $\text{Sig.} < 0.05$; Eigenvalue $> 1.0$; tổng phương sai trích (*Total Variance Explained*) $\ge 50\%$; hệ số tải nhân tố (*Factor Loading*) $\ge 0.50$.

## 2. Tương quan Pearson & Hồi quy Tuyến tính Bội
- **Tương quan Pearson:** Kiểm tra tuyến tính giữa từng biến độc lập với biến phụ thuộc ($\text{Sig.} < 0.05$) và cảnh báo dấu hiệu đa cộng tuyến nếu tương quan giữa hai biến độc lập quá cao ($r > 0.70$).
- **Hồi quy bội & Dò khuyết tật mô hình:** Báo cáo $R^2$ hiệu chỉnh (*Adjusted R Square*), kiểm định $F$ trong ANOVA ($\text{Sig.} < 0.05$), hệ số phóng đại phương sai $\text{VIF} < 2$ (hoặc $< 10$ theo ngưỡng rộng Hair et al., 2019), chỉ số tự tương quan Durbin-Watson trong khoảng $1.5 - 2.5$, và hệ số hồi quy chuẩn hóa $\beta$ để xếp hạng mức độ tác động.
`,
  },
  {
    relativePath: '03_Research_Methods/Method_Nghien_Cuu_Dinh_Tinh_Case_Study.md',
    content: `---
id: method-qualitative-case
title: Phương pháp Nghiên cứu Định tính, Case Study & Phân tích Chủ đề (Thematic Analysis)
aliases: [Qualitative Research, Case Study Method, Thematic Analysis]
category: method
doc_types: [vn_thesis, vn_research, vn_report, essay]
languages: [Vietnamese, English, Bilingual]
subjects: [Quản trị kinh doanh, Nhân sự, Luật, Giáo dục, Marketing, Chuỗi cung ứng]
keywords: [định tính, phỏng vấn sâu, case study, nghiên cứu tình huống, thematic analysis, mã hóa dữ liệu, triangulation]
universities: [ALL]
citation_keys:
  - "Yin, R. K. (2018). Case Study Research and Applications: Design and Methods (6th ed.). SAGE Publications."
  - "Braun, V., & Clarke, V. (2006). Using thematic analysis in psychology. Qualitative Research in Psychology, 3(2), 77-101."
priority: 7
status: active
---
Phù hợp cho các bài báo cáo thực tập, case study và luận văn định tính theo [[Playbook_International_Essay_Case_Study_HD]].

## 1. Thiết kế Case Study (Yin, 2018) & Tam giác hóa dữ liệu
- Nêu rõ lý do chọn đơn vị nghiên cứu (typical case, critical case hoặc extreme case), đơn vị phân tích (*unit of analysis*), và kết hợp đa nguồn dữ liệu (*data triangulation*: phỏng vấn bán cấu trúc, tài liệu nội bộ, báo cáo công khai) để bảo đảm độ tin cậy (*construct validity*).

## 2. Quy trình 6 bước Phân tích Chủ đề (Braun & Clarke, 2006)
- (1) Làm quen dữ liệu (verbatim transcripts) → (2) Tạo mã mở (*initial codes*) → (3) Gom nhóm thành chủ đề (*themes*) → (4) Rà soát độ nhất quán chủ đề → (5) Đặt tên & định nghĩa chủ đề → (6) Viết báo cáo phân tích gắn với câu hỏi nghiên cứu và lý thuyết nền.
`,
  },
  {
    relativePath: '04_University_Rubrics/Rubric_RMIT_UK_Aus_Va_Dai_Hoc_Viet_Nam.md',
    content: `---
id: uni-rmit-vn-rubrics
title: Quy chuẩn Trích dẫn & Bẫy Chấm điểm (RMIT, UK/Aus, Văn Lang, UEH, NEU, FTU)
aliases: [RMIT Harvard, VLU APA 7th, UEH NEU FTU Rubric]
category: university
doc_types: [essay, vn_thesis, vn_research, vn_report]
languages: [English, Vietnamese, Bilingual]
subjects: [ALL]
keywords: [RMIT, Harvard, Văn Lang, VLU, UEH, NEU, FTU, APA 7th, quy chuẩn trình bày, rubric]
universities: [RMIT, RMIT University, Đại học Văn Lang, VLU, UEH, Đại học Kinh tế TP.HCM, NEU, Đại học Kinh tế Quốc dân, FTU, Ngoại thương, BUV]
priority: 8
status: active
---
Áp dụng song song cùng [[Playbook_Tieu_Luan_Khoa_Luan_Viet_Nam]] và [[Playbook_International_Essay_Case_Study_HD]].

## 1. Quy chuẩn RMIT & Hệ Đại học Anh/Úc (HD Rubric)
- **RMIT Harvard:** Trích dẫn trong bài dạng \`(Author Year)\` hoặc \`(Author Year, p. X)\` không có dấu phẩy giữa tác giả và năm; ưu tiên tạp chí bình duyệt (ABDC/Scopus) trong vòng 5–7 năm gần nhất kết hợp nguồn kinh điển.
- **Bẫy mất điểm HD:** Lạm dụng liệt kê bullet points, thiếu phản biện (chỉ mô tả lý thuyết mà không đánh giá hạn chế), hoặc tách rời phần khuyến nghị khỏi dữ liệu phân tích trước đó.

## 2. Quy chuẩn Đại học Việt Nam (Văn Lang, UEH, NEU, FTU)
- **Hệ thống đánh số mục lục:** 3 cấp chuẩn \`1.\`, \`1.1.\`, \`1.1.1.\` (hoặc \`Chương 1\`, \`1.1\`, \`1.1.1\`); bảng có tiêu đề đặt **trên bảng**, hình/biểu đồ có tên đặt **dưới hình** kèm dòng *Nguồn: ...*.
- **Trích dẫn:** UEH, VLU, NEU và đa số chương trình chất lượng cao áp dụng **APA 7th**; tách rõ danh mục tài liệu Tiếng Việt và Tiếng Anh khi quy định khoa yêu cầu, sắp xếp theo bảng chữ cái.
`,
  },
  {
    relativePath: '05_Verified_Sources/SourcePack_Seminal_Method_And_Business_Citations.md',
    content: `---
id: src-seminal-business-methods
title: Kho Nguồn Học thuật Kinh điển Xác thực (Kinh doanh, Marketing & Phương pháp NCKH)
aliases: [Verified Seminal Sources, Business Citations Pack]
category: source_pack
doc_types: [vn_thesis, vn_research, essay, vn_report]
languages: [English, Vietnamese, Bilingual]
subjects: [Quản trị kinh doanh, Marketing, Phương pháp nghiên cứu, Chiến lược, Chuỗi cung ứng]
keywords: [tài liệu tham khảo, nguồn kinh điển, citation, seminal papers, phương pháp nghiên cứu, marketing, chiến lược]
universities: [ALL]
citation_keys:
  - "Parasuraman, A., Zeithaml, V. A., & Berry, L. L. (1988). SERVQUAL: A multiple-item scale for measuring consumer perceptions of service quality. Journal of Retailing, 64(1), 12-40."
  - "Davis, F. D. (1989). Perceived usefulness, perceived ease of use, and user acceptance of information technology. MIS Quarterly, 13(3), 319-340."
  - "Venkatesh, V., Thong, J. Y., & Xu, X. (2012). Consumer acceptance and use of information technology: Extending the unified theory of acceptance and use of technology. MIS Quarterly, 36(1), 157-178."
  - "Ajzen, I. (1991). The theory of planned behavior. Organizational Behavior and Human Decision Processes, 50(2), 179-211."
  - "Barney, J. (1991). Firm resources and sustained competitive advantage. Journal of Management, 17(1), 99-120."
  - "Porter, M. E. (1985). Competitive Advantage: Creating and Sustaining Superior Performance. Free Press."
  - "Hair, J. F., Black, W. C., Babin, B. J., & Anderson, R. E. (2019). Multivariate Data Analysis (8th ed.). Cengage Learning."
  - "Yin, R. K. (2018). Case Study Research and Applications: Design and Methods (6th ed.). SAGE Publications."
priority: 7
status: active
---
## 1. Quy tắc sử dụng Kho Nguồn Xác thực
- Chỉ chọn lọc các nguồn thực sự tương thích với mô hình và phương pháp của đề tài hiện tại; không chèn toàn bộ danh sách một cách máy móc.
- Khi viết tổng quan tài liệu, kết hợp nguồn kinh điển (*seminal works* ở trên) với các nghiên cứu thực nghiệm cập nhật (2020–2025) để bảo đảm tính thời sự.
`,
  },
  {
    relativePath: '06_Distilled_Exemplars/Exemplar_Bang_Ke_Hoach_Hanh_Dong_SMART_KPI_90_Ngay.md',
    content: `---
id: ex-smart-kpi-action-plan
title: Mẫu Đúc kết Bảng Kế hoạch Hành động SMART, KPI & Quản trị Rủi ro
aliases: [SMART Action Plan Table, KPI Implementation Matrix, Bảng lộ trình giải pháp]
category: exemplar
doc_types: [vn_thesis, vn_report, essay]
languages: [Vietnamese, English, Bilingual]
subjects: [Quản trị kinh doanh, Marketing, Nhân sự, Chuỗi cung ứng, Chiến lược]
keywords: [giải pháp, kiến nghị, kế hoạch hành động, SMART, KPI, lộ trình, rủi ro, implementation plan]
universities: [ALL]
priority: 8
status: active
---
Được dùng cho Chương 3 Giải pháp hoặc mục Recommendations theo [[Playbook_Tieu_Luan_Khoa_Luan_Viet_Nam]] và [[Playbook_International_Essay_Case_Study_HD]].

## 1. Khung Bảng Kế hoạch Thực thi Chuẩn Điểm Cao
Khi trình bày phần Giải pháp / Recommendations, luôn kết thúc bằng một bảng tổng hợp thực thi gồm 6 cột chuẩn:
| Hạng mục giải pháp | Mục tiêu SMART | Đơn vị phụ trách (Owner) | Lộ trình (Timeline) | Chỉ số đo lường (KPI) | Rủi ro & Biện pháp ứng phó |
|---|---|---|---|---|---|
| Ví dụ: Chuẩn hóa quy trình xử lý khiếu nại | Giảm thời gian phản hồi từ 24h xuống < 4h trong 90 ngày | Phòng CSKH & CNTT | Tháng 1–3 | Tỷ lệ giải quyết lần đầu (FCR) >= 85% | Quá tải nhân sự giờ cao điểm -> Áp dụng phân tuyến ticket tự động |

## 2. Nguyên tắc liên kết ngược với phần Phân tích
- Mỗi dòng trong bảng phải trích dẫn rõ đang xử lý hạn chế/nguyên nhân cụ thể nào đã chỉ ra ở phần Thực trạng hoặc Kết quả kiểm định.
`,
  },
  {
    relativePath: '_templates/Template_Khung_Ly_Thuyet.md',
    content: `---
id: fw-ten-mo-hinh
title: Tên mô hình lý thuyết (Tác giả, Năm)
aliases: [Viết tắt, Tên tiếng Anh]
category: framework
doc_types: [vn_thesis, vn_research, essay]
languages: [Vietnamese, English, Bilingual]
subjects: [Chuyên ngành]
keywords: [từ khóa 1, từ khóa 2]
universities: [ALL]
citation_keys:
  - "Author, A. (Year). Title. Journal, Vol(Issue), pp-pp."
priority: 7
status: active
---
Liên kết phương pháp kiểm định: [[Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy]].

## 1. Cấu trúc biến & Cơ chế lý thuyết
- Mô tả ngắn gọn các biến cốt lõi và quan hệ nhân quả.

## 2. Điểm cần phản biện & Bảng thang đo khuyến nghị
- Hạn chế học thuật của mô hình và cách mở rộng trong bối cảnh hiện tại.
`,
  },
  {
    relativePath: '_templates/Template_Phuong_Phap_NCKH.md',
    content: `---
id: method-ten-phuong-phap
title: Tên phương pháp nghiên cứu
aliases: [Method Alias]
category: method
doc_types: [vn_thesis, vn_research]
languages: [Vietnamese, English, Bilingual]
subjects: [Phương pháp nghiên cứu]
keywords: [từ khóa phương pháp]
universities: [ALL]
citation_keys:
  - "Author, A. (Year). Book or Article Title. Publisher."
priority: 8
status: active
---
## 1. Điều kiện áp dụng & Quy trình thực hiện
- Bước 1, Bước 2, Bước 3.

## 2. Ngưỡng tiêu chuẩn đánh giá & Cách diễn giải kết quả
- Các ngưỡng thống kê hoặc tiêu chuẩn kiểm định bắt buộc.
`,
  },
  {
    relativePath: '_templates/Template_Quy_Chuan_Truong.md',
    content: `---
id: uni-ma-truong
title: Quy chuẩn Trình bày & Trích dẫn Trường ...
aliases: [Mã trường]
category: university
doc_types: [vn_thesis, vn_research, vn_report, essay]
languages: [Vietnamese, English]
subjects: [ALL]
keywords: [quy chuẩn, rubric, trích dẫn]
universities: [Tên Trường, Mã Viết Tắt]
priority: 8
status: active
---
## 1. Thể thức trình bày & Trích dẫn bắt buộc
- Font, cỡ chữ, giãn dòng, chuẩn trích dẫn (APA 7th / Harvard / IEEE).

## 2. Các lỗi thường bị trừ điểm tại trường này
- Liệt kê các tiêu chí chấm điểm khắt khe.
`,
  },
];

let cachedStarterSnapshot: SecondBrainIndexSnapshot | null = null;

export function loadBuiltInStarterSecondBrainIndex(): SecondBrainIndexSnapshot {
  if (!cachedStarterSnapshot) {
    cachedStarterSnapshot = buildSecondBrainIndex(
      Array.from(STARTER_OBSIDIAN_VAULT_FILES),
      'AssignMart Starter Vault'
    );
  }
  return cachedStarterSnapshot;
}

export async function buildStarterObsidianVaultZipBlob(): Promise<Blob> {
  const zip = new JSZip();
  for (const file of STARTER_OBSIDIAN_VAULT_FILES) {
    zip.file(file.relativePath, file.content);
  }
  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return new Blob([bytes as BlobPart], { type: 'application/zip' });
}
