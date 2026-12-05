# AssignTrack — Living Architecture & Product Context Handbook

> **Mục đích:** Tài liệu tham chiếu chuẩn xác duy nhất (Single Source of Truth) đóng gói toàn bộ quy trình nghiệp vụ, quyết định thiết kế, bảng màu thương hiệu, cấu trúc hạ tầng và các bẫy kỹ thuật của **AssignTrack**. Mọi phiên làm việc mới (kể cả workflow Spec Kit hoặc Elephant-Goldfish Model) phải đọc và tuân thủ tài liệu này trước khi sửa mã nguồn.
>
> **Cập nhật lần cuối:** 2026-12-05 (Hợp nhất 4 nhánh: Bảo mật RS256 Serverless & Security Headers, Cổng Khách Passcode GMT+7 & Đính kèm Revision, Cổng Admin QA Gate & Đối soát Pay Personal, Integrity Checker PDF + Data Lab EFA).

---

## 1. Tổng quan sản phẩm & Quy tắc nghiệp vụ

### 1.1. Hai cổng truy cập & Phân quyền (RBAC)
- **Role Gate (`src/components/shared/RoleSelectionGate.tsx`)** và **Root Router (`src/App.tsx`)**:
  - Hỗ trợ 2 cổng chính: **Khách hàng (`client`)** và **Quản trị / Nhân sự (`admin`)**.
  - Lưu trạng thái chuyển tab/cổng qua `F5` (reload persistence) bằng URL query (`?portal=`, `?tab=`, `?code=`) kết hợp `localStorage` (`assigntrack_portal_mode_v1` trong `App.tsx`, tab admin trong `AdminPortalView.tsx`, session & tab đang mở trong `AiWriterStudioView.tsx`).
  - Vai trò trong Firestore `users/{uid}`: `owner`, `admin`, `staff`, `client`.
  - Chủ hệ thống bootstrap mặc định (`isBootstrappedOwner()` trong `firestore.rules`): `vule160404@gmail.com`.
  - Mọi thao tác Admin/Staff đều yêu cầu Firebase Auth đã xác thực email (`email_verified === true`).

### 1.2. Cổng Khách hàng (`ClientPortalView.tsx` + `ClientIntentHubView.tsx` + `ClientLandingSections.tsx`)
- **Cổng đăng nhập bắt buộc (Mandatory Client Auth Gate):**
  - Khách hàng **BẮT BUỘC đăng nhập / đăng ký tài khoản** trước khi truy cập BẤT KỲ tính năng nào (kể cả tra cứu tiến độ đơn hàng, link `?code=`, tab Check Đạo văn & AI, hay nhắn tin/yêu cầu sửa bài).
  - Giao diện chặn tải trước toàn bộ tab và không subscribe Firestore khi `!user`; ở tầng backend `firestore.rules`, mọi quyền `get`/`list`/`create` trên `trackingPortals/{orderCode}` cùng subcollections `messages` và `revisions` đều yêu cầu `isSignedIn()` (không ép `isVerifiedEmail()` để tài khoản khách vừa đăng ký dùng được ngay).
  - Sau khi đăng nhập xong, khách mặc định vào trang **`"Bạn muốn làm gì?"`** (`homeTab = 'hub'` — trừ trường hợp mở sẵn link `?code=` thì mở thẳng đơn đó).
- **Trang lựa chọn `"Bạn muốn làm gì?"` (`ClientIntentHubView.tsx` — Mặc định sau khi đăng nhập):**
  - Hiển thị lời chào theo tên khách + tiêu đề **"Bạn muốn làm gì?"** + 3 thẻ dịch vụ chính:
    1. **Nhận tư vấn hỗ trợ làm luận văn - báo cáo** (`Chỉ từ 299K`) — Nút **`Nhận tư vấn qua Zalo`** → `https://zalo.me/0916045202`.
    2. **Kiểm tra tiến độ bài làm** *(Đối với khách đã tạo đơn thành công)* (thẻ trung tâm nổi bật, hiển thị số đơn đã lưu) — Nút **`Kiểm tra tiến độ ngay`** → mở tab tra cứu mã đơn (`lookup`).
    3. **Nhận tư vấn hỗ trợ giảm tỉ lệ đạo văn - AI** (`Báo giá theo số trang`) — Nút **`Nhận tư vấn qua Zalo`** → `https://zalo.me/0916045202`.
  - Hàng dưới cùng gồm thanh truy cập nhanh **Check Đạo văn & AI sơ bộ (`Free`)** và dải 4 chỉ số uy tín (`Top 2 Việt Nam` · `5.202+` · `100%` · `70%`).
