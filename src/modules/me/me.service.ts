import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtPayload } from '@/types/jwt-payload.type';
import { UploadedFile } from '@common/upload';
import { hashToken } from '@common/utils/crypto.util';
import { StorageService } from '@shared/storage/storage.service';
import { RefreshTokenRepository } from '@modules/auth/repositories/refresh-token.repository';
import { UsersService } from '@modules/users/users.service';
import { UserEntity } from '@modules/users/entities/user.entity';
import {
  NOTIFICATION_EVENTS,
  emitNotificationEvent,
} from '@modules/notifications/notification-events';
import { MeProfileDto } from './dto/me-profile.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';

@Injectable()
export class MeService {
  private readonly logger = new Logger(MeService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly storageService: StorageService,
    private readonly eventEmitter: EventEmitter2,
    private readonly refreshTokenRepository: RefreshTokenRepository,
  ) {}

  async getProfile(user: JwtPayload): Promise<MeProfileDto> {
    const entity = await this.usersService.findExistingById(user.userId);

    return this.toProfile(entity);
  }

  async updateProfile(
    user: JwtPayload,
    dto: UpdateProfileDto,
  ): Promise<MeProfileDto> {
    const entity = await this.usersService.updateProfile(user.userId, dto);

    return this.toProfile(entity);
  }

  async changePassword(
    user: JwtPayload,
    dto: ChangePasswordDto,
    options: { currentRefreshToken?: string } = {},
  ): Promise<void> {
    await this.usersService.changePassword(
      user.userId,
      dto.currentPassword,
      dto.newPassword,
    );

    // Đổi mật khẩu = nghi ngờ lộ tài khoản: thu hồi mọi refresh session khác
    // (thiết bị lạ không refresh được nữa), giữ đúng phiên đang đổi.
    await this.refreshTokenRepository.revokeAllForUser(user.userId, {
      exceptTokenHash: options.currentRefreshToken
        ? hashToken(options.currentRefreshToken)
        : undefined,
    });

    // Chỉ tới đây khi mật khẩu cũ đúng và đã ghi DB → user đã xác thực, không ai giả được.
    emitNotificationEvent(
      this.eventEmitter,
      NOTIFICATION_EVENTS.USER_SESSION_ENDED,
      { userId: user.userId, reason: 'PASSWORD_CHANGED' },
    );
  }

  async uploadAvatar(
    user: JwtPayload,
    file: UploadedFile,
  ): Promise<MeProfileDto> {
    const previous = await this.usersService.findExistingById(user.userId);

    // DB chỉ lưu key; URL ghép lúc trả response (xem StorageService.toPublicUrl).
    const { key } = await this.storageService.upload({
      filename: file.originalname,
      mimeType: file.mimetype,
      buffer: file.buffer!,
      kind: 'avatar',
      folder: String(user.userId),
    });

    const entity = await this.usersService.updateProfile(user.userId, {
      avatar: key,
    });

    // Avatar cũ do storage mình quản lý (không phải ảnh Google) giờ không còn ai
    // tham chiếu → xoá file thật, không để rác đầy đĩa dùng chung với Postgres.
    if (
      previous.avatar !== key &&
      this.storageService.isStoredKey(previous.avatar)
    ) {
      // Avatar mới đã lưu xong: lỗi dọn file cũ không được làm hỏng request
      // (file mồ côi vô hại, chỉ tốn chỗ) → chỉ log.
      try {
        await this.storageService.delete(previous.avatar);
      } catch (error) {
        this.logger.warn(
          `Could not delete previous avatar of user ${user.userId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return this.toProfile(entity);
  }

  private toProfile(entity: UserEntity): MeProfileDto {
    return new MeProfileDto(this.storageService.withAvatarUrl(entity));
  }
}
