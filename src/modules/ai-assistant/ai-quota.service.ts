import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { RedisService } from '@shared/redis/redis.service';

/** Key sống 48h: đủ qua hết ngày UTC đang đếm rồi Redis tự xoá. */
const QUOTA_KEY_TTL_SECONDS = 48 * 60 * 60;

/**
 * Hạn mức /ai/chat theo user theo ngày (UTC). Throttler chỉ đếm theo IP nên
 * một tài khoản tự đăng ký đổi IP (hoặc chạy script) là gọi liên tục được,
 * mỗi lượt tốn tới 8 vòng tool × AI_MAX_OUTPUT_TOKENS trên model đắt — đây là
 * trần chi phí mà một tài khoản có thể gây ra. AI_DAILY_REQUEST_LIMIT=0 tắt.
 */
@Injectable()
export class AiQuotaService {
  private readonly dailyLimit: number;

  constructor(
    private readonly redis: RedisService,
    configService: ConfigService,
  ) {
    this.dailyLimit = configService.get<number>('ai.dailyRequestLimit') ?? 0;
  }

  /** Tính một lượt cho user; quá hạn mức → 429 AI_QUOTA_EXCEEDED. */
  async consume(userId: number, now: Date = new Date()): Promise<void> {
    if (this.dailyLimit <= 0) {
      return;
    }

    const day = now.toISOString().slice(0, 10);
    const used = await this.redis.incrementWithTtl(
      `ai:quota:${userId}:${day}`,
      QUOTA_KEY_TTL_SECONDS,
    );

    if (used > this.dailyLimit) {
      throw new BusinessException(
        ErrorCode.AI_QUOTA_EXCEEDED,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
