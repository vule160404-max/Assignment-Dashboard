import { parseObsidianMarkdownNote } from './markdownVaultParser';

export interface KnowledgePurityReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  sanitizedMarkdown: string;
}

const ORDER_CODE_RE = /\bAM-\d{3,6}\b/gi;
const STUDENT_ID_RE =
  /\b(?:MSSV|student\s*id|mã\s*sv)\s*[:#]?\s*[A-Za-z0-9]{4,}\b|\bs\d{7}\b/gi;
const INTERNAL_APP_TOKEN_RE =
  /\b(?:AM_CALC|MissionBlueprint|RoleTaskTicket|firstEvidence|secondEvidence|GOAL\s*[12]|dummyVaultSession)\b/g;
const UNDATED_WEB_RE = /\(\s*n\.?\s*d\.?\s*\)/gi;
const PROMPT_LENGTH_HACK_RE =
  /(?:giới hạn|limit|exact(?:ly)?)\s+\d+\s+(?:từ|words?)/gi;

export function sanitizeDistilledMarkdownText(markdown: string): string {
  return markdown
    .trim()
    .replace(/^```(?:markdown|md)?\s*\r?\n/i, '')
    .replace(/\r?\n```\s*$/i, '')
    .replace(ORDER_CODE_RE, '[ORDER_REDACTED]')
    .replace(STUDENT_ID_RE, '[STUDENT_ID_REDACTED]')
    .replace(/\bAM_CALC\s*\{[^}]*\}/g, '')
    .replace(INTERNAL_APP_TOKEN_RE, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isSkillOrientedSecondBrainNote(markdown: string): boolean {
  const parsed = parseObsidianMarkdownNote({
    relativePath: '01_Writing_Playbooks/Check_Skill_Note.md',
    content: markdown,
  });
  if (!parsed || parsed.chunks.length === 0) return false;
  if (/^\d{4}-\d{2}-\d{2}\b/.test(parsed.id)) return false;
  const hasActionableStructure =
    parsed.chunks.some((c) => c.heading.trim().length >= 3) &&
    parsed.wordCount >= 20;
  return hasActionableStructure;
}

export function auditAndSanitizeDistilledNote(
  rawMarkdown: string
): KnowledgePurityReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const cleanedRaw = rawMarkdown
    .trim()
    .replace(/^```(?:markdown|md)?\s*\r?\n/i, '')
    .replace(/\r?\n```\s*$/i, '')
    .trim();

  if (!cleanedRaw) {
    return {
      ok: false,
      errors: ['Nội dung Markdown đang trống.'],
      warnings: [],
      sanitizedMarkdown: '',
    };
  }

  const orderMatches = cleanedRaw.match(ORDER_CODE_RE);
  if (orderMatches && orderMatches.length > 0) {
    errors.push(
      `Phát hiện mã đơn hàng cụ thể (${Array.from(new Set(orderMatches)).join(', ')}) — chỉ lưu kỹ năng/kiến thức tổng quát.`
    );
  }

  const studentIdMatches = cleanedRaw.match(STUDENT_ID_RE);
  if (studentIdMatches && studentIdMatches.length > 0) {
    errors.push(
      `Phát hiện mã sinh viên / thông tin cá nhân (${Array.from(new Set(studentIdMatches)).join(', ')}).`
    );
  }

  const appTokenMatches = cleanedRaw.match(INTERNAL_APP_TOKEN_RE);
  if (appTokenMatches && appTokenMatches.length > 0) {
    errors.push(
      `Phát hiện ký hiệu kỹ thuật/đề bài cục bộ (${Array.from(new Set(appTokenMatches)).join(', ')}) không thuộc kiến thức học thuật chuẩn.`
    );
  }

  if (UNDATED_WEB_RE.test(cleanedRaw)) {
    errors.push(
      'Phát hiện nguồn thiếu năm xuất bản "(n.d.)" — hãy xóa bỏ nguồn web/blog yếu này.'
    );
  }

  if (PROMPT_LENGTH_HACK_RE.test(cleanedRaw)) {
    warnings.push(
      'Có dấu vết giới hạn số từ đặc thù của một đề bài cụ thể; nên khái quát thành nguyên tắc chung.'
    );
  }

  const hasFrontmatter = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.test(
    cleanedRaw
  );
  if (!hasFrontmatter) {
    errors.push('Thiếu YAML Frontmatter chuẩn (--- ... ---) ở đầu ghi chú.');
  } else {
    const parsed = parseObsidianMarkdownNote({
      relativePath: '01_Writing_Playbooks/Distilled_Check.md',
      content: cleanedRaw,
    });
    if (!parsed) {
      errors.push('Không thể phân tích cú pháp YAML Frontmatter.');
    } else {
      if (/^\d{4}-\d{2}-\d{2}/.test(parsed.id)) {
        errors.push(
          `id "${parsed.id}" mang định dạng nhật ký theo ngày; hãy đặt id theo tên kỹ năng/khái niệm học thuật.`
        );
      }
      if (parsed.chunks.length === 0) {
        errors.push('Ghi chú chưa có nội dung phân đoạn ## H2.');
      }
    }
  }

  const sanitizedMarkdown = sanitizeDistilledMarkdownText(cleanedRaw);
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    sanitizedMarkdown,
  };
}
