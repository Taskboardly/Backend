import { AppEnv } from '@common/enums/app-env.enum';
import { resolveCorsOrigin } from './cors.util';

describe('resolveCorsOrigin', () => {
  it('should return the configured list as-is in production, even when empty', () => {
    expect(resolveCorsOrigin(AppEnv.Production, ['https://a.com'])).toEqual([
      'https://a.com',
    ]);
    expect(resolveCorsOrigin(AppEnv.Production, [])).toEqual([]);
  });

  it('should return the configured list in development when one is given', () => {
    expect(
      resolveCorsOrigin(AppEnv.Development, ['http://localhost:3000']),
    ).toEqual(['http://localhost:3000']);
  });

  it('should reflect any origin in development or test when the list is empty', () => {
    expect(resolveCorsOrigin(AppEnv.Development, [])).toBe(true);
    expect(resolveCorsOrigin(AppEnv.Test, [])).toBe(true);
  });
});