- **Thanh điều hướng Header khi đã đăng nhập (3 vùng cố định, không lặp lại thanh tab trong thân trang):**
  - **Trái:** `<BrandLogo />` bấm quay về trang `"Bạn muốn làm gì?"` (`hub`).
  - **Giữa (Desktop `md+` & mobile bar):** 1 pill chuyển đổi 3 mục: `Trang chủ` (`hub`), `Tra cứu tiến độ` (`lookup`) và `Check Đạo văn & AI` (`checker`).
  - **Phải:** Cụm tài khoản hợp nhất (Avatar + tên hiển thị bấm mở trang tài khoản `auth` + nút đăng xuất) và nút phụ `Quản trị`.
- **Tab Tra cứu đơn hàng (`lookup` — Bento 1 màn hình desktop `max-w-6xl`):**
  - **Hàng 1:** Ô nhập mã đơn + nút **Xem tiến độ** (trái) đặt ngang hàng với `<ClientValuePropCard />` (phải).
  - **Hàng 2 & 3:** `<ClientLandingSections />` hiển thị dải 4 chỉ số + 3 thẻ dịch vụ (`299K`, `Free`, `Báo giá theo số trang`).
- **Chi tiết đơn hàng (khi tra cứu mã hợp lệ):**
  - Đọc từ collection `trackingPortals/{orderCode}` (`allow get: if isSignedIn() && isValidOrderCode(orderCode)`, `allow list: if false` trong `firestore.rules`, không chứa PII).
  - Khóa tải các tệp gắn cờ `isPaymentLocked` cho tới khi `paymentStatus === 'fully_paid'`; trình xem PDF chỉ mở trang `1..2` (mờ trang `3+`), riêng báo cáo `turnitin` mở đến `turnitinScorePage + 2`.
  - Hỗ trợ QR thanh toán (`PaymentQrCard.tsx`), chat 48 giờ tự hủy (`OrderChatPanel.tsx`), và gửi yêu cầu sửa bài (`revisions`).

### 1.3. Trang Check Đạo văn & Nhận diện AI (`ClientIntegrityCheckerView.tsx` + `documentExtractor.ts`)
- **Quy tắc nhập liệu nghiêm ngặt:** **Chỉ chấp nhận tải tệp, kéo thả hoặc dán tệp (`Ctrl + V`)** định dạng `.pdf`, `.docx`, `.txt`, `.md` (tối đa 150.000 ký tự). Không mở ô nhập tiêu đề/văn bản thủ công và không có nút bài mẫu.
- **Nhận diện tham khảo & trích dẫn chuẩn học thuật:** Hỗ trợ tiêu đề tài liệu tham khảo đánh số (`6. References`, `5.1 Tài liệu tham khảo`, `Danh mục tài liệu tham khảo`), tự động ngắt ở `Appendix` / `Phụ lục`, nhận diện cụm tài liệu tham khảo cuối bài không tiêu đề, và bảo toàn trích dẫn nhiều câu cũng như nháy đơn `'...'` (`>= 8` từ) chuẩn Harvard Anh/Úc.
- **Thẻ Chẩn Đoán & Đấu nối Đặt bài nhanh:** Sau khi quét, hiển thị Thẻ Chẩn Đoán cho phép sao chép kết quả gửi Zalo `0916045202` hoặc bấm mở ngay biểu mẫu đặt bài nhanh (`onOpenQuickOrder`) điền sẵn `serviceType`, `topic`, `wordCount` và tóm tắt chẩn đoán.
- **Thông báo bắt buộc & liên kết Admin:**
  - Luôn hiển thị cảnh báo nổi bật: kết quả **chỉ mang tính chất tham khảo** (có độ sai lệch so với Turnitin bản quyền của trường).
  - Dòng mô tả dưới tiêu đề ghi rõ: `Lưu ý đây không phải là check Turnitin. Nếu bạn cần check Turnitin vui lòng liên hệ Admin` kèm nút **`tại đây`** trỏ tới `https://zalo.me/0916045202`.
