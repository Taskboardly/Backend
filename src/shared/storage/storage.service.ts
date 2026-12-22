import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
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
  /**
   * Thư mục trong storage. `avatar` nằm riêng (`avatars/`) vì được <img> nạp
   * thẳng → trên S3 chỉ prefix này cần public; `attachment` (mặc định, prefix
   * S3_KEY_PREFIX) có thể để private, tải qua endpoint có kiểm quyền.
   */
  kind?: 'avatar' | 'attachment';
  /**
   * Thư mục con theo chủ sở hữu: mã card cho attachment, user id cho avatar
   * (`attachments/TASK-12/<uuid>.pdf`, `avatars/7/<uuid>.png`). Key lưu nguyên
   * trong DB nên file cũ ở chỗ cũ vẫn tải được bình thường.
   */
  folder?: string;
};

const AVATAR_PREFIX = 'avatars';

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

/**
 * URL tuyệt đối duy nhất được trả nguyên: ảnh hồ sơ Google (ghi khi đăng nhập
 * Google). Mọi giá trị khác đều coi là key — tránh lưu/trả link ngoài tuỳ ý
 * (tracking pixel) nếu sau này có đường ghi avatar lọt validation.
 */
const GOOGLE_PICTURE_URL = /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i;

export type AccessTarget =
  | { type: 'redirect'; url: string }
  /** `path` tương đối với `root`: gửi bằng `res.sendFile(path, { root })`. */
  | { type: 'local'; root: string; path: string };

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

  // S3 driver
  private readonly s3Options: S3Options;
  private s3Client?: S3Client;

  /** Base URL công khai của driver đang chạy — tính một lần, ghép với key. */
  private readonly publicBase: string;

  constructor(private readonly configService: ConfigService) {
    this.driver = this.configService.get<StorageDriver>(
      'storage.driver',
      'local',
    );

    this.uploadDir = this.configService.get<string>(
      'storage.uploadDir',
      'uploads',
    );
    this.s3Options = this.configService.get<S3Options>('storage.s3', {
      region: 'ap-southeast-1',
      bucket: '',
      accessKeyId: '',
      secretAccessKey: '',
      forcePathStyle: false,
      keyPrefix: 'attachments',
    });

    this.publicBase =
      this.driver === 's3'
        ? this.getS3PublicBase()
        : this.configService
            .getOrThrow<string>('storage.uploadBaseUrl')
            .replace(/\/+$/, '');
  }

  async upload(input: UploadInput): Promise<UploadResult> {
    // Đuôi theo mimetype đã qua allow-list, KHÔNG theo tên gốc client gửi
    // (`x.html` khai image/png sẽ thành `<uuid>.png`, không phải `.html`).
    const ext = resolveStoredExtension(input.mimeType);
    // Key giống nhau ở cả hai driver (`avatars/7/<uuid>.png`, `attachments/TASK-12/<uuid>.png`)
    // để chuyển local → S3 chỉ cần copy thư mục uploads lên bucket, không sửa DB.
    const prefix =
      input.kind === 'avatar' ? AVATAR_PREFIX : this.s3Options.keyPrefix;
    // Không để `/` hay `..` lọt vào key: local driver ghép key thành đường dẫn đĩa.
    const folder = input.folder?.replace(/[^A-Za-z0-9_-]/g, '_');
    const key = [prefix, folder, `${randomUUID()}${ext}`]
      .filter(Boolean)
      .join('/');

    if (this.driver === 's3') {
      return this.uploadToS3(key, input);
    }

    return this.uploadToLocal(key, input);
  }

  private async uploadToLocal(
    key: string,
    input: UploadInput,
  ): Promise<UploadResult> {
    const absolutePath = join(this.uploadDir, key);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, input.buffer);

    return { key, url: this.toPublicUrl(key)! };
  }

  /**
   * Ghép URL công khai từ key lưu trong DB. DB chỉ giữ key nên đổi domain /
   * CDN chỉ cần đổi env (UPLOAD_BASE_URL hoặc S3_PUBLIC_URL). Đổi driver
   * local → S3 thì copy nguyên thư mục uploads lên bucket (key trùng nhau).
   * Ảnh Google (URL tuyệt đối) trả nguyên; URL tuyệt đối khác → null.
   */
  toPublicUrl(key: string | null | undefined): string | null {
    if (!key) return null;
    if (GOOGLE_PICTURE_URL.test(key)) return key;
    if (/^[a-z][a-z0-9+.-]*:/i.test(key)) return null;

    return `${this.publicBase}/${key.replace(/^\/+/, '')}`;
  }

  /** Bản sao của `user` với `avatar` đã ghép thành URL — dùng ở tầng response. */
  withAvatarUrl<T extends { avatar: string | null } | null>(user: T): T {
    if (!user) return user;
    return { ...user, avatar: this.toPublicUrl(user.avatar) };
  }

  /** Key do storage này quản lý (không phải URL ngoài như ảnh hồ sơ Google). */
  isStoredKey(key: string | null | undefined): key is string {
    return (
      !!key &&
      !GOOGLE_PICTURE_URL.test(key) &&
      !/^[a-z][a-z0-9+.-]*:/i.test(key)
    );
  }

  /**
   * Xoá file thật theo key, gọi SAU khi bản ghi tham chiếu đã bị gỡ (soft
   * delete attachment, thay avatar). Không xoá thì file mồ côi tích dần trên
   * đĩa dùng chung với Postgres. Local: bỏ qua nếu file đã không còn.
   */
  async delete(key: string): Promise<void> {
    if (this.driver === 's3') {
      await this.getS3Client().send(
        new DeleteObjectCommand({ Bucket: this.s3Options.bucket, Key: key }),
      );
      return;
    }

    await rm(join(this.uploadDir, key), { force: true });
  }

  private async uploadToS3(
    key: string,
    input: UploadInput,
  ): Promise<UploadResult> {
    const { bucket } = this.s3Options;
    if (!bucket) {
      throw new Error(
        'S3 bucket is not configured. Set S3_BUCKET (and S3 credentials) in the environment.',
      );
    }

    await this.getS3Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: input.buffer,
        ContentType: input.mimeType,
      }),
    );

    return { key, url: this.toPublicUrl(key)! };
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

    // Trả root + đường dẫn tương đối: sendFile chỉ xét phần tương đối nên
    // không lọt ra ngoài thư mục upload và không vướng thư mục dấu chấm ở
    // đường dẫn cha. File không còn trên đĩa → 404 thay vì lỗi 500 từ sendFile.
    const root = resolve(this.uploadDir);
    const absolutePath = resolve(root, key);
    const isFile =
      absolutePath.startsWith(`${root}${sep}`) &&
      (await stat(absolutePath).then(
        (stats) => stats.isFile(),
        () => false,
      ));
    if (!isFile) {
      throw new NotFoundException('File not found');
    }

    return { type: 'local', root, path: relative(root, absolutePath) };
  }

  /**
   * Đọc nội dung file theo key (cho AI đọc file đính kèm). Có trần dung lượng
   * để không nạp file lớn vào bộ nhớ.
   */
  async read(key: string, maxBytes: number): Promise<Buffer> {
    if (this.driver === 's3') {
      const response = await this.getS3Client().send(
        new GetObjectCommand({ Bucket: this.s3Options.bucket, Key: key }),
      );
      if ((response.ContentLength ?? 0) > maxBytes) {
        throw new Error(`File is larger than ${maxBytes} bytes`);
      }
      const bytes = await response.Body?.transformToByteArray();
      if (!bytes) {
        throw new NotFoundException('File not found');
      }
      return Buffer.from(bytes);
    }

    const root = resolve(this.uploadDir);
    const absolutePath = resolve(root, key);
    if (!absolutePath.startsWith(`${root}${sep}`)) {
      throw new NotFoundException('File not found');
    }
    const info = await stat(absolutePath).catch(() => null);
    if (!info?.isFile()) {
      throw new NotFoundException('File not found');
    }
    if (info.size > maxBytes) {
      throw new Error(`File is larger than ${maxBytes} bytes`);
    }
    return readFile(absolutePath);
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
