import {
  OVERDUE_REMIND_EVERY_DAYS,
  OVERDUE_REMIND_MAX_DAYS,
} from '../notification.constants';

/**
 * Hàm thuần cho cron due-date (phần 10). `Card.dueDate` là `@db.Date` → Prisma trả Date
 * 00:00:00 UTC của ngày đó; mọi so sánh làm trên chuỗi YYYY-MM-DD ("date key") để không
 * dính timezone của process.
 */

/** YYYY-MM-DD */
export type DateKey = string;
const DAY_MS = 86_400_000;

/** Ngày lịch của instant `now` tại timezone IANA `tz` (không phụ thuộc TZ của process). */
export const toDateKey = (now: Date, tz: string): DateKey =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

/** Card.dueDate (@db.Date → Date 00:00 UTC) → YYYY-MM-DD. */
export const dbDateToKey = (value: Date): DateKey =>
  value.toISOString().slice(0, 10);

/** YYYY-MM-DD → Date 00:00 UTC — giá trị để so với cột @db.Date trong Prisma `where`. */
export const keyToDbDate = (key: DateKey): Date =>
  new Date(`${key}T00:00:00.000Z`);

export const addDays = (key: DateKey, days: number): DateKey =>
  dbDateToKey(new Date(keyToDbDate(key).getTime() + days * DAY_MS));

/** a − b, đơn vị ngày. */
export const diffDays = (a: DateKey, b: DateKey): number =>
  Math.round((keyToDbDate(a).getTime() - keyToDbDate(b).getTime()) / DAY_MS);

const tzOffsetMs = (at: Date, tz: string): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const num = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    num('year'),
    num('month') - 1,
    num('day'),
    num('hour'),
    num('minute'),
    num('second'),
  );
  return asUtc - at.getTime();
};

/**
 * Instant UTC của 00:00 ngày `key` theo `tz` (VN: 17:00Z ngày trước) — mốc "đầu ngày"
 * để kiểm tra idempotency theo ngày trên cột created_at (UTC). Offset lấy tại 00:00 UTC
 * của ngày đó: đúng cho timezone không DST (VN); zone có DST có thể lệch 1 giờ quanh ngày chuyển giờ.
 */
export const zonedStartOfDay = (key: DateKey, tz: string): Date => {
  const utcMidnight = keyToDbDate(key);
  return new Date(utcMidnight.getTime() - tzOffsetMs(utcMidnight, tz));
};

/** Ngày quá hạn thứ 1, 1+k, 1+2k, … và không quá max → nhắc. */
export const shouldRemindOverdue = (
  daysOverdue: number,
  every: number = OVERDUE_REMIND_EVERY_DAYS,
  max: number = OVERDUE_REMIND_MAX_DAYS,
): boolean =>
  daysOverdue >= 1 && daysOverdue <= max && (daysOverdue - 1) % every === 0;