- **Nguồn đối chiếu, Giới hạn Tốc độ & Fallback:**
  - Gọi endpoint `/api/check/analyze` (`api/check/analyze.ts`, giới hạn body `512KB` và rate limit `10 lượt / 10 phút / IP`) truy vấn **Crossref**, **OpenAlex**, **Wikipedia** (`mailto=support@assigntrack.app`) kết hợp phân tích AI forensics theo từng câu.
  - Có cơ chế **browser-side fallback** trực tiếp trên trình duyệt trong `src/lib/integrityCheckerClient.ts` nếu API server bận.

### 1.4. Vận hành Quản trị, QA Gate & CTV (`AdminPortalView.tsx` + `OrderWorkspaceModal.tsx` + `BankSettingsView.tsx`)
- **Hàng rào QA Gate cho CTV (`AttachmentItem.qaStatus`):** Mọi tệp bài làm (`draft`, `final`, `turnitin`) do CTV tải lên mặc định mang trạng thái `pending_qa` và ẩn khỏi `trackingPortals/{orderCode}` cho tới khi Admin bấm duyệt (`approved`); nếu chưa đạt, Admin gắn `rejected` để CTV nộp lại.
- **Cô lập PII & Hạn nộp nội bộ (`internalDeadlineAt`):** Ghi chú `orders.internalNotes` không lưu thông tin liên hệ cá nhân của khách; đơn hàng hỗ trợ `internalDeadlineAt` (hạn nộp nội bộ cho CTV sớm hơn `deadlineAt` của khách) kèm cảnh báo quá tải và thẻ thu nhập Staff cùng nút `Quyết toán tất cả` (`batchSettleStaffPayouts`).
- **Đối soát Pay Personal & Giao dịch lệch mã (`unmatchedTransactions`):** Webhook `/api/payments/pay-personal-webhook` tự động đối soát tiền cọc/thanh toán đủ; các khoản chuyển khoản thiếu hoặc sai mã đơn được lưu vào mảng `unmatchedTransactions` (tối đa 50 bản ghi) trong `_pay-personal-ledger.json` kèm cảnh báo Telegram tức thời cho Admin.
- **Cổng Khách Passcode & Tiện ích CRO:** Sinh mã phiếu `REQ-YYYY-XXXXXX` bằng CSPRNG (`crypto.getRandomValues`), mã mời nhân sự 60-bit (`TEAM-XXXXXX-XXXXXX`), hiển thị quy đổi múi giờ Việt Nam (`GMT+7`), cảnh báo trình duyệt nhúng Zalo/Messenger WebView, hỗ trợ tra cứu lại mã đơn quên và đính kèm tối đa 3 tệp trong yêu cầu sửa bài (`revisions`).

---

## 2. Nhận diện thương hiệu & Hệ thống thiết kế (Design System)

### 2.1. Tài nguyên Logo (`public/favicon.svg`, `public/assets/` & `BrandLogo.tsx`)
- `public/favicon.svg` & `public/assets/assigntrack-icon.svg` + `assigntrack-icon-on-dark.svg` — Biểu trưng vector `Scholar Nib & Star A` chính thức.
- `public/assets/assigntrack-logo.png` & `public/assets/assigntrack-favicon.png` (`1024×1024` PNG sắc nét).
- `public/assets/assigntrack-og.png` (`1200x630` PNG chuẩn Open Graph cho `og:image` và `twitter:image` khi chia sẻ link).
- `<BrandLogo />` hiển thị huy hiệu `Scholar Nib & Star A` kèm wordmark `Newsreader` **Assign***Track* (`text-[#0A162E]` + *`text-[#12489B]`* trên nền sáng; bản đảo màu `text-[#FFFFFF]` + *`text-[#93C5FD]`* trên nền `#071636` tối).

