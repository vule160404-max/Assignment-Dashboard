import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runBrowserOpenSourceAndAiScan,
} from '../../src/modules/plagiarism/browser-plagiarism-engine';

const VN_AI_ESSAY = `Trong bối cảnh hiện nay, chuyển đổi số đóng vai trò then chốt trong việc nâng cao năng lực cạnh tranh của các doanh nghiệp vừa và nhỏ tại Việt Nam. Không thể phủ nhận rằng việc ứng dụng trí tuệ nhân tạo và dữ liệu lớn mang lại nhiều lợi ích vượt trội, góp phần tối ưu hóa quy trình vận hành một cách toàn diện.

Bên cạnh đó, các doanh nghiệp cũng phải đối mặt với nhiều thách thức đáng kể về nguồn nhân lực và hạ tầng công nghệ. Hơn thế nữa, việc thiếu hụt chiến lược đồng bộ khiến quá trình chuyển đổi số chưa đạt được hiệu quả như kỳ vọng. Đáng chú ý là không chỉ các tập đoàn lớn mà còn các hộ kinh doanh truyền thống đang dần nhận thức được tầm quan trọng của thương mại điện tử.

Từ đó có thể thấy, xây dựng hệ sinh thái số bền vững là một trong những yếu tố cốt lõi giúp doanh nghiệp phát triển lâu dài. Tóm lại, có thể thấy chuyển đổi số mở ra nhiều cơ hội mới nhưng cũng đặt ra yêu cầu đổi mới tư duy quản trị một cách toàn diện và linh hoạt trong kỷ nguyên mới.

Ngoài ra, bức tranh toàn cảnh về thị trường lao động cho thấy nhu cầu đào tạo kỹ năng số đang tăng mạnh. Trên cơ sở đó, các trường đại học cần điều chỉnh chương trình giảng dạy nhằm đáp ứng kịp thời nhu cầu thực tiễn của nền kinh tế số hóa hiện đại.`;

test('Vietnamese uploaded file supports full AI detection + plagiarism detection without being blocked', async () => {
  const result = await runBrowserOpenSourceAndAiScan({
    text: VN_AI_ESSAY,
    filename: 'Tieu_Luan_Chuyen_Doi_So.docx',
    inputSource: 'file',
    isAuthenticated: true,
    fullMode: true,
    disableRemoteLookup: true,
    neuralScorerOverride: null,
    extraCandidates: [
      {
        sourceId: 'vn-src-1',
        category: 'Internet',
        name: 'tapchicongthuong.vn',
        title: 'Chuyển đổi số doanh nghiệp vừa và nhỏ Việt Nam 2025',
        url: 'https://tapchicongthuong.vn/chuyen-doi-so-sme-2025',
        provider: 'internet',
        text: 'Trong bối cảnh hiện nay, chuyển đổi số đóng vai trò then chốt trong việc nâng cao năng lực cạnh tranh của các doanh nghiệp vừa và nhỏ tại Việt Nam. Không thể phủ nhận rằng việc ứng dụng trí tuệ nhân tạo và dữ liệu lớn mang lại nhiều lợi ích vượt trội.',
      },
    ],
  });

  // Must NOT block Vietnamese file AI detection!
  assert.equal(result.aiBlockedForVietnameseFile, false);
  assert.equal(result.aiBlockedReason, null);
  assert.equal(typeof result.aiDetection.detectedPct, 'number');
  assert.ok(
    (result.aiDetection.detectedPct ?? 0) > 0,
    `Expected Vietnamese AI essay to detect > 0% AI, got ${result.aiDetection.detectedPct}`
  );

  // Must detect Vietnamese verbatim plagiarism from candidate source!
  assert.ok(
    result.overallSimilarityPct > 0,
    `Expected Vietnamese plagiarism > 0%, got ${result.overallSimilarityPct}`
  );
  assert.ok(result.topSources.length >= 1);
});
