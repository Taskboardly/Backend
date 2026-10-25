import { ServerResponse } from 'node:http';
import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import {
  DEFAULT_UPLOAD_MAX_FILE_SIZE_BYTES,
  DEFAULT_UPLOAD_MIME_TYPES,
  INLINE_SAFE_MIME_TYPES,
  MIME_EXTENSIONS,
} from './upload.constants';
import {
  UploadedFile,
  UploadFileFilter,
  UploadMulterOptions,
  UploadValidationOptions,
} from './upload.types';

export const normalizeUploadOptions = (
  options: UploadValidationOptions = {},
): Required<UploadValidationOptions> => ({
  required: options.required ?? true,
  maxSizeBytes: options.maxSizeBytes ?? DEFAULT_UPLOAD_MAX_FILE_SIZE_BYTES,
  allowedMimeTypes: options.allowedMimeTypes ?? DEFAULT_UPLOAD_MIME_TYPES,
});

export const createUploadFileFilter = (
  allowedMimeTypes: readonly string[] = DEFAULT_UPLOAD_MIME_TYPES,
): UploadFileFilter => {
  return (_request, file, callback) => {
    if (allowedMimeTypes.includes(file.mimetype)) {
      callback(null, true);
      return;
    }

    callback(
      new BusinessException(
        ErrorCode.FILE_TYPE_UNSUPPORTED,
        HttpStatus.BAD_REQUEST,
        `Unsupported file type: ${file.mimetype}`,
      ),
      false,
    );
  };
};

export const createMulterOptions = (
  options: UploadValidationOptions & { maxFiles?: number } = {},
): UploadMulterOptions => {
  const normalized = normalizeUploadOptions(options);

  return {
    limits: {
      fileSize: normalized.maxSizeBytes,
      files: options.maxFiles,
    },
    fileFilter: createUploadFileFilter(normalized.allowedMimeTypes),
  };
};

export const validateUploadedFile = (
  file: UploadedFile | undefined,
  options: UploadValidationOptions = {},
): UploadedFile | undefined => {
  const normalized = normalizeUploadOptions(options);

  if (!file) {
    if (normalized.required) {
      throw new BusinessException(
        ErrorCode.FILE_REQUIRED,
        HttpStatus.BAD_REQUEST,
      );
    }

    return undefined;
  }

  if (file.size > normalized.maxSizeBytes) {
    throw new BusinessException(
      ErrorCode.FILE_TOO_LARGE,
      HttpStatus.BAD_REQUEST,
      `File size must be <= ${normalized.maxSizeBytes} bytes.`,
    );
  }

  if (!normalized.allowedMimeTypes.includes(file.mimetype)) {
    throw new BusinessException(
      ErrorCode.FILE_TYPE_UNSUPPORTED,
      HttpStatus.BAD_REQUEST,
      `Unsupported file type: ${file.mimetype}`,
    );
  }

  return file;
};

export const validateUploadedFiles = (
  files: UploadedFile[] | undefined,
  options: UploadValidationOptions & { maxFiles?: number } = {},
): UploadedFile[] => {
  const normalized = normalizeUploadOptions(options);

  if (!files || files.length === 0) {
    if (normalized.required) {
      throw new BusinessException(
        ErrorCode.FILE_REQUIRED,
        HttpStatus.BAD_REQUEST,
      );
    }

    return [];
  }

  if (options.maxFiles !== undefined && files.length > options.maxFiles) {
    throw new BusinessException(
      ErrorCode.FILE_MAX_COUNT_EXCEEDED,
      HttpStatus.BAD_REQUEST,
      `Maximum ${options.maxFiles} files allowed.`,
    );
  }

  return files.map((file) => validateUploadedFile(file, options)!);
};

/**
 * Đuôi file để lưu trên storage theo mimetype đã kiểm (xem MIME_EXTENSIONS).
 * Bỏ tham số (`; charset=...`) và không phân biệt hoa thường; mimetype lạ →
 * chuỗi rỗng để file không bao giờ được serve như HTML/script.
 */
const normalizeMimeType = (mimeType: string): string =>
  mimeType.split(';')[0].trim().toLowerCase();

export const resolveStoredExtension = (mimeType: string): string =>
  MIME_EXTENSIONS[normalizeMimeType(mimeType)] ?? '';

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(MIME_EXTENSIONS).map(([mime, ext]) => [ext, mime]),
  );

/**
 * Ngược lại của `resolveStoredExtension`: đuôi đã lưu → mimetype, dùng khi
 * static server chỉ biết đường dẫn file. Đuôi lạ → chuỗi rỗng.
 */
export const mimeTypeForStoredExtension = (ext: string): string =>
  EXTENSION_MIME_TYPES[ext.trim().toLowerCase()] ?? '';

/**
 * Header cho response trả file do người dùng upload (static `/uploads` và
 * route download):
 * - `nosniff`: trình duyệt không được đoán lại Content-Type.
 * - CORP `cross-origin`: avatar/thumbnail được nạp bằng <img> từ origin FE
 *   (dev tách port, hoặc prod không đi qua Next rewrite); helmet mặc định
 *   `same-origin` sẽ chặn.
 * - CSP sandbox cho mọi loại trừ ảnh bitmap và PDF (INLINE_SAFE_MIME_TYPES):
 *   SVG/HTML có lọt vào cũng không chạy được script trên origin này.
 */
export const applyUserFileHeaders = (
  res: ServerResponse,
  mimeType: string,
): void => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (!INLINE_SAFE_MIME_TYPES.has(normalizeMimeType(mimeType))) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  }
};
