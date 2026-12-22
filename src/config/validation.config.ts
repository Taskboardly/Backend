import Joi from 'joi';
import { AppEnv } from '@common/enums/app-env.enum';

/** Joi không có rule timezone; Intl ném RangeError khi tên IANA sai. */
const timeZone: Joi.CustomValidator<string> = (value, helpers) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return helpers.error('any.invalid');
  }
};

/**
 * Production: secret JWT phải ≥ 32 ký tự và không phải placeholder `change-me`
 * của .env.example (prod không được boot với secret mẫu). Dev/test giữ min(16)
 * để .env local vẫn chạy.
 */
const productionJwtSecret = Joi.string()
  .min(32)
  .pattern(/change-me/i, { invert: true, name: 'placeholder' })
  .messages({
    'string.pattern.invert.name':
      '{{#label}} must not contain the "change-me" placeholder',
  });

export const validationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid(AppEnv.Development, AppEnv.Production, AppEnv.Test)
    .default(AppEnv.Development),
  // Nới rate limit cho E2E nhiều worker cùng IP (app.module.ts + @RateLimit).
  // Cấm ở production: THROTTLE_LIMIT cũng nâng limit riêng của login/register/
  // forgot-password (5/phút) → đặt ở prod là tắt luôn chống brute-force.
  THROTTLE_LIMIT: Joi.number()
    .integer()
    .min(1)
    .when('NODE_ENV', { is: AppEnv.Production, then: Joi.forbidden() }),
  THROTTLE_TTL_MS: Joi.number()
    .integer()
    .min(1000)
    .when('NODE_ENV', { is: AppEnv.Production, then: Joi.forbidden() }),
  APP_NAME: Joi.string().default('nestjs-production-base'),
  PORT: Joi.number().port().default(3000),
  API_PREFIX: Joi.string().default('api/v1'),
  FRONTEND_URL: Joi.string().uri().default('http://localhost:3000'),
  WEBSITE_DOMAIN: Joi.string().uri().optional(),
  APP_PUBLIC_URL: Joi.string().uri().optional(),
  BREVO_API_KEY: Joi.string().allow('').optional(),
  MAIL_SENDER_EMAIL: Joi.string().email().default('no-reply@example.com'),
  MAIL_SENDER_NAME: Joi.string().default('Taskboardly'),
  ADMIN_EMAIL_ADDRESS: Joi.string().email().optional(),
  ADMIN_EMAIL_NAME: Joi.string().optional(),
  CORS_ORIGINS: Joi.string().allow('').default(''),
  LOG_DIR: Joi.string().default('logs'),
  LOG_MAX_FILE_SIZE_BYTES: Joi.number().integer().min(1024).default(10_485_760),
  UPLOAD_DIR: Joi.string().default('uploads'),
  // Production: URL avatar/attachment ghép từ đây — thiếu là mọi link trỏ về localhost.
  UPLOAD_BASE_URL: Joi.string()
    .uri()
    .when('NODE_ENV', {
      is: AppEnv.Production,
      then: Joi.when('STORAGE_DRIVER', {
        is: 's3',
        then: Joi.optional(),
        otherwise: Joi.required(),
      }),
    }),
  STORAGE_DRIVER: Joi.string().valid('local', 's3').default('local'),
  S3_REGION: Joi.string().default('ap-southeast-1'),
  S3_BUCKET: Joi.string()
    .allow('')
    .when('STORAGE_DRIVER', { is: 's3', then: Joi.string().required() }),
  S3_ACCESS_KEY_ID: Joi.string().allow('').optional(),
  S3_SECRET_ACCESS_KEY: Joi.string().allow('').optional(),
  S3_ENDPOINT: Joi.string().uri().allow('').optional(),
  S3_FORCE_PATH_STYLE: Joi.string().valid('true', 'false').optional(),
  S3_KEY_PREFIX: Joi.string().allow('').optional(),
  S3_PUBLIC_URL: Joi.string().uri().allow('').optional(),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .optional(),
  POSTGRES_HOST: Joi.string().hostname().default('localhost'),
  POSTGRES_PORT: Joi.number().port().default(5432),
  POSTGRES_USER: Joi.string().default('postgres'),
  POSTGRES_PASSWORD: Joi.string().allow('').default('postgres'),
  POSTGRES_DB: Joi.string().default('be_02'),
  POSTGRES_SCHEMA: Joi.string().default('public'),
  JWT_ACCESS_SECRET: Joi.string()
    .min(16)
    .required()
    .when('NODE_ENV', { is: AppEnv.Production, then: productionJwtSecret }),
  // Prod: refresh secret phải khác access secret.
  JWT_REFRESH_SECRET: Joi.string()
    .min(16)
    .required()
    .when('NODE_ENV', {
      is: AppEnv.Production,
      then: productionJwtSecret.invalid(Joi.ref('JWT_ACCESS_SECRET')).messages({
        'any.invalid': '{{#label}} must differ from JWT_ACCESS_SECRET',
      }),
    }),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('7d'),
  // Để trống được: app vẫn boot, POST /auth/google báo GOOGLE_AUTH_NOT_CONFIGURED.
  GOOGLE_CLIENT_ID: Joi.string().allow('').optional(),
  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().port().default(6379),
  SOCKET_PATH: Joi.string()
    .pattern(/^\/\S*$/)
    .default('/socket.io'),
  SOCKET_MAX_SOCKETS_PER_USER: Joi.number()
    .integer()
    .min(1)
    .max(100)
    .default(10),
  SOCKET_REDIS_ADAPTER_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_EMAIL_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('true'),
  NOTIFICATION_WORKER_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('true'),
  NOTIFICATION_DIGEST_CRON: Joi.string().default('0 8 * * *'),
  NOTIFICATION_DUE_CRON: Joi.string().default('0 8 * * *'),
  NOTIFICATION_CLEANUP_CRON: Joi.string().default('0 3 * * 0'),
  NOTIFICATION_CRON_TIMEZONE: Joi.string()
    .custom(timeZone)
    .default('Asia/Ho_Chi_Minh'),
  NOTIFICATION_RETENTION_DAYS: Joi.number().integer().min(1).default(90),
  BULL_BOARD_ENABLED: Joi.string().valid('true', 'false').default('false'),
  AI_PROVIDER: Joi.string()
    .valid('claude', 'gemini', 'openai-compatible')
    .default('claude'),
  // Để trống được: app vẫn boot, endpoint AI sẽ báo AI_NOT_CONFIGURED.
  ANTHROPIC_API_KEY: Joi.string().allow('').optional(),
  // Tuỳ chọn: bắt buộc nếu key không gắn workspace (Anthropic trả 400 yêu cầu header).
  ANTHROPIC_WORKSPACE_ID: Joi.string().allow('').optional(),
  // Key + endpoint cho AI_PROVIDER=gemini / openai-compatible.
  // gemini tự dùng endpoint của Google nếu để trống AI_BASE_URL.
  AI_API_KEY: Joi.string().allow('').optional(),
  AI_BASE_URL: Joi.string().uri().allow('').optional(),
  // Để trống → mặc định theo provider (xem ai.config.ts).
  AI_MODEL: Joi.string().allow('').optional(),
  AI_MODEL_LIGHT: Joi.string().allow('').optional(),
  EMBEDDING_API_KEY: Joi.string().allow('').optional(),
  EMBEDDING_BASE_URL: Joi.string().uri().allow('').optional(),
  EMBEDDING_MODEL: Joi.string().allow('').optional(),
  AI_MAX_OUTPUT_TOKENS: Joi.number().integer().min(1024).default(8000),
  // Trần chi phí theo tài khoản: lượt /ai/chat mỗi user mỗi ngày (UTC), 0 = tắt.
  AI_DAILY_REQUEST_LIMIT: Joi.number().integer().min(0).default(200),
});
