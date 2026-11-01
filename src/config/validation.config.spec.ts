import Joi from 'joi';
import { AppEnv } from '@common/enums/app-env.enum';
import { validationSchema } from './validation.config';

type ValidatedEnv = { NODE_ENV: string };

/**
 * Chỉ cover rule JWT secret theo môi trường; các key khác đều có default
 * hoặc optional nên env tối thiểu chỉ cần hai secret.
 */
describe('validation.config', () => {
  const placeholderEnv = {
    JWT_ACCESS_SECRET: 'change-me-access-secret',
    JWT_REFRESH_SECRET: 'change-me-refresh-secret',
  };
  const accessSecret = 'a'.repeat(32);
  const refreshSecret = 'b'.repeat(32);

  const validate = (env: Record<string, string>) =>
    validationSchema.validate(env, {
      allowUnknown: true,
      abortEarly: false,
    }) as Joi.ValidationResult<ValidatedEnv>;
  const errorKeys = (env: Record<string, string>) =>
    validate(env).error?.details.map((detail) => detail.path.join('.')) ?? [];
  // Joi trả union: nhánh lỗi có value any → chỉ đọc value sau khi chắc không lỗi.
  const validValue = (env: Record<string, string>): ValidatedEnv => {
    const result = validate(env);
    if (result.error) {
      throw result.error;
    }
    return result.value;
  };

  describe('production', () => {
    const prod = {
      NODE_ENV: AppEnv.Production,
      UPLOAD_BASE_URL: 'https://example.com/uploads',
    };

    it('should reject the .env.example placeholder secrets', () => {
      const keys = errorKeys({ ...prod, ...placeholderEnv });

      expect(keys).toContain('JWT_ACCESS_SECRET');
      expect(keys).toContain('JWT_REFRESH_SECRET');
    });

    it('should reject a secret shorter than 32 characters', () => {
      expect(
        errorKeys({
          ...prod,
          JWT_ACCESS_SECRET: 'a'.repeat(31),
          JWT_REFRESH_SECRET: refreshSecret,
        }),
      ).toEqual(['JWT_ACCESS_SECRET']);
    });

    it('should reject a long secret that still contains change-me (case-insensitive)', () => {
      const { error } = validate({
        ...prod,
        JWT_ACCESS_SECRET: accessSecret,
        JWT_REFRESH_SECRET: `CHANGE-ME-${'x'.repeat(30)}`,
      });

      expect(error?.details.map((detail) => detail.path.join('.'))).toEqual([
        'JWT_REFRESH_SECRET',
      ]);
      // Không in giá trị secret ra log khi báo lỗi.
      expect(error?.message).not.toContain('xxxxxxxx');
      expect(error?.message).toContain('placeholder');
    });

    it('should accept two distinct 32-char secrets', () => {
      const value = validValue({
        ...prod,
        JWT_ACCESS_SECRET: accessSecret,
        JWT_REFRESH_SECRET: refreshSecret,
      });

      expect(value.NODE_ENV).toBe(AppEnv.Production);
    });

    it('should reject equal access and refresh secrets', () => {
      const { error } = validate({
        ...prod,
        JWT_ACCESS_SECRET: accessSecret,
        JWT_REFRESH_SECRET: accessSecret,
      });

      expect(error?.details.map((detail) => detail.path.join('.'))).toEqual([
        'JWT_REFRESH_SECRET',
      ]);
      expect(error?.message).toContain('must differ from JWT_ACCESS_SECRET');
    });
  });

  describe('development / test', () => {
    it.each([AppEnv.Development, AppEnv.Test])(
      'should keep accepting the placeholder secrets in %s',
      (nodeEnv) => {
        expect(validate({ NODE_ENV: nodeEnv, ...placeholderEnv }).error).toBe(
          undefined,
        );
      },
    );

    it('should default NODE_ENV to development and accept the placeholders', () => {
      expect(validValue(placeholderEnv).NODE_ENV).toBe(AppEnv.Development);
    });

    it('should still enforce the 16-char minimum outside production', () => {
      expect(
        errorKeys({
          NODE_ENV: AppEnv.Development,
          JWT_ACCESS_SECRET: 'short',
          JWT_REFRESH_SECRET: 'change-me-refresh-secret',
        }),
      ).toEqual(['JWT_ACCESS_SECRET']);
    });

    it('should allow equal secrets outside production', () => {
      expect(
        validate({
          NODE_ENV: AppEnv.Development,
          JWT_ACCESS_SECRET: accessSecret,
          JWT_REFRESH_SECRET: accessSecret,
        }).error,
      ).toBeUndefined();
    });
  });

  describe('storage', () => {
    it('should require UPLOAD_BASE_URL in production with the local driver', () => {
      expect(
        errorKeys({
          NODE_ENV: AppEnv.Production,
          JWT_ACCESS_SECRET: accessSecret,
          JWT_REFRESH_SECRET: refreshSecret,
        }),
      ).toContain('UPLOAD_BASE_URL');
    });

    it('should not require UPLOAD_BASE_URL in production with the s3 driver, but require S3_BUCKET', () => {
      const keys = errorKeys({
        NODE_ENV: AppEnv.Production,
        STORAGE_DRIVER: 's3',
        JWT_ACCESS_SECRET: accessSecret,
        JWT_REFRESH_SECRET: refreshSecret,
      });

      expect(keys).not.toContain('UPLOAD_BASE_URL');
      expect(keys).toContain('S3_BUCKET');
    });
  });
});
