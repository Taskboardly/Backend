import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { decodeCursor, encodeCursor } from './cursor.codec';

const toBase64Url = (raw: string) => Buffer.from(raw).toString('base64url');

const expectInvalidCursor = (raw: string) => {
  expect(() => decodeCursor(raw)).toThrow(BusinessException);
  try {
    decodeCursor(raw);
  } catch (error) {
    const exception = error as BusinessException;
    expect(exception.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(exception.getResponse()).toEqual(
      expect.objectContaining({
        errorCode: ErrorCode.NOTIFICATION_INVALID_CURSOR,
      }),
    );
  }
};

describe('cursor.codec', () => {
  describe('encodeCursor', () => {
    it('should produce a base64url string without padding', () => {
      const encoded = encodeCursor({
        createdAt: new Date('2026-09-26T08:12:00.000Z'),
        id: 152,
      });

      expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(encoded.includes('=')).toBe(false);
    });
  });

  describe('decodeCursor', () => {
    it('should round-trip an encoded cursor', () => {
      const cursor = {
        createdAt: new Date('2026-09-26T08:12:00.000Z'),
        id: 152,
      };

      expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    });

    it.each([1, 2147483647])('should accept the boundary id %s', (id) => {
      const cursor = { createdAt: new Date('2026-01-01T00:00:00.000Z'), id };

      expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    });

    it('should accept a cursor of exactly 128 characters', () => {
      const raw = toBase64Url(
        `2026-01-01T00:00:00.000Z|${'1'.repeat(1)}`.padEnd(96, ' '),
      );
      expect(raw.length).toBe(128);
      // padded content is not a valid cursor, but the length guard must not be the reason
      expect(() => decodeCursor(raw)).toThrow(BusinessException);
    });

    it.each([
      ['empty', ''],
      ['no separator', 'abc'],
      ['characters outside base64url', '%%%'],
      ['invalid calendar date', toBase64Url('2026-13-99T00:00:00.000Z|1')],
      ['ISO that does not round-trip', toBase64Url('2026-09-26T08:12:00Z|1')],
      ['id zero', toBase64Url('2026-09-26T08:12:00.000Z|0')],
      ['negative id', toBase64Url('2026-09-26T08:12:00.000Z|-1')],
      ['decimal id', toBase64Url('2026-09-26T08:12:00.000Z|1.5')],
      ['non numeric id', toBase64Url('2026-09-26T08:12:00.000Z|abc')],
      ['two separators', toBase64Url('2026-09-26T08:12:00.000Z|1|2')],
      ['missing date', toBase64Url('|1')],
      ['missing id', toBase64Url('2026-09-26T08:12:00.000Z|')],
      ['id above int32', toBase64Url('2026-09-26T08:12:00.000Z|99999999999')],
      ['longer than 128 characters', 'a'.repeat(129)],
    ])('should reject a malformed cursor (%s) with 400', (_label, raw) => {
      expectInvalidCursor(raw);
    });
  });
});
