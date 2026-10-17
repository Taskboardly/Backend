import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtPayload } from '@/types/jwt-payload.type';
import { UploadedFile } from '@common/upload';
import { StorageService } from '@shared/storage/storage.service';
import { UsersService } from '@modules/users/users.service';
import {
  NOTIFICATION_EVENTS,
  emitNotificationEvent,
} from '@modules/notifications/notification-events';
import { MeProfileDto } from './dto/me-profile.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';

@Injectable()
export class MeService {
  constructor(
    private readonly usersService: UsersService,
    private readonly storageService: StorageService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async getProfile(user: JwtPayload): Promise<MeProfileDto> {
    const entity = await this.usersService.findExistingById(user.userId);

    return new MeProfileDto(entity);
  }

  async updateProfile(
    user: JwtPayload,
    dto: UpdateProfileDto,
  ): Promise<MeProfileDto> {
    const entity = await this.usersService.updateProfile(user.userId, dto);

    return new MeProfileDto(entity);
  }

  async changePassword(
    user: JwtPayload,
    dto: ChangePasswordDto,
  ): Promise<void> {
    await this.usersService.changePassword(
      user.userId,
      dto.currentPassword,
      dto.newPassword,
    );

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
    const { url } = await this.storageService.upload({
      filename: file.originalname,
      mimeType: file.mimetype,
      buffer: file.buffer!,
    });

    const entity = await this.usersService.updateProfile(user.userId, {
      avatar: url,
    });

    return new MeProfileDto(entity);
  }
}