### 2.2. Bảng màu chính thức (Oxford Sapphire & Brilliant Airy)
| Vai trò | Mã màu / Token Tailwind | Ghi chú sử dụng |
| :--- | :--- | :--- |
| **Deep Academic Navy** | `#0B2559` (khối tương phản 10% `#071636`, đáy nút `#051230`) | Nền khối Cam kết cốt lõi, Footer `#071636`, nút chính `.pill-cta-primary` |
| **Royal Academic Blue (Primary)** | `#12489B` (sáng trên nền tối `#93C5FD`, highlight `#D6E6FF`) | Màu chủ đạo nút CTA, link DOI, vệt bút highlight `#D6E6FF`, vạch lề trái |
| **Porcelain & Airy Surfaces** | `#FFFFFF` / `#F8FAFF` / `#F4F8FE` / `#EBF2FE` | Bề mặt phân lớp sáng thoáng, Floating Capsule Header kính mờ `blur(14px)` |
| **Whisper-Quiet Verification** | `#0F766E` (chữ mảnh + icon SVG nét mảnh `1.25px - 1.5px`) | Xác thực `DOI Checked` / `Rubric Aligned` tinh tế, không đóng hộp pill màu thô |
| **Semantic Status Colors** | `emerald-*` / `#16A34A` (đạt/đã thanh toán), `amber-*` (cảnh báo), `rose-*` / `#DC2626` (lỗi/trùng nguồn cao) | Không trộn lẫn ý nghĩa trạng thái |

> **Cấm tái sử dụng bảng màu tím/indigo cũ (`#4338CA`, `#3730A3`, `#4F46E5`, `#6366F1`, `#EEF2FF`, `#F5F3FF`, `indigo-*`).**
> **Ngoại lệ ngữ nghĩa duy nhất được giữ lại:** 3 class `violet-*` đánh dấu câu pha trộn AI trong `ClientIntegrityCheckerView.tsx` (huy hiệu `mixed`, chú giải `Pha trộn (38-64%)`, tô sáng câu trong bài) cùng `#7C3AED` / `#ede9fe` trong báo cáo in HTML (`src/lib/integrityCheckerClient.ts`) để phân biệt trực quan với highlight đỏ (`rose`) và vàng (`amber`).

### 2.3. Typography & Motion (`index.html`, `src/index.css`)
- **Fonts:** Headings & Editorial Manuscript `Newsreader`, UI & Tiếng Việt `Be Vietnam Pro`, Code/Mã đơn/DOI/Tiền tệ `JetBrains Mono` kết hợp `.tabular-nums`.
- **Floating Capsule & Hero Surfaces:** `.capsule-glass` (`blur(14px)`), `.pill-cta-primary` & `.pill-cta-secondary` (nút viên thuốc đáy vật lý lún lò xo), `.fan-card` (5 thẻ xòe quạt nghiêng nhẹ đồng bộ thanh tiêu điểm), khung MacBook `BUSM2570` gõ tay trên lớp nháp mờ `#CBD5E1` với con trỏ mảnh `.ink-caret` (`1.5px`), và `.concierge-pill` gọn lịch sự góc phải dưới (gỡ bỏ hoàn toàn popup FOMO ảo).
- **Motion Classes:** `.btn-press` (`scale(0.97)` on `:active`), `.card-interactive`, `.surface-enter`, `.popover-enter`, `.tab-panel-enter`, `.progress-fill` (`scaleX`), tôn trọng `prefers-reduced-motion: reduce`.
- **Quy tắc cứng:** Tuyệt đối không dùng `transition: all` / `transition-all`, `scale(0)`, dấu gạch ngang dài AI (`—` / `–`) hay ngoặc kép cong (`“”`) trên giao diện công khai.

---

## 3. Hạ tầng, Lưu trữ & Phân tách dữ liệu

### 3.1. Git, Vercel Hosting & HTTP Security Headers (`vercel.json`)
- **GitHub Repository:** `https://github.com/vule160404-max/Assignment-Dashboard.git` (nhánh `main` tự động deploy lên Vercel).
- **Serverless Self-Contained & Xác thực RS256:**
  - `server.ts` / `server/createApp.ts` chạy Express cổng `3000` (local dev) và `/api/server` trên Vercel.
  - Mọi endpoint trong `api/**/*.ts` (`api/ai/generate.ts`, `api/ai/keys.ts`, `api/ai/keys/status.ts`, `api/ai/perplexity/agent.ts`, `api/ai/perplexity/models.ts`, `api/auth/session-verify.ts`, `api/notifications/telegram/[action].ts`, `api/cron/ops-alerts.ts`, `api/check/analyze.ts`) giữ trạng thái tự chứa 100%, xác minh chữ ký JWT RS256 với chứng chỉ X.509 của Google SecureToken kết hợp đối chiếu Firestore RBAC.
  - Kho khóa `/api/ai/keys` chỉ cho phép Admin (`owner | admin`), không dùng chuỗi fallback cứng cho `VAULT_SECRET`, không trả `vaultSeal` ra JSON, khóa cứng danh sách trắng HTTPS `ALLOWED_PROVIDER_HOSTS` chống SSRF và truyền khóa Gemini qua header `x-goog-api-key`.
  - Cron `/api/cron/ops-alerts` (bảo vệ bằng `CRON_SECRET` hoặc Admin Bearer Token) quét phiếu `orderInquiries` `new` quá 15 phút và đơn `active` chạm mốc `<12h` / `<6h` để nhắc Telegram.
