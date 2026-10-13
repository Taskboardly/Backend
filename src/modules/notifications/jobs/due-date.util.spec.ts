import {
  addDays,
  dbDateToKey,
  diffDays,
  keyToDbDate,
  shouldRemindOverdue,
  toDateKey,
  zonedStartOfDay,
} from './due-date.util';

const VN = 'Asia/Ho_Chi_Minh';

/** Không phụ thuộc TZ của process: chạy thêm với TZ=America/Los_Angeles và TZ=UTC. */
describe('due-date.util', () => {
  describe('toDateKey', () => {
    it('should return the calendar day in the given timezone on both sides of midnight', () => {
      expect(toDateKey(new Date('2026-09-26T16:59:59Z'), VN)).toBe(
        '2026-09-26',
      );
      expect(toDateKey(new Date('2026-09-26T17:00:00Z'), VN)).toBe(
        '2026-09-27',
      );
      expect(toDateKey(new Date('2026-09-26T17:00:00Z'), 'UTC')).toBe(
        '2026-09-26',
      );
    });
  });

  describe('dbDateToKey / keyToDbDate', () => {
    it('should map a @db.Date value (00:00 UTC) to YYYY-MM-DD and back', () => {
      expect(dbDateToKey(new Date('2026-09-26T00:00:00.000Z'))).toBe(
        '2026-09-26',
      );
      expect(keyToDbDate('2026-09-26').toISOString()).toBe(
        '2026-09-26T00:00:00.000Z',
      );
    });
  });

  describe('addDays / diffDays', () => {
    it('should cross month boundaries and go backwards', () => {
      expect(addDays('2026-09-30', 1)).toBe('2026-10-01');
      expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
      expect(diffDays('2026-09-26', '2026-09-23')).toBe(3);
      expect(diffDays('2026-09-23', '2026-09-26')).toBe(-3);
    });
  });

  describe('zonedStartOfDay', () => {
    it('should return the UTC instant of local midnight', () => {
      expect(zonedStartOfDay('2026-09-26', VN).toISOString()).toBe(
        '2026-09-25T17:00:00.000Z',
      );
      expect(zonedStartOfDay('2026-09-26', 'UTC').toISOString()).toBe(
        '2026-09-26T00:00:00.000Z',
      );
    });
  });

  describe('shouldRemindOverdue', () => {
    it.each([
      [0, false],
      [1, true],
      [2, false],
      [3, false],
      [4, true],
      [7, true],
      [30, false],
      [31, false],
    ])('daysOverdue=%s → %s with defaults (every 3, max 30)', (days, out) => {
      expect(shouldRemindOverdue(days)).toBe(out);
    });

    it('should honour custom every/max', () => {
      expect(shouldRemindOverdue(31, 3, 90)).toBe(true);
      expect(shouldRemindOverdue(2, 1, 30)).toBe(true);
    });
  });
});
