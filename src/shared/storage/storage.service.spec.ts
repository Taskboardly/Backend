import { ConfigService } from '@nestjs/config';
import { StorageService } from './storage.service';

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
  const configService = {
    get: jest.fn((key: string, fallback?: unknown) => values[key] ?? fallback),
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

  it('keeps an absolute URL untouched (Google avatar, legacy data)', () => {
    const service = makeService();
    const google = 'https://lh3.googleusercontent.com/a/photo=s96-c';

    expect(service.toPublicUrl(google)).toBe(google);
    expect(service.toPublicUrl('HTTP://cdn.example.com/x.png')).toBe(
      'HTTP://cdn.example.com/x.png',
    );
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
