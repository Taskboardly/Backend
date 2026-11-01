import { applyDecorators } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

/**
 * Custom decorator to rate limit an endpoint.
 *
 * @param limit Maximum number of requests allowed within the time window.
 * @param ttlSeconds Time window in seconds (default is 60 seconds).
 */
export function RateLimit(limit: number, ttlSeconds: number = 60) {
  // Môi trường test E2E nhiều worker từ cùng 1 IP: env THROTTLE_LIMIT (xem app.module.ts) cũng nới
  // giới hạn riêng của endpoint lên bằng giá trị đó nếu lớn hơn. Không đặt env = giữ nguyên limit.
  const override = Number(process.env.THROTTLE_LIMIT) || 0;
  const effectiveLimit = override > limit ? override : limit;
  return applyDecorators(
    Throttle({ default: { limit: effectiveLimit, ttl: ttlSeconds * 1000 } }),
  );
}
