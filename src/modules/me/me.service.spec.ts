import { HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { mock, MockProxy } from 'jest-mock-extended';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { UsersService } from '@modules/users/users.service';
import { RefreshTokenRepository } from '@modules/auth/repositories/refresh-token.repository';
import { UploadedFile } from '@common/upload';
import { hashToken } from '@common/utils/crypto.util';
import { StorageService } from '@shared/storage/storage.service';
import { MeService } from './me.service';
import { MeProfileDto } from './dto/me-profile.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { makeJwtPayload } from '../../../test/factories/jwt-payload.factory';
import { makeUserEntity } from '../../../test/factories/user.factory';
import { mockStorageService } from '../../../test/factories/storage.factory';

describe('MeService', () => {
  let service: MeService;
  let usersService: MockProxy<UsersService>;
  let storageService: MockProxy<StorageService>;
  let eventEmitter: MockProxy<EventEmitter2>;
  let refreshTokenRepository: MockProxy<RefreshTokenRepository>;

  beforeEach(() => {
    usersService = mock<UsersService>();
    storageService = mockStorageService();
    eventEmitter = mock<EventEmitter2>();
    eventEmitter.emit.mockReturnValue(true);
    refreshTokenRepository = mock<RefreshTokenRepository>();
    service = new MeService(
      usersService,
      storageService,
      eventEmitter,
      refreshTokenRepository,
    );
  });

  describe('getProfile', () => {
    it('should load the active user by the token id and map it to a MeProfileDto with hasPassword', async () => {
      const user = makeJwtPayload({ userId: 42 });
      const entity = makeUserEntity({ id: 42, email: 'user@example.com' });
      usersService.findExistingById.mockResolvedValue(entity);

      const result = await service.getProfile(user);

      expect(usersService.findExistingById).toHaveBeenCalledWith(42);
      expect(result).toBeInstanceOf(MeProfileDto);
      expect(result).toEqual(
        expect.objectContaining({
          id: 42,
          email: 'user@example.com',
          hasPassword: true,
        }),
      );
      expect(result).not.toHaveProperty('password');
    });

    it('should report hasPassword=false for a Google-created account without a password', async () => {
      const user = makeJwtPayload({ userId: 43 });
      usersService.findExistingById.mockResolvedValue(
        makeUserEntity({ id: 43, password: null, googleId: 'google-sub' }),
      );

      const result = await service.getProfile(user);

      expect(result.hasPassword).toBe(false);
    });
  });

  describe('updateProfile', () => {
    it('should call usersService.updateProfile with the user id and dto and return a MeProfileDto', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const dto: UpdateProfileDto = {
        displayName: 'John Doe',
        phone: '0901234567',
      };
      usersService.updateProfile.mockResolvedValue(
        makeUserEntity({ id: 7, displayName: 'John Doe' }),
      );

      const result = await service.updateProfile(user, dto);

      expect(usersService.updateProfile).toHaveBeenCalledWith(7, dto);
      expect(result).toBeInstanceOf(MeProfileDto);
      expect(result).toEqual(
        expect.objectContaining({
          id: 7,
          displayName: 'John Doe',
          hasPassword: true,
        }),
      );
    });
  });

  describe('changePassword', () => {
    it('should call usersService.changePassword with the user id, currentPassword and newPassword in the correct order', async () => {
      const user = makeJwtPayload({ userId: 13 });
      const dto: ChangePasswordDto = {
        currentPassword: 'oldPassword123',
        newPassword: 'newPassword123',
      };
      usersService.changePassword.mockResolvedValue(undefined);

      const result = await service.changePassword(user, dto);

      expect(usersService.changePassword).toHaveBeenCalledWith(
        13,
        'oldPassword123',
        'newPassword123',
      );
      expect(result).toBeUndefined();
      expect(eventEmitter.emit).toHaveBeenCalledWith('user.session-ended', {
        userId: 13,
        reason: 'PASSWORD_CHANGED',
      });
    });

    it('should revoke every other refresh session but keep the one that changed the password', async () => {
      const user = makeJwtPayload({ userId: 4 });
      usersService.changePassword.mockResolvedValue(undefined);

      await service.changePassword(
        user,
        { currentPassword: 'old', newPassword: 'new-password' },
        { currentRefreshToken: 'current-refresh-jwt' },
      );

      expect(refreshTokenRepository.revokeAllForUser).toHaveBeenCalledWith(4, {
        exceptTokenHash: hashToken('current-refresh-jwt'),
      });
    });

    it('should revoke all refresh sessions when the request carries no refresh cookie', async () => {
      const user = makeJwtPayload({ userId: 4 });
      usersService.changePassword.mockResolvedValue(undefined);

      await service.changePassword(user, {
        currentPassword: 'old',
        newPassword: 'new-password',
      });

      expect(refreshTokenRepository.revokeAllForUser).toHaveBeenCalledWith(4, {
        exceptTokenHash: undefined,
      });
    });

    it('should not revoke sessions when the current password is wrong', async () => {
      const user = makeJwtPayload({ userId: 4 });
      usersService.changePassword.mockRejectedValue(
        new BusinessException(
          ErrorCode.INVALID_CURRENT_PASSWORD,
          HttpStatus.BAD_REQUEST,
        ),
      );

      await expect(
        service.changePassword(user, {
          currentPassword: 'wrong',
          newPassword: 'new-password',
        }),
      ).rejects.toBeInstanceOf(BusinessException);
      expect(refreshTokenRepository.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('should not emit when the current password is wrong', async () => {
      const user = makeJwtPayload({ userId: 13 });
      usersService.changePassword.mockRejectedValue(
        new BusinessException(
          ErrorCode.INVALID_CURRENT_PASSWORD,
          HttpStatus.BAD_REQUEST,
        ),
      );

      await expect(
        service.changePassword(user, {
          currentPassword: 'wrong',
          newPassword: 'newPassword123',
        }),
      ).rejects.toBeInstanceOf(BusinessException);
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });

  describe('uploadAvatar', () => {
    it('should upload the file to storage, store only the key and return the avatar as a public url', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const file = {
        originalname: 'avatar.png',
        mimetype: 'image/png',
        buffer: Buffer.from('fake-image'),
      } as UploadedFile;
      usersService.findExistingById.mockResolvedValue(
        makeUserEntity({ id: 7, avatar: null }),
      );
      storageService.upload.mockResolvedValue({
        key: 'avatar-key.png',
        url: 'https://storage.example.com/avatar-key.png',
      });
      usersService.updateProfile.mockResolvedValue(
        makeUserEntity({ id: 7, avatar: 'avatar-key.png' }),
      );
      storageService.withAvatarUrl.mockImplementation(
        (entity) =>
          ({
            ...entity,
            avatar: 'https://storage.example.com/avatar-key.png',
          }) as never,
      );

      const result = await service.uploadAvatar(user, file);

      expect(storageService.upload).toHaveBeenCalledWith({
        filename: 'avatar.png',
        mimeType: 'image/png',
        buffer: file.buffer,
        kind: 'avatar',
        folder: '7',
      });
      expect(usersService.updateProfile).toHaveBeenCalledWith(7, {
        avatar: 'avatar-key.png',
      });
      expect(result).toBeInstanceOf(MeProfileDto);
      expect(result).toEqual(
        expect.objectContaining({
          id: 7,
          avatar: 'https://storage.example.com/avatar-key.png',
          hasPassword: true,
        }),
      );
      expect(storageService.delete).not.toHaveBeenCalled();
    });

    it('should delete the previous stored avatar file after replacing it', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const file = {
        originalname: 'avatar.png',
        mimetype: 'image/png',
        buffer: Buffer.from('fake-image'),
      } as UploadedFile;
      usersService.findExistingById.mockResolvedValue(
        makeUserEntity({ id: 7, avatar: 'avatars/old.png' }),
      );
      storageService.upload.mockResolvedValue({
        key: 'avatars/new.png',
        url: 'https://storage.example.com/avatars/new.png',
      });
      usersService.updateProfile.mockResolvedValue(
        makeUserEntity({ id: 7, avatar: 'avatars/new.png' }),
      );
      storageService.isStoredKey.mockReturnValue(true);

      await service.uploadAvatar(user, file);

      expect(storageService.delete).toHaveBeenCalledWith('avatars/old.png');
    });

    it('should still return the new profile when deleting the previous avatar fails', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const file = {
        originalname: 'avatar.png',
        mimetype: 'image/png',
        buffer: Buffer.from('fake-image'),
      } as UploadedFile;
      usersService.findExistingById.mockResolvedValue(
        makeUserEntity({ id: 7, avatar: 'avatars/old.png' }),
      );
      storageService.upload.mockResolvedValue({
        key: 'avatars/7/new.png',
        url: 'https://storage.example.com/avatars/7/new.png',
      });
      usersService.updateProfile.mockResolvedValue(
        makeUserEntity({ id: 7, avatar: 'avatars/7/new.png' }),
      );
      storageService.isStoredKey.mockReturnValue(true);
      storageService.delete.mockRejectedValue(new Error('s3 down'));

      const result = await service.uploadAvatar(user, file);

      expect(storageService.delete).toHaveBeenCalledWith('avatars/old.png');
      expect(result).toBeInstanceOf(MeProfileDto);
    });

    it('should leave a Google profile picture URL alone when replacing it', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const file = {
        originalname: 'avatar.png',
        mimetype: 'image/png',
        buffer: Buffer.from('fake-image'),
      } as UploadedFile;
      usersService.findExistingById.mockResolvedValue(
        makeUserEntity({
          id: 7,
          avatar: 'https://lh3.googleusercontent.com/a/photo',
        }),
      );
      storageService.upload.mockResolvedValue({
        key: 'avatars/new.png',
        url: 'https://storage.example.com/avatars/new.png',
      });
      usersService.updateProfile.mockResolvedValue(
        makeUserEntity({ id: 7, avatar: 'avatars/new.png' }),
      );
      storageService.isStoredKey.mockReturnValue(false);

      await service.uploadAvatar(user, file);

      expect(storageService.delete).not.toHaveBeenCalled();
    });
  });
});
