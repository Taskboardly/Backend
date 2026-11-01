import { mock, MockProxy } from 'jest-mock-extended';
import { StorageService } from '@shared/storage/storage.service';

/**
 * StorageService giả cho unit test service: `toPublicUrl` / `withAvatarUrl`
 * trả nguyên key để expectation so sánh thẳng với record, không phụ thuộc
 * base URL. Spec cần URL thật thì tự `mockReturnValue` đè lên.
 */
export const mockStorageService = (): MockProxy<StorageService> => {
  const storageService = mock<StorageService>();
  storageService.toPublicUrl.mockImplementation((key) => key ?? null);
  storageService.withAvatarUrl.mockImplementation((user) => user as never);
  return storageService;
};
