/**
 * Kết quả của POST /auth/google.
 * - AUTHENTICATED: tài khoản đã xác minh email → đã cấp token + cookie.
 * - PENDING_VERIFICATION: tài khoản mới tạo (hoặc chưa xác minh) → đã gửi mail xác minh,
 *   chưa đăng nhập. Giữ đúng luồng cũ: phải xác minh email trước khi dùng.
 */
export enum GoogleAuthStatus {
  AUTHENTICATED = 'AUTHENTICATED',
  PENDING_VERIFICATION = 'PENDING_VERIFICATION',
}
