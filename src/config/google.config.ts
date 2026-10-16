import { registerAs } from '@nestjs/config';

const parseCsv = (value: string | undefined): string[] => {
  if (!value) {
    return [];
  }

  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

/**
 * Đăng nhập bằng Google (Google Identity Services).
 * `GOOGLE_CLIENT_ID` có thể là nhiều client id cách nhau bằng dấu phẩy (web + mobile);
 * ID token hợp lệ khi `aud` khớp một trong số đó. Để trống → endpoint /auth/google
 * trả GOOGLE_AUTH_NOT_CONFIGURED, phần còn lại của app vẫn chạy bình thường.
 */
export const googleConfig = registerAs('google', () => ({
  clientIds: parseCsv(process.env.GOOGLE_CLIENT_ID),
}));
