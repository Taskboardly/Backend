import { HttpStatus, Injectable } from '@nestjs/common';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { PaginatedResponse } from '@common/dto/response.dto';
import { PaginationQueryDto } from '@common/dto/pagination-query.dto';
import {
  hashPassword,
  hashToken,
  generateRandomToken,
  comparePassword,
} from '@common/utils/crypto.util';
import { normalizeEmail } from '@common/utils/string.util';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { StorageService } from '@shared/storage/storage.service';
import { UserEntity } from './entities/user.entity';
import { UserResponseDto } from './dto/user-response.dto';
import { UsersRepository } from './repositories/users.repository';

/** Link xác minh email sống 24h; cũng là maxAge cookie `verifySession` (AuthController). */
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

type CreateUserFromGoogleData = {
  email: string;
  displayName?: string;
  avatar?: string | null;
  googleId: string;
};

const USER_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'email',
  'displayName',
] as const;
type UserSortField = (typeof USER_SORT_FIELDS)[number];

@Injectable()
export class UsersService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly storageService: StorageService,
  ) {}

  async create(dto: CreateUserDto): Promise<UserResponseDto> {
    const user = await this.createForRegistration(dto);

    return this.toResponse(user);
  }

  async createForRegistration(dto: CreateUserDto): Promise<UserEntity> {
    const password = await hashPassword(dto.password);

    return await this.usersRepository.createUser({
      email: dto.email,
      displayName: dto.displayName,
      password,
      phone: dto.phone,
    });
  }

  /**
   * Đăng ký lại lên tài khoản CHƯA xác minh: ghi đè tên/mật khẩu/số điện thoại,
   * bỏ Google ID và huỷ token xác minh cũ. Chủ email có thể đăng ký sau khi kẻ
   * khác đã "đặt chỗ" email này với mật khẩu của họ — mọi thông tin đăng nhập
   * cũ phải vô hiệu. Trả null nếu tài khoản vừa được kích hoạt trong lúc đó.
   */
  async replaceRegistration(
    id: number,
    dto: CreateUserDto,
  ): Promise<UserEntity | null> {
    const password = await hashPassword(dto.password);

    return this.usersRepository.replaceRegistration(id, {
      displayName: dto.displayName,
      password,
      phone: dto.phone,
    });
  }

  /**
   * Cấp token xác minh mới: DB chỉ giữ hash + hạn, plaintext trả về để ghép
   * vào link trong mail. Mỗi lần gửi mail là một token mới → link cũ vô hiệu.
   */
  async issueVerifyToken(id: number): Promise<string> {
    const token = generateRandomToken();
    const expiresAt = new Date(Date.now() + VERIFY_TOKEN_TTL_MS);
    await this.usersRepository.issueVerifyToken(
      id,
      hashToken(token),
      expiresAt,
    );

    return token;
  }

  /**
   * Tạo tài khoản từ hồ sơ Google. Vẫn là tài khoản chưa kích hoạt (isActive=false)
   * kèm verifyToken như đăng ký thường: người dùng phải mở mail xác minh trước.
   * Không có mật khẩu; đặt sau qua PUT /me/password hoặc quên mật khẩu.
   */
  createFromGoogle(data: CreateUserFromGoogleData): Promise<UserEntity> {
    return this.usersRepository.createUser({
      email: normalizeEmail(data.email),
      displayName: data.displayName,
      password: null,
      avatar: data.avatar,
      googleId: data.googleId,
    });
  }

  findByGoogleId(googleId: string): Promise<UserEntity | null> {
    return this.usersRepository.findByGoogleId(googleId);
  }

  /**
   * Gắn Google ID vào user đã có. `resetCredentials` dùng khi user đó chưa xác minh
   * email: có thể là người khác đăng ký trước bằng email này với mật khẩu của họ,
   * nên bỏ mật khẩu cũ và cấp verifyToken mới (Google đã xác minh email → người
   * đăng nhập Google mới là chủ).
   */
  async linkGoogleAccount(
    id: number,
    data: { googleId: string; avatar?: string | null },
    options: { resetCredentials?: boolean } = {},
  ): Promise<UserEntity> {
    const user = await this.usersRepository.linkGoogleAccount(id, {
      ...data,
      ...(options.resetCredentials ? { resetCredentials: true } : {}),
    });

    if (!user) {
      this.throwUserNotFound();
    }

    return user;
  }

  async findAll(
    query: PaginationQueryDto,
  ): Promise<PaginatedResponse<UserResponseDto>> {
    const sortBy = this.normalizeSortBy(query.sortBy);
    const result = await this.usersRepository.findPaginatedUsers({
      page: query.page,
      limit: query.limit,
      sortBy,
      sortOrder: query.sortOrder,
    });

    return {
      items: result.items.map((user) => this.toResponse(user)),
      total: result.total,
    };
  }

  async findOne(id: number): Promise<UserResponseDto> {
    const user = await this.findExistingById(id);
    return this.toResponse(user);
  }

  findByEmail(email: string): Promise<UserEntity | null> {
    return this.usersRepository.findByEmail(normalizeEmail(email));
  }

  findByIdForAuth(id: number): Promise<UserEntity | null> {
    return this.usersRepository.findById(id);
  }

  async verifyAccount(id: number, token: string): Promise<UserResponseDto> {
    const user = await this.usersRepository.verifyAccount(id, token);

    if (!user) {
      this.throwUserNotFound();
    }

    return this.toResponse(user);
  }

  async update(id: number, dto: UpdateUserDto): Promise<UserResponseDto> {
    await this.findExistingById(id);

    const user = await this.usersRepository.updateUser(id, {
      displayName: dto.displayName,
      phone: dto.phone,
      isActive: dto.isActive,
    });

    if (!user) {
      this.throwUserNotFound();
    }

    return this.toResponse(user);
  }

  async remove(id: number): Promise<UserResponseDto> {
    await this.findExistingById(id);
    const user = await this.usersRepository.softDelete(id);

    if (!user) {
      this.throwUserNotFound();
    }

    return this.toResponse(user);
  }

  /** Trả entity để MeService dựng MeProfileDto (có `hasPassword`). */
  async updateProfile(
    id: number,
    data: { displayName?: string; avatar?: string; phone?: string },
  ): Promise<UserEntity> {
    const user = await this.usersRepository.updateProfile(id, data);

    if (!user) {
      this.throwUserNotFound();
    }

    return user;
  }

  /**
   * Đổi mật khẩu. Tài khoản tạo bằng Google chưa có mật khẩu thì đây là lần đặt
   * đầu tiên: không có gì để đối chiếu nên bỏ qua `currentPassword` (user đã
   * xác thực bằng JWT). Có mật khẩu rồi thì bắt buộc nhập đúng mật khẩu cũ.
   */
  async changePassword(
    id: number,
    currentPassword: string | undefined,
    newPassword: string,
  ): Promise<void> {
    const user = await this.usersRepository.findActiveById(id);

    if (!user) {
      this.throwUserNotFound();
    }

    if (user.password !== null) {
      const isMatch =
        currentPassword !== undefined &&
        (await comparePassword(currentPassword, user.password));

      if (!isMatch) {
        throw new BusinessException(
          ErrorCode.INVALID_CURRENT_PASSWORD,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const hashed = await hashPassword(newPassword);
    await this.usersRepository.updatePassword(id, hashed);
  }

  setResetPasswordToken(
    id: number,
    token: string,
    expiresAt: Date,
  ): Promise<void> {
    // Chỉ lưu hash; plaintext đi trong mail (AuthService so lại bằng hashToken).
    return this.usersRepository.setResetPasswordToken(
      id,
      hashToken(token),
      expiresAt,
    );
  }

  async resetPassword(id: number, newPassword: string): Promise<void> {
    const hashed = await hashPassword(newPassword);
    await this.usersRepository.resetPassword(id, hashed);
  }

  async findExistingById(id: number): Promise<UserEntity> {
    const user = await this.usersRepository.findActiveById(id);

    if (!user) {
      this.throwUserNotFound();
    }

    return user;
  }

  private normalizeSortBy(sortBy: string): UserSortField {
    return USER_SORT_FIELDS.includes(sortBy as UserSortField)
      ? (sortBy as UserSortField)
      : 'createdAt';
  }

  private toResponse(user: UserEntity): UserResponseDto {
    return new UserResponseDto(this.storageService.withAvatarUrl(user));
  }

  private throwUserNotFound(): never {
    throw new BusinessException(ErrorCode.USER_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
}
