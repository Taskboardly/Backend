import {
  COMMENT_EXCERPT_LENGTH,
  MENTION_REGEX,
} from '@modules/notifications/notification-events';

const ELLIPSIS = '…';

/**
 * Gộp mọi khoảng trắng (kể cả xuống dòng) thành 1 space, trim, cắt theo
 * code point để không vỡ emoji/ký tự có dấu, thêm "…" nếu bị cắt.
 * Kết quả luôn <= maxLength ký tự. Không strip markdown (FE render text thuần).
 */
export function buildCommentExcerpt(
  content: string,
  maxLength: number = COMMENT_EXCERPT_LENGTH,
): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);

  if (chars.length <= maxLength) {
    return normalized;
  }

  return `${chars
    .slice(0, maxLength - 1)
    .join('')
    .trimEnd()}${ELLIPSIS}`;
}

/**
 * Danh sách @userCode THÔ theo thứ tự xuất hiện, đã dedupe, giữ nguyên
 * hoa/thường. Không kiểm tra tồn tại/member — đó là việc của listener (08).
 * Dùng matchAll thay cho .test()/.exec() vì MENTION_REGEX có cờ g (lastIndex).
 */
export function parseMentionedUserCodes(content: string): string[] {
  const codes = Array.from(
    content.matchAll(MENTION_REGEX),
    (match) => match[1],
  );
  return [...new Set(codes)];
}
