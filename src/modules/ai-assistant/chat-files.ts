import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { UploadedFile } from '@common/upload';
import {
  DOCX_TYPE,
  extractDocxText,
  extractPdfText,
} from './tools/content-tools';

/** File kèm một tin nhắn chat: chỉ giữ phần chữ, không lưu file gốc. */
export type AiChatFile = { name: string; text: string };

export const CHAT_FILE_MAX_COUNT = 3;
export const CHAT_FILE_MAX_TEXT = 30_000;
/** Tổng chữ của file trong lịch sử gửi lại cho model, ưu tiên file mới nhất. */
export const CHAT_HISTORY_FILE_TEXT = 60_000;

const PDF_TYPE = 'application/pdf';
export const CHAT_FILE_UPLOAD_OPTIONS = {
  fieldName: 'file',
  maxSizeBytes: 5 * 1024 * 1024,
  allowedMimeTypes: [
    PDF_TYPE,
    DOCX_TYPE,
    'text/plain',
    'text/csv',
    'text/markdown',
  ],
};

/**
 * Postgres từ chối ký tự NUL và nửa cặp surrogate trong jsonb; PDF hay có NUL,
 * còn cắt chuỗi thì có thể để lại nửa emoji ở cuối.
 */
export const cleanFileText = (text: string): string =>
  text
    .replaceAll('\u0000', '')
    .slice(0, CHAT_FILE_MAX_TEXT)
    .replace(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      '',
    );

const extractText = async (file: UploadedFile): Promise<string> => {
  const buffer = file.buffer ?? Buffer.alloc(0);
  if (file.mimetype === PDF_TYPE) {
    return (await extractPdfText(buffer)).text;
  }
  if (file.mimetype === DOCX_TYPE) {
    return extractDocxText(buffer);
  }
  return buffer.toString('utf8');
};

/** Đọc chữ trong file để FE gửi kèm tin nhắn. PDF scan (không có chữ) → lỗi. */
export const readChatFile = async (
  file: UploadedFile,
): Promise<{ text: string; characters: number; truncated: boolean }> => {
  const raw = await extractText(file).catch(() => '');
  const text = cleanFileText(raw).trim();
  if (!text) {
    throw new BusinessException(
      ErrorCode.AI_FILE_UNREADABLE,
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return {
    text,
    characters: text.length,
    truncated: raw.length > CHAT_FILE_MAX_TEXT,
  };
};

/** Ghép nội dung file trước câu hỏi, trong thẻ để model coi là dữ liệu. */
export const withChatFiles = (content: string, files: AiChatFile[]): string => {
  if (files.length === 0) {
    return content;
  }
  const blocks = files.map(({ name, text }) => {
    const safeName = name.replace(/["<>\r\n]/g, "'");
    // Không cho nội dung file tự đóng thẻ rồi giả làm lời người dùng.
    const safeText = text.replace(/<(\/?)file_content/gi, '($1file_content');
    return `<file_content name="${safeName}">\n${safeText}\n</file_content>`;
  });
  return `${blocks.join('\n\n')}\n\n${content}`;
};
