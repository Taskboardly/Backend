import { Injectable } from '@nestjs/common';
import { NotificationChannel, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import {
  PreferenceEntry,
  PreferenceItem,
  PreferenceRow,
} from '../notification.constants';

export const preferenceSelect = {
  userId: true,
  type: true,
  channel: true,
  enabled: true,
} satisfies Prisma.NotificationPreferenceSelect;

/** Bảng là override; không có dòng = DEFAULT_PREFERENCES (D06). */
@Injectable()
export class NotificationPreferencesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Phần 03: một cặp (type, channel) cho nhiều user — lọc IN_APP khi dispatch. */
  findForUsers(
    userIds: number[],
    type: NotificationType,
    channel: NotificationChannel,
  ): Promise<PreferenceRow[]> {
    if (userIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.notificationPreference.findMany({
      where: { userId: { in: userIds }, type, channel },
      select: { userId: true, enabled: true },
    });
  }

  /** Phần 08: mọi dòng của một user (email send, getMerged). */
  findByUser(userId: number): Promise<PreferenceEntry[]> {
    return this.prisma.notificationPreference.findMany({
      where: { userId },
      select: preferenceSelect,
    });
  }

  /** Phần 08: mọi dòng của nhiều user (digest, 1 query). */
  findByUsers(userIds: number[]): Promise<PreferenceEntry[]> {
    if (userIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.notificationPreference.findMany({
      where: { userId: { in: userIds } },
      select: preferenceSelect,
    });
  }

  /** PUT /me/notification-preferences: upsert theo unique (userId, type, channel). */
  async upsertMany(userId: number, items: PreferenceItem[]): Promise<void> {
    if (items.length === 0) {
      return;
    }
    await this.prisma.$transaction(
      items.map((item) =>
        this.prisma.notificationPreference.upsert({
          where: {
            userId_type_channel: {
              userId,
              type: item.type,
              channel: item.channel,
            },
          },
          create: {
            userId,
            type: item.type,
            channel: item.channel,
            enabled: item.enabled,
          },
          update: { enabled: item.enabled },
        }),
      ),
    );
  }
}
