export class UserEntity {
  id: number;
  email: string;
  displayName: string;
  avatar: string | null;
  userCode: string | null;
  /** Null với tài khoản tạo bằng Google chưa đặt mật khẩu. */
  password: string | null;
  phone: string | null;
  /** `sub` của Google ID token; null khi chưa liên kết Google. */
  googleId: string | null;
  /** Hash SHA-256 của token xác minh; null khi đã xác minh hoặc chưa cấp. */
  verifyToken: string | null;
  verifyTokenExpiresAt: Date | null;
  /** Hash SHA-256 của token đặt lại mật khẩu. */
  resetPasswordToken: string | null;
  resetPasswordExpiresAt: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}
