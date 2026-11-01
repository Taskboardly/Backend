import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { resolveStoredExtension } from '@common/upload/upload.utils';

export type UploadInput = {
  /** Tên gốc client gửi — chỉ để log/debug; đuôi file lưu lấy từ mimeType. */
  filename: string;
  mimeType: string;
  buffer: Buffer;
};

export type AccessTargetOptions = {
  mimeType?: string;
  fileName?: string;
};

export type UploadResult = {
  /** Key lưu DB (local: `<uuid>.png`; S3: `attachments/<uuid>.png`). */
  key: string;
  /** URL công khai ghép từ key — tiện cho caller, KHÔNG lưu DB. */
  url: string;
};

/** URL tuyệt đối (avatar Google, dữ liệu cũ) → giữ nguyên, không ghép base. */
const ABSOLUTE_URL = /^https?:\/\//i;

export type AccessTarget =
  | { type: 'redirect'; url: string }
  | { type: 'local'; absolutePath: string };

type StorageDriver = 'local' | 's3';

type S3Options = {
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint?: string;
  forcePathStyle: boolean;
  keyPrefix: string;
  publicUrl?: string;
};

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly driver: StorageDriver;

  // Local driver
  private readonly uploadDir: string;
  private readonly localBaseUrl: string;

  // S3 driver
  private readonly s3Options: S3Options;
  private s3Client?: S3Client;

  constructor(private readonly configService: ConfigService) {
    this.driver = this.configService.get<StorageDriver>(
      'storage.driver',
      'local',
    );

    this.uploadDir = this.configService.get<string>(
      'storage.uploadDir',
      'uploads',
    );
    this.localBaseUrl = this.configService
      .get<string>('storage.uploadBaseUrl', '/uploads')
      .replace(/\/+$/, '');

    this.s3Options = this.configService.get<S3Options>('storage.s3', {
      region: 'ap-southeast-1',
      bucket: '',
      accessKeyId: '',
      secretAccessKey: '',
      forcePathStyle: false,
      keyPrefix: 'attachments',
    });
  }

  async upload(input: UploadInput): Promise<UploadResult> {
    // Đuôi theo mimetype đã qua allow-list, KHÔNG theo tên gốc client gửi
    // (`x.html` khai image/png sẽ thành `<uuid>.png`, không phải `.html`).
    const ext = resolveStoredExtension(input.mimeType);
    const filename = `${randomUUID()}${ext}`;

    if (this.driver === 's3') {
      return this.uploadToS3(filename, input);
    }

    return this.uploadToLocal(filename, input);
  }

  private async uploadToLocal(
    filename: string,
    input: UploadInput,
  ): Promise<UploadResult> {
    await mkdir(this.uploadDir, { recursive: true });
    await writeFile(join(this.uploadDir, filename), input.buffer);

    return {
      key: filename,
      url: this.toPublicUrl(filename)!,
    };
  }

  /**
   * Ghép URL công khai từ key lưu trong DB. DB chỉ giữ key để đổi domain /
   * CDN / driver (local → S3) chỉ cần đổi env (UPLOAD_BASE_URL, S3_PUBLIC_URL),
   * không phải sửa dữ liệu. Giá trị đã là URL tuyệt đối (avatar Google) thì
   * trả nguyên.
   */
  toPublicUrl(key: string | null | undefined): string | null {
    if (!key) return null;
    if (ABSOLUTE_URL.test(key)) return key;

    const cleanKey = key.replace(/^\/+/, '');
    const base =
      this.driver === 's3' ? this.getS3PublicBase() : this.localBaseUrl;
    return `${base}/${cleanKey}`;
  }

  /** Bản sao của `user` với `avatar` đã ghép thành URL — dùng ở tầng response. */
  withAvatarUrl<T extends { avatar: string | null }>(user: T): T;
  withAvatarUrl<T extends { avatar: string | null }>(user: T | null): T | null;
  withAvatarUrl<T extends { avatar: string | null }>(user: T | null): T | null {
    if (!user) return null;
    return { ...user, avatar: this.toPublicUrl(user.avatar) };
  }

  private async uploadToS3(
    filename: string,
    input: UploadInput,
  ): Promise<UploadResult> {
    const { bucket, keyPrefix } = this.s3Options;
    if (!bucket) {
      throw new Error(
        'S3 bucket is not configured. Set S3_BUCKET (and S3 credentials) in the environment.',
      );
    }

    const key = keyPrefix ? `${keyPrefix}/${filename}` : filename;

    await this.getS3Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: input.buffer,
        ContentType: input.mimeType,
      }),
    );

    return {
      key,
      url: this.toPublicUrl(key)!,
    };
  }

  /**
   * Trả về cách để tải file theo key đã lưu (local path để stream, hoặc
   * presigned URL để redirect). Dùng cho endpoint download có kiểm tra quyền
   * — không lộ URL storage thật (S3 bucket có thể để private).
   */
  async getAccessTarget(
    key: string,
    options: AccessTargetOptions = {},
  ): Promise<AccessTarget> {
    if (this.driver === 's3') {
      // SVG ép tải về như nhánh local (controller không set được header khi
      // redirect, nên gắn vào presigned URL để S3 trả Content-Disposition).
      const forceDownload = options.mimeType === 'image/svg+xml';
      const url = await getSignedUrl(
        this.getS3Client(),
        new GetObjectCommand({
          Bucket: this.s3Options.bucket,
          Key: key,
          ...(forceDownload
            ? {
                ResponseContentDisposition: `attachment; filename="${encodeURIComponent(
                  options.fileName ?? key,
                )}"`,
              }
            : {}),
        }),
        { expiresIn: 300 },
      );
      return { type: 'redirect', url };
    }

    return {
      type: 'local',
      absolutePath: join(process.cwd(), this.uploadDir, key),
    };
  }

  private getS3Client(): S3Client {
    if (!this.s3Client) {
      const { region, endpoint, forcePathStyle, accessKeyId, secretAccessKey } =
        this.s3Options;
      this.s3Client = new S3Client({
        region,
        endpoint,
        forcePathStyle,
        credentials:
          accessKeyId && secretAccessKey
            ? { accessKeyId, secretAccessKey }
            : undefined,
      });
      this.logger.log(
        `S3 storage initialized (region=${region}, bucket=${this.s3Options.bucket})`,
      );
    }
    return this.s3Client;
  }

  private getS3PublicBase(): string {
    const { publicUrl, endpoint, forcePathStyle, bucket, region } =
      this.s3Options;

    if (publicUrl) {
      return publicUrl.replace(/\/+$/, '');
    }

    if (endpoint) {
      const base = endpoint.replace(/\/+$/, '');
      return forcePathStyle ? `${base}/${bucket}` : base;
    }

    return `https://${bucket}.s3.${region}.amazonaws.com`;
  }
}
