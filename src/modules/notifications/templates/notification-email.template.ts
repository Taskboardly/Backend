import { NotificationType } from '@prisma/client';
import { NotificationPayload } from '../notification-payload.types';
import { EMAIL_DIGEST_MAX_ITEMS } from '../notification.constants';

/** D20: chưa lưu locale user; mở rộng 'en' khi có cột. */
export type EmailLocale = 'vi';

export interface RenderedEmail {
  subject: string;
  html: string;
}

export interface EmailRenderInput {
  type: NotificationType;
  payload: NotificationPayload;
  boardId: number | null;
  cardId: number | null;
  invitationId: number | null;
  createdAt: Date;
}

export interface EmailRenderContext {
  /** không có `/` cuối (getFrontendUrl) */
  frontendUrl: string;
  appName?: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Mọi giá trị từ payload (title, excerpt, displayName, tên cột) đều đi qua đây trước khi vào HTML. */
export const escapeHtml = (value: unknown): string => {
  const text =
    value === null || value === undefined
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : // eslint-disable-next-line @typescript-eslint/no-base-to-string -- primitive sau khi loại object/null
          String(value);
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
};

/** Payload "mở" để render không phụ thuộc type (giống FE); mọi key optional. */
type LoosePayload = Partial<{
  boardTitle: string;
  boardCode: string;
  actorDisplayName: string;
  cardCode: string;
  cardTitle: string;
  changedFields: string[];
  fromColumn: string;
  toColumn: string;
  commentExcerpt: string;
  role: string;
  invitationToken: string;
  oldRole: string;
  newRole: string;
  dueDate: string;
  daysOverdue: number;
}>;

const loose = (payload: NotificationPayload): LoosePayload => payload;

/** Điều hướng giống FE notification-link.ts (README 4.8). */
export function buildNotificationLink(
  input: EmailRenderInput,
  ctx: EmailRenderContext,
): string | null {
  const p = loose(input.payload);
  if (input.type === NotificationType.BOARD_INVITED && p.invitationToken) {
    return `${ctx.frontendUrl}/invitations/${encodeURIComponent(p.invitationToken)}`;
  }
  if (input.boardId !== null && input.cardId !== null) {
    // Link theo mã ticket; payload cũ thiếu mã thì dùng id (FE nhận cả hai).
    const cardRef = encodeURIComponent(p.cardCode || String(input.cardId));
    return `${ctx.frontendUrl}/project/${input.boardId}/issues/${cardRef}`;
  }
  if (input.boardId !== null) {
    return `${ctx.frontendUrl}/project/${input.boardId}/issues`;
  }
  return null;
}

type Text = { subject: string; line: string };
type Escaped = Record<keyof LoosePayload, string>;

/** Bảng tiếng Việt, exhaustive theo NotificationType (TS bắt khi thêm type). */
const VI_TEXTS: Record<NotificationType, (p: Escaped) => Text> = {
  CARD_ASSIGNED: (p) => ({
    subject: `${p.actorDisplayName} đã gán ${p.cardCode} cho bạn`,
    line: `<b>${p.actorDisplayName}</b> đã gán <b>${p.cardCode}</b> "${p.cardTitle}" cho bạn`,
  }),
  CARD_UPDATED: (p) => ({
    subject: `${p.cardCode} đã được cập nhật`,
    line: `<b>${p.actorDisplayName}</b> cập nhật <b>${p.cardCode}</b> (${p.changedFields})`,
  }),
  CARD_STATUS_CHANGED: (p) => ({
    subject: `${p.cardCode} chuyển sang ${p.toColumn}`,
    line: `<b>${p.actorDisplayName}</b> chuyển <b>${p.cardCode}</b> từ ${p.fromColumn} sang ${p.toColumn}`,
  }),
  COMMENT_MENTIONED: (p) => ({
    subject: `${p.actorDisplayName} nhắc đến bạn trong ${p.cardCode}`,
    line: `<b>${p.actorDisplayName}</b> nhắc đến bạn trong <b>${p.cardCode}</b>: "${p.commentExcerpt}"`,
  }),
  BOARD_INVITED: (p) => ({
    subject: `Bạn được mời vào board ${p.boardTitle}`,
    line: `<b>${p.actorDisplayName}</b> mời bạn vào board <b>${p.boardTitle}</b> với vai trò ${p.role}`,
  }),
  INVITATION_ACCEPTED: (p) => ({
    subject: `${p.actorDisplayName} đã tham gia ${p.boardTitle}`,
    line: `<b>${p.actorDisplayName}</b> đã chấp nhận lời mời vào board <b>${p.boardTitle}</b>`,
  }),
  MEMBER_ROLE_CHANGED: (p) => ({
    subject: `Vai trò của bạn trong ${p.boardTitle} đã đổi`,
    line: `<b>${p.actorDisplayName}</b> đổi vai trò của bạn trong <b>${p.boardTitle}</b> từ ${p.oldRole} sang ${p.newRole}`,
  }),
  CARD_DUE_SOON: (p) => ({
    subject: `${p.cardCode} đến hạn ${p.dueDate}`,
    line: `<b>${p.cardCode}</b> "${p.cardTitle}" đến hạn vào ${p.dueDate}`,
  }),
  CARD_OVERDUE: (p) => ({
    subject: `${p.cardCode} đã quá hạn ${p.daysOverdue} ngày`,
    line: `<b>${p.cardCode}</b> "${p.cardTitle}" đã quá hạn ${p.daysOverdue} ngày (hạn ${p.dueDate})`,
  }),
};

const DEFAULT_ACTOR = 'Ai đó';

const toEscaped = (payload: NotificationPayload): Escaped => {
  const p = loose(payload);
  return {
    boardTitle: escapeHtml(p.boardTitle),
    boardCode: escapeHtml(p.boardCode),
    actorDisplayName: escapeHtml(p.actorDisplayName || DEFAULT_ACTOR),
    cardCode: escapeHtml(p.cardCode),
    cardTitle: escapeHtml(p.cardTitle),
    changedFields: escapeHtml((p.changedFields ?? []).join(', ')),
    fromColumn: escapeHtml(p.fromColumn),
    toColumn: escapeHtml(p.toColumn),
    commentExcerpt: escapeHtml(p.commentExcerpt),
    role: escapeHtml(p.role),
    invitationToken: escapeHtml(p.invitationToken),
    oldRole: escapeHtml(p.oldRole),
    newRole: escapeHtml(p.newRole),
    dueDate: escapeHtml(p.dueDate),
    daysOverdue: escapeHtml(p.daysOverdue ?? 0),
  };
};

const appNameOf = (ctx: EmailRenderContext): string =>
  escapeHtml(ctx.appName || 'Taskboardly');

const footer = (ctx: EmailRenderContext): string =>
  `<tr><td style="padding-top:24px;font-size:12px;color:#777">` +
  `Bạn nhận email này vì đã bật thông báo qua email trong Cài đặt. ` +
  `<a href="${ctx.frontendUrl}/settings?tab=notifications">Quản lý thông báo</a></td></tr>`;

const wrap = (rows: string, ctx: EmailRenderContext): string =>
  `<!doctype html><html lang="vi"><body style="font-family:Arial,sans-serif;font-size:14px;color:#222">` +
  `<table width="600" cellpadding="0" cellspacing="0" style="margin:0 auto">${rows}${footer(ctx)}</table></body></html>`;

const button = (href: string, label: string): string =>
  `<tr><td style="padding:16px 0"><a href="${href}" style="background:#42CE9F;color:#fff;padding:10px 16px;text-decoration:none;border-radius:4px">${label}</a></td></tr>`;

export function renderEmail(
  input: EmailRenderInput,
  ctx: EmailRenderContext,
  locale: EmailLocale = 'vi',
): RenderedEmail {
  void locale; // chỉ có 'vi' (D20)
  const p = toEscaped(input.payload);
  const text = VI_TEXTS[input.type](p);
  const link = buildNotificationLink(input, ctx);
  const rows =
    `<tr><td style="padding:16px 0;font-size:18px;font-weight:bold">${appNameOf(ctx)} · ${p.boardTitle}</td></tr>` +
    `<tr><td style="padding:8px 0">${text.line}</td></tr>` +
    (link ? button(link, 'Mở trong Taskboardly') : '');
  return {
    subject: `[${appNameOf(ctx)}] ${text.subject}`,
    html: wrap(rows, ctx),
  };
}

export function renderDigestEmail(
  inputs: EmailRenderInput[],
  ctx: EmailRenderContext,
  locale: EmailLocale = 'vi',
): RenderedEmail {
  void locale;
  const shown = inputs.slice(0, EMAIL_DIGEST_MAX_ITEMS);
  const rest = inputs.length - shown.length;

  // gộp theo board theo thứ tự xuất hiện
  const groups = new Map<string, string[]>();
  for (const input of shown) {
    const p = toEscaped(input.payload);
    const line = VI_TEXTS[input.type](p).line;
    const link = buildNotificationLink(input, ctx);
    const li = `<li style="margin:4px 0">${line}${link ? ` · <a href="${link}">Xem</a>` : ''}</li>`;
    const key = p.boardTitle || '';
    groups.set(key, [...(groups.get(key) ?? []), li]);
  }
  let body = '';
  for (const [boardTitle, items] of groups) {
    body +=
      `<tr><td style="padding:12px 0 4px;font-weight:bold">${boardTitle}</td></tr>` +
      `<tr><td><ul style="margin:0;padding-left:20px">${items.join('')}</ul></td></tr>`;
  }
  if (rest > 0) {
    body += `<tr><td style="padding:8px 0;color:#777">… và ${rest} thông báo khác</td></tr>`;
  }
  const rows =
    `<tr><td style="padding:16px 0;font-size:18px;font-weight:bold">${appNameOf(ctx)} · Bạn có ${inputs.length} thông báo chưa đọc</td></tr>` +
    body +
    button(`${ctx.frontendUrl}/notifications`, 'Mở Taskboardly');
  return {
    subject: `[${appNameOf(ctx)}] Bạn có ${inputs.length} thông báo chưa đọc`,
    html: wrap(rows, ctx),
  };
}
