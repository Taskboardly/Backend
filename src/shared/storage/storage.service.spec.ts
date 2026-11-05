import { mkdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageService } from './storage.service';

jest.mock('node:fs/promises', () => ({
  mkdir: jest.fn(),
  writeFile: jest.fn(),
  rm: jest.fn(),
  stat: jest.fn(),
}));

type StorageConfig = {
  driver?: 'local' | 's3';
  uploadBaseUrl?: string;
  s3?: Partial<{
    region: string;
    bucket: string;
    endpoint?: string;
    forcePathStyle: boolean;
    keyPrefix: string;
    publicUrl?: string;
  }>;
};

const makeService = (config: StorageConfig = {}): StorageService => {
  const values: Record<string, unknown> = {
    'storage.driver': config.driver ?? 'local',
    'storage.uploadDir': 'uploads',
    'storage.uploadBaseUrl':
      config.uploadBaseUrl ?? 'http://localhost:8017/uploads',
    'storage.s3': {
      region: 'ap-southeast-2',
      bucket: 'taskboardly-uploads',
      accessKeyId: '',
      secretAccessKey: '',
      forcePathStyle: false,
      keyPrefix: 'attachments',
      ...config.s3,
    },
  };
  const get = (key: string, fallback?: unknown) => values[key] ?? fallback;
  const configService = {
    get: jest.fn(get),
    getOrThrow: jest.fn((key: string) => {
      const value = get(key);
      if (value === undefined) throw new Error(`missing ${key}`);
      return value;
    }),
  } as unknown as ConfigService;

  return new StorageService(configService);
};

describe('StorageService.toPublicUrl', () => {
  it('returns null for an empty key', () => {
    const service = makeService();

    expect(service.toPublicUrl(null)).toBeNull();
    expect(service.toPublicUrl(undefined)).toBeNull();
    expect(service.toPublicUrl('')).toBeNull();
  });

  it('keeps a Google profile picture untouched', () => {
    const service = makeService();
    const google = 'https://lh3.googleusercontent.com/a/photo=s96-c';

    expect(service.toPublicUrl(google)).toBe(google);
  });

  it('drops any other absolute URL instead of serving it (no tracking pixels)', () => {
    const service = makeService();

    expect(service.toPublicUrl('https://evil.example/pixel.gif')).toBeNull();
    expect(service.toPublicUrl('HTTP://cdn.example.com/x.png')).toBeNull();
    expect(service.toPublicUrl('javascript:alert(1)')).toBeNull();
    expect(service.toPublicUrl('data:image/png;base64,AAAA')).toBeNull();
  });

  it('joins the local base url with the key, ignoring trailing/leading slashes', () => {
    const service = makeService({
      uploadBaseUrl: 'https://taskboardly.com/uploads///',
    });

    expect(service.toPublicUrl('a.png')).toBe(
      'https://taskboardly.com/uploads/a.png',
    );
    expect(service.toPublicUrl('/a.png')).toBe(
      'https://taskboardly.com/uploads/a.png',
    );
  });

  it('derives the S3 virtual-hosted url from bucket and region by default', () => {
    const service = makeService({ driver: 's3' });

    expect(service.toPublicUrl('attachments/a.png')).toBe(
      'https://taskboardly-uploads.s3.ap-southeast-2.amazonaws.com/attachments/a.png',
    );
  });

  it('prefers S3_PUBLIC_URL (CDN / custom domain) when set', () => {
    const service = makeService({
      driver: 's3',
      s3: { publicUrl: 'https://files.taskboardly.com/' },
    });

    expect(service.toPublicUrl('attachments/a.png')).toBe(
      'https://files.taskboardly.com/attachments/a.png',
    );
  });

  it('uses the custom endpoint, path-style when required (MinIO)', () => {
    const virtual = makeService({
      driver: 's3',
      s3: { endpoint: 'https://r2.example.com' },
    });
    const pathStyle = makeService({
      driver: 's3',
      s3: { endpoint: 'http://minio:9000/', forcePathStyle: true },
    });

    expect(virtual.toPublicUrl('attachments/a.png')).toBe(
      'https://r2.example.com/attachments/a.png',
    );
    expect(pathStyle.toPublicUrl('attachments/a.png')).toBe(
      'http://minio:9000/taskboardly-uploads/attachments/a.png',
    );
  });
});

describe('StorageService.withAvatarUrl', () => {
  it('maps avatar and keeps the other fields', () => {
    const service = makeService();

    expect(
      service.withAvatarUrl({ id: 1, displayName: 'A', avatar: 'a.png' }),
    ).toEqual({
      id: 1,
      displayName: 'A',
      avatar: 'http://localhost:8017/uploads/a.png',
    });
  });

  it('passes null through for a missing user or avatar', () => {
    const service = makeService();

    expect(service.withAvatarUrl(null)).toBeNull();
    expect(service.withAvatarUrl({ id: 1, avatar: null })).toEqual({
      id: 1,
      avatar: null,
    });
  });
});

describe('StorageService.upload keys', () => {
  const file = {
    filename: 'a.png',
    mimeType: 'image/png',
    buffer: Buffer.from('x'),
  };
  const UUID = '[0-9a-f-]{36}';

  it('stores an attachment in its card folder', async () => {
    const { key } = await makeService().upload({ ...file, folder: 'TASK-12' });

    expect(key).toMatch(new RegExp(`^attachments/TASK-12/${UUID}\\.png$`));
    expect(writeFile).toHaveBeenCalledWith(`uploads/${key}`, file.buffer);
    expect(mkdir).toHaveBeenCalledWith('uploads/attachments/TASK-12', {
      recursive: true,
    });
  });

  it('stores an avatar in its user folder', async () => {
    const { key } = await makeService().upload({
      ...file,
      kind: 'avatar',
      folder: '7',
    });

    expect(key).toMatch(new RegExp(`^avatars/7/${UUID}\\.png$`));
  });

  it('keeps the flat key when no folder is given', async () => {
    const { key } = await makeService().upload(file);

    expect(key).toMatch(new RegExp(`^attachments/${UUID}\\.png$`));
  });

  it('cannot escape the upload directory through the folder', async () => {
    const { key } = await makeService().upload({
      ...file,
      folder: '../../etc',
    });

    expect(key).toMatch(new RegExp(`^attachments/______etc/${UUID}\\.png$`));
  });
});

describe('StorageService.getAccessTarget (local driver)', () => {
  const root = resolve('uploads');
  const statMock = stat as jest.MockedFunction<typeof stat>;

  it('returns the upload root and the key relative to it', async () => {
    statMock.mockResolvedValue({ isFile: () => true } as never);

    const target = await makeService().getAccessTarget(
      'attachments/TASK-12/a.png',
    );

    expect(target).toEqual({
      type: 'local',
      root,
      path: 'attachments/TASK-12/a.png',
    });
    expect(statMock).toHaveBeenCalledWith(
      resolve(root, 'attachments/TASK-12/a.png'),
    );
  });

  it('answers 404 when the file is no longer on disk', async () => {
    statMock.mockRejectedValue(new Error('ENOENT'));

    await expect(
      makeService().getAccessTarget('attachments/gone.png'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 404 for a key that points outside the upload directory', async () => {
    statMock.mockClear();
    statMock.mockResolvedValue({ isFile: () => true } as never);

    await expect(
      makeService().getAccessTarget('../.env'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(statMock).not.toHaveBeenCalled();
  });
});
