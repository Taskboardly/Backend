import { COMMENT_EXCERPT_LENGTH } from '@modules/notifications/notification-events';
import { buildCommentExcerpt, parseMentionedUserCodes } from './comments.utils';

describe('comments.utils', () => {
  describe('buildCommentExcerpt', () => {
    it('should return short content unchanged', () => {
      expect(buildCommentExcerpt('Hello world')).toBe('Hello world');
    });

    it('should collapse whitespace and newlines into a single space', () => {
      expect(buildCommentExcerpt('  a \n\n b  ')).toBe('a b');
    });

    it('should truncate long content to the excerpt length ending with an ellipsis', () => {
      const result = buildCommentExcerpt('x'.repeat(300));

      expect(Array.from(result)).toHaveLength(COMMENT_EXCERPT_LENGTH);
      expect(result.endsWith('…')).toBe(true);
    });

    it('should not add an ellipsis when the content is exactly the excerpt length', () => {
      const result = buildCommentExcerpt('y'.repeat(COMMENT_EXCERPT_LENGTH));

      expect(result).toBe('y'.repeat(COMMENT_EXCERPT_LENGTH));
      expect(result.includes('…')).toBe(false);
    });

    it('should cut by code point so emoji are not broken', () => {
      const result = buildCommentExcerpt('😀'.repeat(200));

      expect(result.includes('�')).toBe(false);
      const chars = Array.from(result);
      expect(chars).toHaveLength(COMMENT_EXCERPT_LENGTH);
      expect(chars.slice(0, -1).every((c) => c === '😀')).toBe(true);
      expect(chars[chars.length - 1]).toBe('…');
    });

    it('should return an empty string for empty content', () => {
      expect(buildCommentExcerpt('')).toBe('');
    });

    it('should respect a custom max length', () => {
      expect(buildCommentExcerpt('abcdefghij', 5)).toBe('abcd…');
    });
  });

  describe('parseMentionedUserCodes', () => {
    it('should return the codes in order of appearance', () => {
      expect(parseMentionedUserCodes('@U-000001 rồi @U-000002')).toEqual([
        'U-000001',
        'U-000002',
      ]);
    });

    it('should dedupe repeated mentions', () => {
      expect(parseMentionedUserCodes('@U-000001 và @U-000001')).toEqual([
        'U-000001',
      ]);
    });

    it('should not treat an email address as a mention', () => {
      expect(parseMentionedUserCodes('mail a@b.com')).toEqual([]);
    });

    it.each(['@@U-000001', 'x@U-000001', '@U'])(
      'should not match %s',
      (input) => {
        expect(parseMentionedUserCodes(input)).toEqual([]);
      },
    );

    it.each(['(@U-000001)', '\n@U-000001'])(
      'should match a mention surrounded by punctuation or newline: %j',
      (input) => {
        expect(parseMentionedUserCodes(input)).toEqual(['U-000001']);
      },
    );

    it('should accept a two character code and keep the original casing', () => {
      expect(parseMentionedUserCodes('@Ux')).toEqual(['Ux']);
      expect(parseMentionedUserCodes('@u-000001')).toEqual(['u-000001']);
    });

    it('should give the same result when called twice with the same input', () => {
      const input = 'hi @U-000001';

      expect(parseMentionedUserCodes(input)).toEqual(['U-000001']);
      expect(parseMentionedUserCodes(input)).toEqual(['U-000001']);
    });
  });
});
