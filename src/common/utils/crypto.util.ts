import bcrypt from 'bcrypt';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

const SALT_ROUNDS = 10;

export const hashPassword = (password: string): Promise<string> => {
  return bcrypt.hash(password, SALT_ROUNDS);
};

export const comparePassword = (
  password: string,
  hash: string,
): Promise<boolean> => {
  return bcrypt.compare(password, hash);
};

export const generateRandomToken = (): string => {
  return randomUUID();
};

/**
 * Băm một chiều token dùng một lần (link xác minh mail, đặt lại mật khẩu)
 * trước khi lưu DB — DB lộ thì không dựng lại được link trong mail. Cùng
 * thuật toán với TokenService.hashToken (refresh token).
 */
export const hashToken = (token: string): string => {
  return createHash('sha256').update(token).digest('hex');
};

/**
 * So sánh thời gian hằng cho token/hash: `!==` thoát sớm ở ký tự sai đầu tiên
 * nên đo thời gian phản hồi là dò được dần từng ký tự.
 */
export const safeEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);

  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};
