/**
 * HTML template cho email xác thực tài khoản và đặt lại mật khẩu.
 * Inline CSS + table layout để render ổn định trên Gmail/Outlook.
 */

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);

// Màu theo FE (globals.css: --accent, --ink, --muted)
const COLOR = {
  accent: '#0f766e',
  accentSoft: '#ccfbf1',
  ink: '#18181b',
  ink2: '#3f3f46',
  muted: '#71717a',
  line: '#e4e4e7',
  bg: '#f4f4f5',
  white: '#ffffff',
} as const;

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export interface AuthEmailOptions {
  appName: string;
  /** Preheader: dòng mô tả ngắn hiện cạnh subject trong inbox. */
  preheader: string;
  greeting: string;
  title: string;
  /** Các đoạn văn (đã là HTML an toàn, dùng `p()`/`strong()` bên dưới). */
  paragraphs: string[];
  button: { label: string; href: string };
  /** Ghi chú nhỏ dưới nút (hết hạn, bỏ qua nếu không phải bạn...). */
  notes: string[];
  /** Link đăng nhập/trang chủ dùng ở footer. */
  frontendUrl: string;
}

const paragraph = (html: string): string =>
  `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:${COLOR.ink2}">${html}</p>`;

const note = (html: string): string =>
  `<p style="margin:0 0 8px;font-size:13px;line-height:20px;color:${COLOR.muted}">${html}</p>`;

/** Bọc toàn bộ email: nền xám, card trắng 560px, header brand, footer. */
export function renderAuthEmail(opts: AuthEmailOptions): string {
  const appName = escapeHtml(opts.appName);
  const href = escapeHtml(opts.button.href);
  const year = new Date().getFullYear();

  return (
    `<!doctype html>` +
    `<html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtml(opts.title)}</title></head>` +
    `<body style="margin:0;padding:0;background:${COLOR.bg};font-family:${FONT}">` +
    // preheader ẩn
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(opts.preheader)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOR.bg}">` +
    `<tr><td align="center" style="padding:32px 16px">` +
    `<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%">` +
    // header brand
    `<tr><td style="padding:0 0 20px">` +
    `<table role="presentation" cellpadding="0" cellspacing="0"><tr>` +
    `<td style="width:36px;height:36px;border-radius:10px;background:${COLOR.accent};text-align:center;vertical-align:middle;color:${COLOR.white};font-size:18px;font-weight:700;line-height:36px">${appName.charAt(0)}</td>` +
    `<td style="padding-left:10px;font-size:18px;font-weight:700;color:${COLOR.ink};letter-spacing:-0.01em">${appName}</td>` +
    `</tr></table>` +
    `</td></tr>` +
    // card
    `<tr><td style="background:${COLOR.white};border:1px solid ${COLOR.line};border-radius:14px;padding:36px 36px 28px">` +
    `<p style="margin:0 0 6px;font-size:14px;color:${COLOR.muted}">${escapeHtml(opts.greeting)}</p>` +
    `<h1 style="margin:0 0 20px;font-size:24px;line-height:32px;font-weight:700;letter-spacing:-0.02em;color:${COLOR.ink}">${escapeHtml(opts.title)}</h1>` +
    opts.paragraphs.map(paragraph).join('') +
    // button
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr>` +
    `<td style="border-radius:10px;background:${COLOR.accent}">` +
    `<a href="${href}" target="_blank" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:600;color:${COLOR.white};text-decoration:none;border-radius:10px">${escapeHtml(opts.button.label)}</a>` +
    `</td></tr></table>` +
    // fallback link
    `<p style="margin:0 0 6px;font-size:13px;line-height:20px;color:${COLOR.muted}">If the button doesn't work, copy and paste this link into your browser:</p>` +
    `<p style="margin:0 0 24px;font-size:13px;line-height:20px;word-break:break-all"><a href="${href}" style="color:${COLOR.accent};text-decoration:underline">${href}</a></p>` +
    `<hr style="border:0;border-top:1px solid ${COLOR.line};margin:0 0 20px">` +
    opts.notes.map(note).join('') +
    `</td></tr>` +
    // footer
    `<tr><td style="padding:24px 8px 0;text-align:center;font-size:12px;line-height:18px;color:${COLOR.muted}">` +
    `This is an automated message from ${appName}, please don't reply to this email.<br>` +
    `&copy; ${year} ${appName} &middot; <a href="${escapeHtml(opts.frontendUrl)}" style="color:${COLOR.muted};text-decoration:underline">${escapeHtml(opts.frontendUrl.replace(/^https?:\/\//, ''))}</a>` +
    `</td></tr>` +
    `</table></td></tr></table></body></html>`
  );
}

