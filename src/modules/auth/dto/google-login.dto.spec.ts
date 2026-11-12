import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GoogleLoginDto } from './google-login.dto';

async function validateDto(payload: object) {
  const instance = plainToInstance(GoogleLoginDto, payload);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, errors };
}

describe('GoogleLoginDto', () => {
  it('should pass validation with a non-empty idToken', async () => {
    const { errors } = await validateDto({ idToken: 'eyJhbGciOiJSUzI1NiJ9.x' });

    expect(errors).toHaveLength(0);
  });

  it('should pass validation with only a non-empty accessToken', async () => {
    const { errors } = await validateDto({ accessToken: 'ya29.token' });

    expect(errors).toHaveLength(0);
  });

  it('should fail validation when both tokens are missing', async () => {
    const { errors } = await validateDto({});
    const properties = errors.map((e) => e.property);

    expect(properties).toEqual(
      expect.arrayContaining(['idToken', 'accessToken']),
    );
  });

  it('should fail validation when accessToken is empty', async () => {
    const { errors } = await validateDto({ accessToken: '' });

    expect(errors.some((e) => e.property === 'accessToken')).toBe(true);
  });

  it('should fail validation when idToken is empty', async () => {
    const { errors } = await validateDto({ idToken: '' });

    expect(errors.some((e) => e.property === 'idToken')).toBe(true);
  });

  it('should fail validation when idToken is not a string', async () => {
    const { errors } = await validateDto({ idToken: 123 });

    expect(errors.some((e) => e.property === 'idToken')).toBe(true);
  });

  it('should fail validation when an unknown field is present', async () => {
    const { errors } = await validateDto({ idToken: 'token', extra: true });

    expect(errors.length).toBeGreaterThan(0);
  });
});
