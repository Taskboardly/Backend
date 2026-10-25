export const DEFAULT_UPLOAD_FIELD_NAME = 'file';
export const DEFAULT_UPLOAD_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
export const DEFAULT_UPLOAD_MAX_FILES = 5;

export const IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export const DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

export const DEFAULT_UPLOAD_MIME_TYPES = [
  ...IMAGE_MIME_TYPES,
  ...DOCUMENT_MIME_TYPES,
] as const;

/**
 * Đuôi file lưu trên storage, suy từ mimetype ĐÃ qua allow-list — không lấy
 * từ tên file client gửi lên. Tên gốc có thể là `x.html` dù khai
 * `image/png`; giữ đuôi gốc thì static server trả về text/html và script
 * chạy trên origin của app. Mimetype không có trong bảng → không có đuôi.
 */
export const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    '.pptx',
  'application/msword': '.doc',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
};

/**
 * Loại file được phép mở inline mà không cần CSP sandbox: ảnh bitmap không
 * chứa script, còn PDF thì viewer của Chrome không chạy trong document bị
 * sandbox. SVG cố ý KHÔNG có ở đây vì trình duyệt thực thi <script> trong
 * SVG mở trực tiếp.
 */
export const INLINE_SAFE_MIME_TYPES: ReadonlySet<string> = new Set([
  ...IMAGE_MIME_TYPES,
  'application/pdf',
]);