- **HTTP Security Headers:** `vercel.json` áp dụng `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` và `Content-Security-Policy-Report-Only`. Extension `extension/hix-bridge` (`1.3.1`) chỉ cấp quyền đúng tên miền dự án và kiểm tra chặt `sender.url`.

### 3.2. Firebase & Cloud Firestore (`firebase-applet-config.json`, `firebase.json`, `firestore.rules`)
- **Firebase Project ID:** `gen-lang-client-0888688386`.
- **Target Firestore Database (KHÓA CỨNG):** **`ai-studio-39ecaf2f-943a-4559-8128-4524e07fb377`** (chế độ Enterprise / Native).
- **Cảnh báo hạ tầng:** Cùng Google Project có database khác (`ai-studio-nordicsound-...`). **KHÔNG BAO GIỜ** deploy hoặc ghi dữ liệu sang database khác ngoài `ai-studio-39ecaf2f-943a-4559-8128-4524e07fb377` đã khai báo trong `firebase.json` và `firebase-applet-config.json`.
- **Các Collection trong Firestore:**
  - `orders/{orderId}`, `clients/{clientId}`, `users/{uid}`, `teamInvites/{inviteCode}`, `admins/{uid}`
  - `trackingPortals/{orderCode}` + subcollections `messages/{msgId}` (hết hạn sau 48h) & `revisions/{reqId}`
  - `settings/{settingId}`:
    - `bankConfig`, `notifications`, `aiWriterSettings` & `aiWriterSkills`: chỉ `isAdmin()` có quyền tạo/cập nhật/xóa; riêng `aiWriterSettings` và `aiWriterSkills` cho phép `isTeamMember()` đọc (`get`) để CTV kế thừa cấu hình chuẩn.
  - `aiWriterSessions/{sessionId}`: `isAdmin()` hoặc `isActiveStaff()` sở hữu `updatedByUid` đọc/tạo/cập nhật/xóa các tab bài viết AI Writer.
  - `trackingPortals/{orderCode}/messages/{msgId}`: kiểm tra cứng `resource.data.expiresAtMs > request.time.toMillis()` ngay trong `firestore.rules`.
- **Quy trình sửa `firestore.rules`:** Luôn ủy quyền cho subagent `firestore-rules-author`, kiểm tra bằng `eslint firestore.rules`, và deploy bằng:
  `npx -y firebase-tools@latest deploy --only firestore:rules --project gen-lang-client-0888688386`

### 3.3. Cloudflare R2 (`server/createApp.ts`)
Cloudflare R2 lưu các **tệp nhị phân nặng và metadata gắn với file**:
1. **Tệp đính kèm & ảnh QR thanh toán:** `files/{storedName}` (upload qua server hoặc presigned URL trực tiếp cho file `> 4 MB`).
2. **Metadata phân quyền & khóa tải tệp:** `meta/{fileId}.json`.
3. **Cấu hình thông báo Telegram phía server:** `meta/_notification-prefs.json`.
*(Local dev tự động fallback về thư mục đĩa cục bộ khi chưa cấu hình biến môi trường R2.)*

---

## 4. Bản đồ Module chính trong Codebase

