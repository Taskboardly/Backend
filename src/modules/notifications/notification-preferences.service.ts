import { HttpStatus, Injectable } from '@nestjs/common';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import {
  PreferenceItemDto,
  PreferencesResponseDto,
  UpdatePreferencesDto,
} from './dto/notification-preference.dto';
import { isEnabled, isUnsupportedPair } from './notification.constants';
import { NotificationPreferencesRepository } from './repositories/notification-preferences.repository';

@Injectable()
export class NotificationPreferencesService {
  constructor(
    private readonly preferencesRepository: NotificationPreferencesRepository,
  ) {}

  /** 17 item theo thứ tự enum NotificationType × [IN_APP, EMAIL], bỏ cặp EMAIL_UNSUPPORTED (D07), merge default (D06). */
  async getMerged(userId: number): Promise<PreferencesResponseDto> {
    const rows = await this.preferencesRepository.findByUser(userId);
    const items = Object.values(NotificationType).flatMap((type) =>
      Object.values(NotificationChannel)
        .filter((channel) => !isUnsupportedPair(type, channel))
        .map((channel) => ({
          type,
          channel,
          enabled: isEnabled(rows, type, channel),
        })),
    );
    return { items, total: items.length };
  }

  /** Partial update: item không gửi giữ nguyên; trùng cặp / cặp không hỗ trợ → 400. */
  async update(
    userId: number,
    dto: UpdatePreferencesDto,
  ): Promise<PreferencesResponseDto> {
    this.ensureValidItems(dto.items);
    await this.preferencesRepository.upsertMany(userId, dto.items);
    return this.getMerged(userId);
  }

  private ensureValidItems(items: PreferenceItemDto[]): void {
    const seen = new Set<string>();
    for (const item of items) {
      const key = `${item.type}:${item.channel}`;
      if (seen.has(key) || isUnsupportedPair(item.type, item.channel)) {
        throw new BusinessException(
          ErrorCode.NOTIFICATION_PREFERENCE_INVALID,
          HttpStatus.BAD_REQUEST,
        );
      }
      seen.add(key);
    }
  }
}
