import { mock, MockProxy } from 'jest-mock-extended';
import { StorageService } from '@shared/storage/storage.service';

/** Base giả để test nhận ra chỗ quên map avatar: key thô ≠ URL kỳ vọng. */
export const TEST_FILE_BASE = 'https://files.test';

export const publicFileUrl = (key: string | null | undefined): string | null =>
  key ? `${TEST_FILE_BASE}/${key}` : null;

/**
 * StorageService giả cho unit test service. `toPublicUrl` / `withAvatarUrl`
 * ghép TEST_FILE_BASE vào key, nên expectation phải dùng `publicFileUrl(...)`
 * — service nào trả key thô sẽ fail test thay vì lọt ra FE.
 */
export const mockStorageService = (): MockProxy<StorageService> => {
  const storageService = mock<StorageService>();
  storageService.toPublicUrl.mockImplementation(publicFileUrl);
  storageService.withAvatarUrl.mockImplementation(
    (user) =>
      (user ? { ...user, avatar: publicFileUrl(user.avatar) } : user) as never,
  );
  return storageService;
};
