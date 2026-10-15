import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import type { NotificationCursor } from './repositories/notifications.repository';

export type { NotificationCursor };

const SEPARATOR = '|';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const POSITIVE_INT_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_CURSOR_LENGTH = 128;
const MAX_INT32 = 2_147_483_647;

const invalidCursor = () =>
  new BusinessException(
    ErrorCode.NOTIFICATION_INVALID_CURSOR,
    HttpStatus.BAD_REQUEST,
  );

/** base64url("<ISO 8601>|<id>") — README 4.4. */
export const encodeCursor = (cursor: NotificationCursor): string =>
  Buffer.from(
    `${cursor.createdAt.toISOString()}${SEPARATOR}${cursor.id}`,
  ).toString('base64url');

/**
 * Buffer.from(raw, 'base64url') bỏ qua ký tự lạ thay vì ném lỗi, nên phải
 * kiểm tra regex trước; ISO phải round-trip đúng để chặn "2026-13-99".
 */
export const decodeCursor = (raw: string): NotificationCursor => {
  if (
    raw.length === 0 ||
    raw.length > MAX_CURSOR_LENGTH ||
    !BASE64URL_PATTERN.test(raw)
  ) {
    throw invalidCursor();
  }

  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const separatorIndex = decoded.indexOf(SEPARATOR);
  if (
    separatorIndex <= 0 ||
    separatorIndex !== decoded.lastIndexOf(SEPARATOR)
  ) {
    throw invalidCursor();
  }

  const isoPart = decoded.slice(0, separatorIndex);
  const idPart = decoded.slice(separatorIndex + 1);
  const createdAt = new Date(isoPart);
  if (
    Number.isNaN(createdAt.getTime()) ||
    createdAt.toISOString() !== isoPart
  ) {
    throw invalidCursor();
  }

  if (!POSITIVE_INT_PATTERN.test(idPart)) {
    throw invalidCursor();
  }
  const id = Number(idPart);
  if (id > MAX_INT32) {
    throw invalidCursor();
  }

  return { createdAt, id };
};