- **App & Auth:** `src/App.tsx`, `src/lib/firebase.ts`, `src/types/domain.ts`, `src/lib/utils.ts`
- **Services (Firestore + API):** `src/services/firestoreService.ts`, `ordersService.ts`, `teamService.ts`, `crmSettingsService.ts`, `apiClient.ts`, `writerSyncService.ts`
- **Client Portal:** `src/components/client/ClientPortalView.tsx`, `ClientIntentHubView.tsx`, `ClientLandingSections.tsx`, `ClientIntegrityCheckerView.tsx`, `PaymentQrCard.tsx`, `src/lib/integrityCheckerClient.ts`
- **Admin Portal & CRM:** `src/components/admin/AdminPortalView.tsx`, `AdminAuthGate.tsx`, `OrderWorkspaceModal.tsx`, `ClientsCrmView.tsx`, `CalendarView.tsx`, `RevenueDashboardView.tsx`, `TeamManagementView.tsx`, `BankSettingsView.tsx`
- **AI Writer Studio:** `src/components/admin/AiWriterStudioView.tsx`, `src/components/admin/writer/*`, `src/lib/aiWriterClient.ts`, `src/lib/docxBuilder.ts`
  - Hỗ trợ đa tab viết song song nhiều bài, ưu tiên Perplexity Academic + các AI Provider khác (Gemini, OpenAI, Claude, Custom OpenAI/NVIDIA NIM).
  - Skill tích hợp `skill_citation_mastery` ép AI chỉ trích dẫn nguồn học thuật thực sự xuất hiện trong bài ở mục References (không trích dẫn Rubric/đề bài), và `skill_toc_hierarchy` chuẩn hóa hệ thống tiêu đề đa cấp (`H1` / `H2` / `H3`: `1.`, `1.1`, `1.2`...).
  - Hỗ trợ **Mục lục tự động chuẩn luận văn (Table of Contents)**: nút bật/tắt `Mục lục` trên `WriterWordRibbon`, hiển thị mục lục tương tác kèm chấm dẫn (dot leader) & số trang ước tính trên trang A4 (`WriterPaperCanvas`), và xuất `.docx` kèm trường OpenXML `<w:sdt>` (`TOC \o "1-3" \h \z \u`), `<w:outlineLvl>` cho `Heading1..3`, số trang footer và `<w:updateFields w:val="true"/>` trong `word/settings.xml`.
  - `writerSyncService.ts` đồng bộ thời gian thực qua Firestore (`aiWriterSettings`, `aiWriterSkills`, `aiWriterSessions`) kèm Smart Merge lần đầu (gộp API key từ Chrome + Skills từ Edge mà không mất dữ liệu hai bên).
- **Word Document Tooling & Data Lab (`WordHumanizerView.tsx`, `docxBuilder.ts`, `DataLabView.tsx`, `statsEngine.ts`):**
  - `WordHumanizerView` / `wordHumanizer.ts` giữ nguyên tham chiếu Footnote và định dạng Majority Run trong đoạn văn, tự động xóa metadata tác giả (`dc:creator`, `cp:lastModifiedBy`) khi xuất tệp `.docx`.
  - `docxBuilder.ts` bật `<w:updateFields w:val="true"/>`, hỗ trợ `runningHeader` chuẩn APA 7th và kiểu trích dẫn đánh số `Vancouver`.
  - `AI Writer Studio` lưu checkpoint tự động từng mục lên Cloud/IndexedDB, cô lập đề bài khách trong thẻ `<untrusted_assignment_brief>` chống Indirect Prompt Injection và tra cứu thêm học liệu từ OpenAlex.
  - `Data Lab` (`DataLabView.tsx` + `statsEngine.ts`) hỗ trợ quản lý đa dự án phân tích định lượng và bổ sung kiểm định Nhân tố khám phá **EFA** (`KMO`, kiểm định `Bartlett` p-value, trích xuất Eigenvalue `> 1` và ma trận xoay vuông góc `Varimax`).

---

## 5. Các bẫy kỹ thuật sống còn & Checklist bàn giao

1. **Vercel Serverless ESM Rule (`package.json` có `"type": "module"`):**
   - Mọi Serverless Function trong `api/**/*.ts` (cụ thể `api/ai/generate.ts` và `api/check/analyze.ts`) **KHÔNG ĐƯỢC** import tương đối không có đuôi `.js`/`.ts` từ `../../server/...`, nếu không Vercel sẽ crash HTTP 500 (`ERR_MODULE_NOT_FOUND` / `FUNCTION_INVOCATION_FAILED`). Cả hai endpoint phải giữ trạng thái tự chứa (self-contained).
