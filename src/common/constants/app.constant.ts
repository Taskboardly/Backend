export const DEFAULT_API_PREFIX = 'api/v1';
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const IS_PUBLIC_KEY = 'isPublic';
export const BOARD_ROLES_KEY = 'boardRoles';

/**
 * Độ dài tối đa của mật khẩu khi đặt mới. bcrypt chỉ dùng 72 byte đầu, phần dư
 * bị bỏ qua âm thầm, nên chặn từ đầu thay vì nhận mật khẩu dài vô hạn.
 */
export const PASSWORD_MAX_LENGTH = 72;