export interface VerificationEmailInput {
  appName: string;
  email: string;
  verificationUrl: string;
  frontendUrl: string;
}

export function renderVerificationEmail(input: VerificationEmailInput): string {
  const email = escapeHtml(input.email);
  const appName = escapeHtml(input.appName);
  return renderAuthEmail({
    appName: input.appName,
    preheader: `Confirm ${input.email} to activate your ${input.appName} account.`,
    greeting: 'Welcome aboard 👋',
    title: `Verify your email address`,
    paragraphs: [
      `Thanks for signing up for <strong style="color:${COLOR.ink}">${appName}</strong>! You're one step away from creating boards, tracking issues and working with your team.`,
      `To get started, please confirm that <strong style="color:${COLOR.ink}">${email}</strong> is your email address by clicking the button below.`,
    ],
    button: { label: 'Verify my email', href: input.verificationUrl },
    notes: [
      `You won't be able to sign in until your email is verified.`,
      `If you didn't create a ${appName} account, you can safely ignore this email — no account will be activated.`,
    ],
    frontendUrl: input.frontendUrl,
  });
}

export interface ResetPasswordEmailInput {
  appName: string;
  email: string;
  resetUrl: string;
  frontendUrl: string;
  /** Thời gian hiệu lực link, ví dụ "1 hour". */
  expiresIn: string;
}

export function renderResetPasswordEmail(
  input: ResetPasswordEmailInput,
): string {
  const email = escapeHtml(input.email);
  const appName = escapeHtml(input.appName);
  return renderAuthEmail({
    appName: input.appName,
    preheader: `Use this link to set a new password for ${input.email}. It expires in ${input.expiresIn}.`,
    greeting: 'Hi there,',
    title: 'Reset your password',
    paragraphs: [
      `We received a request to reset the password for the ${appName} account linked to <strong style="color:${COLOR.ink}">${email}</strong>.`,
      `Click the button below to choose a new password. For your security, this link can only be used once.`,
    ],
    button: { label: 'Set a new password', href: input.resetUrl },
    notes: [
      `This link expires in <strong>${escapeHtml(input.expiresIn)}</strong>. After that, you'll need to request a new one.`,
      `If you didn't ask to reset your password, you can ignore this email — your password will stay the same.`,
    ],
    frontendUrl: input.frontendUrl,
  });
}

export interface InvitationEmailInput {
  appName: string;
  boardTitle: string;
  inviterName: string;
  /** Vai trò được mời (hiển thị nguyên văn, ví dụ MEMBER / PM). */
  role: string;
  invitationUrl: string;
  frontendUrl: string;
  /** Người được mời đã có tài khoản hay chưa (đổi lời gọi hành động). */
  inviteeIsActive: boolean;
  /** Thời gian hiệu lực lời mời, ví dụ "7 days". */
  expiresIn: string;
}

export function renderInvitationEmail(input: InvitationEmailInput): string {
  const appName = escapeHtml(input.appName);
  const board = escapeHtml(input.boardTitle);
  const inviter = escapeHtml(input.inviterName);
  const role = escapeHtml(input.role);
  const strong = (html: string): string =>
    `<strong style="color:${COLOR.ink}">${html}</strong>`;

  return renderAuthEmail({
    appName: input.appName,
    preheader: `${input.inviterName} invited you to join "${input.boardTitle}" on ${input.appName}.`,
    greeting: 'You have a new invitation 🎉',
    title: `Join "${input.boardTitle}"`,
    paragraphs: [
      `${strong(inviter)} has invited you to collaborate on the board ${strong(board)} as ${strong(role)}.`,
      input.inviteeIsActive
        ? `Click the button below to accept the invitation. You'll be taken straight to the board once you sign in.`
        : `You don't have a ${appName} account yet. Click the button below to create one — your email is already filled in and you'll join the board right after signing up.`,
    ],
    button: {
      label: input.inviteeIsActive
        ? 'Open invitation'
        : 'Create account & join',
      href: input.invitationUrl,
    },
    notes: [
      `This invitation expires in ${strong(escapeHtml(input.expiresIn))}. After that, ask ${inviter} to send a new one.`,
      `If you weren't expecting this invitation, you can safely ignore this email.`,
    ],
    frontendUrl: input.frontendUrl,
  });
}
