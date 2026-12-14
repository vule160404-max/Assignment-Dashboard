const VN_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060]/g;

export const VIETNAMESE_FILE_AI_BLOCKED_MESSAGE =
  "Hệ thống không hỗ trợ kiểm tra AI đối với tệp nội dung tiếng Việt sau khi đăng nhập (chỉ kiểm tra AI cho tệp tiếng Anh; tệp tiếng Việt vẫn hỗ trợ quét Trùng lặp đạo văn, hoặc bạn có thể dùng ô Copy-Paste bên ngoài để kiểm tra nhanh AI tiếng Việt miễn phí).";

/**
 * Deterministically detects whether a document's prose is Vietnamese.
 * Requires proportional Vietnamese diacritic density (>= 12% of words and >= 6 Vietnamese words)
 * so English assignments with a Vietnamese student/university cover page (~2-4%) are not falsely blocked.
 */
export function isVietnameseDocumentText(text: string): boolean {
  const cleaned = text.replace(ZERO_WIDTH_RE, "").normalize("NFC").trim();
  if (!cleaned) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;

  let vnWordCount = 0;
  for (const w of words) {
    if (VN_DIACRITIC_RE.test(w)) {
      vnWordCount += 1;
    }
  }

  return vnWordCount >= 6 && vnWordCount / words.length >= 0.12;
}
