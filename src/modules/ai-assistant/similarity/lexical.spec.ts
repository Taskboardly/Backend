import { cosine, lexicalScores, normalizeText, tokenize } from './lexical';

describe('lexical similarity', () => {
  it('strips Vietnamese diacritics and adds word pairs', () => {
    expect(normalizeText('Đăng nhập')).toBe('dang nhap');
    expect(tokenize('Lỗi đăng nhập Google')).toEqual(
      expect.arrayContaining(['dang', 'nhap', 'dang_nhap', 'google']),
    );
  });

  it('ranks the card with the same words first, unrelated cards near 0', () => {
    const scores = lexicalScores({ title: 'dang nhap bang Google' }, [
      { id: 1, title: 'Đăng nhập bằng tài khoản Google' },
      { id: 2, title: 'Kéo thả thẻ giữa các cột' },
    ]);
    expect(scores.get(1)).toBeGreaterThan(0.45);
    expect(scores.get(2)).toBe(0);
  });

  it('computes cosine similarity', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});
