import { UserEntity } from '@modules/users/entities/user.entity';
import { UserResponseDto } from '@modules/users/dto/user-response.dto';

/**
 * Hồ sơ của chính người đang đăng nhập (/me). Khác UserResponseDto (dùng cho
 * user khác, danh sách thành viên…) ở chỗ có thêm `hasPassword`: chỉ chủ tài
 * khoản mới cần biết, và không nên lộ tài khoản nào chưa đặt mật khẩu.
 */
export class MeProfileDto extends UserResponseDto {
  /** False với tài khoản tạo bằng Google chưa đặt mật khẩu (FE đổi form "Đổi" → "Đặt" mật khẩu). */
  hasPassword: boolean;

  constructor(user: UserEntity) {
    super(user);
    this.hasPassword = user.password !== null;
  }
}
