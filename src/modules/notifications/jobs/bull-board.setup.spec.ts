import { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import {
  createBullBoardAuthMiddleware,
  extractAccessToken,
  setupBullBoard,
} from './bull-board.setup';

jest.mock('@bull-board/api', () => {
  throw new Error('must not import @bull-board/api when disabled');
});

const request = (headers: Record<string, string>): Request =>
  ({ headers }) as unknown as Request;

describe('bull-board.setup', () => {
  describe('extractAccessToken', () => {
    it('should read the accessToken cookie first', () => {
      expect(
        extractAccessToken(
          request({
            cookie: 'a=1; accessToken=abc',
            authorization: 'Bearer xyz',
          }),
        ),
      ).toBe('abc');
    });

    it('should fall back to the Bearer header', () => {
      expect(extractAccessToken(request({ authorization: 'Bearer xyz' }))).toBe(
        'xyz',
      );
    });

    it('should return null without cookie or bearer', () => {
      expect(extractAccessToken(request({}))).toBeNull();
      expect(
        extractAccessToken(request({ authorization: 'Basic x' })),
      ).toBeNull();
      expect(extractAccessToken(request({ cookie: 'other=1' }))).toBeNull();
    });
  });

  describe('createBullBoardAuthMiddleware', () => {
    const response = () => {
      const res = {
        status: jest.fn(),
        json: jest.fn(),
      };
      res.status.mockReturnValue(res);
      return res as unknown as Response & {
        status: jest.Mock;
        json: jest.Mock;
      };
    };

    it('should call next when the token verifies', async () => {
      const next: NextFunction = jest.fn();
      const res = response();

      await createBullBoardAuthMiddleware(() => Promise.resolve(true))(
        request({ authorization: 'Bearer ok' }),
        res,
        next,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    });

    it('should answer 401 JSON when the token is missing or invalid', async () => {
      const verify = jest.fn().mockResolvedValue(false);
      const middleware = createBullBoardAuthMiddleware(verify);

      const missing = response();
      const next: NextFunction = jest.fn();
      await middleware(request({}), missing, next);
      expect(verify).not.toHaveBeenCalled();

      const invalid = response();
      await middleware(request({ cookie: 'accessToken=bad' }), invalid, next);
      expect(verify).toHaveBeenCalledWith('bad');

      expect(next).not.toHaveBeenCalled();
      expect(missing.status).toHaveBeenCalledWith(401);
      expect(invalid.json).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode: 401 }),
      );
    });
  });

  describe('setupBullBoard', () => {
    it('should not mount anything nor import the package when disabled', async () => {
      const app = {
        use: jest.fn(),
        get: jest.fn(),
      } as unknown as INestApplication;

      await expect(
        setupBullBoard(app, { enabled: false }),
      ).resolves.toBeUndefined();

      expect(app.use).not.toHaveBeenCalled();
      expect(app.get).not.toHaveBeenCalled();
    });
  });
});
