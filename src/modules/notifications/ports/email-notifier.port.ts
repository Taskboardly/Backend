import { NotificationRecord } from '../repositories/notifications.repository';

export const EMAIL_NOTIFIER = Symbol('EMAIL_NOTIFIER');

/** Phần 03: no-op; phần 08 thay bằng BullEmailNotifier (queue). */
export interface EmailNotifier {
  /** quyết định gửi ngay / để digest / bỏ qua theo preference EMAIL; không throw */
  notify(notification: NotificationRecord): Promise<void>;
}