2. **Bẫy `position: fixed` Modal bên trong `.surface-enter`:**
   - `.surface-enter` đặt `transform: translateY(0)`, tạo containing block mới làm modal `position: fixed` bị lệch/cắt khung. Mọi modal mở bên trong `.surface-enter` (như `WriterSkillLibraryModal`, `WriterApiSettingsModal`) bắt buộc render bằng `createPortal(..., document.body)`.
3. **Cài đặt gói npm (`vite@8.3.8` / `esbuild`):**
   - Khi cài mới/cập nhật dependencies cần dùng `npm install --legacy-peer-deps` nếu gặp xung đột peer dependency.
4. **Môi trường Windows PowerShell 5.1:**
   - Dùng dấu `;` để nối lệnh tuần tự, không dùng `&&`.
5. **Cổng kiểm tra bắt buộc trước mọi commit/push lên `origin/main`:**
   - Chạy `npm run lint` (`tsc --noEmit && eslint firestore.rules`) và `npm run build` (`vite build`) phải thoát mã `0`.
   - Nếu có thay đổi `firestore.rules`, phải deploy lên project `gen-lang-client-0888688386` (database `ai-studio-39ecaf2f-943a-4559-8128-4524e07fb377`).
6. **Quy tắc duy trì ngữ cảnh sống (Living Doc Rule):**
   - Bất kỳ khi nào thay đổi bảng giá, link Zalo/liên hệ, schema Firestore, hạ tầng R2/Vercel, hoặc bảng màu/quy tắc UI cốt lõi, **bắt buộc cập nhật lại file `docs/ASSIGNTRACK_CONTEXT.md` ngay trong cùng commit đó**.

---

## 9. Thư viện Bài mẫu Học thuật (`SampleLibraryView`)
- **Kiến trúc dữ liệu tĩnh (tối ưu bundle Vite & tải tức thì trên CDN):**
  - `public/samples/index.json`: Mục lục chuẩn hóa cho toàn bộ **122 bài mẫu toàn văn (~245.208 từ)** thuộc **25 trường đại học quốc tế** (RMIT, University of Northampton, Swinburne, La Trobe, Kaplan, Coventry, Deakin, University of Melbourne, Torrens, UniSA, York, ACU, Wollongong, UC Berkeley, Adelaide, UWA, UPenn, v.v.).
  - `public/samples/articles/<slug>.json`: Từng bài mẫu toàn văn kèm `toc` (mục lục tương tác) và HTML đã chuẩn hóa (giữ nguyên đầy đủ bảng dữ liệu có bọc `.sample-table-scroll`, hình ảnh đính kèm, tài liệu tham khảo `References` và phụ lục `Appendix`).
  - `public/samples/logos/*` (25/25 logo trường đại học chính thức đã chuẩn hóa 1-1 cho toàn bộ 122 bài, loại bỏ hoàn toàn ảnh minh họa ngẫu nhiên) & `public/samples/media/*` (92 hình ảnh biểu đồ/bảng dữ liệu đính kèm trong bài) được lưu cục bộ 100%, không phụ thuộc máy chủ ngoài.
- **Kiến trúc UI & bảo mật:**
  - `src/services/sampleLibraryService.ts`: Loader có bộ nhớ đệm trong phiên (`fetchSampleCatalog`, `fetchSampleArticle`).
  - `src/components/shared/SampleUniversityBadge.tsx`: Khung vuông nền trắng hiển thị logo trường chính thức (tự động fallback sang chữ viết tắt nếu ảnh lỗi).
  - `src/components/shared/SampleLibraryView.tsx`: Hero Navy + dải lọc logo toàn bộ 25 trường phía ngoài + bộ lọc chuyên ngành/quốc gia/thành phần đính kèm (Bảng, Hình, Appendix, References) + lưới thẻ 2 cột + phân trang rút gọn thông minh.
  - `src/components/shared/SampleReaderView.tsx`: Trình đọc 3 cột (Sidebar Navy có ô tìm nhanh 122 bài, bài viết làm sạch bằng `DOMPurify.sanitize(...)` trong `.sample-article-prose`, thanh `A- / A / A+`, `In / PDF`, mục lục nhảy mục tương tác bên phải, và Lightbox phóng to hình ảnh/bảng dữ liệu render qua `createPortal(..., document.body)`).
  - Hỗ trợ deep-link trực tiếp qua query string `?sample=<slug>`.


