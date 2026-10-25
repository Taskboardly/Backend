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
  verifyToken: string | null;
  resetPasswordToken: string | null;
  resetPasswordExpiresAt: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}
