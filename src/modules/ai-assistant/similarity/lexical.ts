/**
 * So khớp từ khoá TF-IDF cho tiếng Việt / tiếng Anh, dùng khi chưa cấu hình
 * embedding và làm điểm phụ khi có embedding. Bỏ dấu để "đăng nhập" khớp
 * "dang nhap"; thêm cặp từ liền nhau vì từ tiếng Việt thường có hai âm tiết.
 */

// Từ dừng so trên chữ CÒN DẤU: bỏ dấu rồi mới so thì "đăng" (đăng nhập)
// trùng "đang", "đề" trùng "để"… làm mất từ khoá thật.
const STOPWORDS = new Set([
  // vi
  'và',
  'là',
  'của',
  'cho',
  'các',
  'những',
  'một',
  'trong',
  'khi',
  'thì',
  'để',
  'với',
  'từ',
  'đến',
  'được',
  'bị',
  'có',
  'không',
  'này',
  'do',
  'ở',
  'về',
  'theo',
  'nếu',
  'cần',
  'sẽ',
  'đã',
  'đang',
  'phải',
  // en
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'to',
  'in',
  'on',
  'for',
  'with',
  'is',
  'be',
  'by',
  'at',
  'as',
  'it',
  'this',
  'that',
  'from',
  'when',
  'not',
]);

export const normalizeText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');

export const tokenize = (text: string): string[] => {
  const words = text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !STOPWORDS.has(word))
    .map(normalizeText)
    .filter((word) => word.length >= 2);
  const bigrams = words
    .slice(1)
    .map((word, index) => `${words[index]}_${word}`);
  return [...words, ...bigrams];
};

export type LexicalDoc = { id: number; title: string; body?: string | null };

const termCounts = (doc: { title: string; body?: string | null }) => {
  const counts = new Map<string, number>();
  // Tiêu đề quan trọng hơn mô tả → đếm gấp đôi.
  const terms = [
    ...tokenize(doc.title),
    ...tokenize(doc.title),
    ...tokenize((doc.body ?? '').slice(0, 2000)),
  ];
  for (const term of terms) {
    counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  return counts;
};

/** Điểm cosine TF-IDF (0–1) của từng doc so với query. */
export const lexicalScores = (
  query: { title: string; body?: string | null },
  docs: LexicalDoc[],
): Map<number, number> => {
  const docTerms = docs.map((doc) => ({ id: doc.id, counts: termCounts(doc) }));
  const queryTerms = termCounts(query);
  const df = new Map<string, number>();
  for (const { counts } of [...docTerms, { counts: queryTerms }]) {
    for (const term of counts.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }
  const total = docTerms.length + 1;
  const weigh = (counts: Map<string, number>) => {
    const vector = new Map<string, number>();
    let norm = 0;
    for (const [term, count] of counts) {
      const weight =
        (1 + Math.log(count)) *
        (Math.log((total + 1) / ((df.get(term) ?? 0) + 1)) + 1);
      vector.set(term, weight);
      norm += weight * weight;
    }
    return { vector, norm: Math.sqrt(norm) };
  };

  const q = weigh(queryTerms);
  const scores = new Map<number, number>();
  for (const doc of docTerms) {
    const d = weigh(doc.counts);
    let dot = 0;
    for (const [term, weight] of q.vector) {
      dot += weight * (d.vector.get(term) ?? 0);
    }
    scores.set(doc.id, q.norm && d.norm ? dot / (q.norm * d.norm) : 0);
  }
  return scores;
};

export const cosine = (a: number[], b: number[]): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};
