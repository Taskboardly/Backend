import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { UploadedFile } from '@common/upload';
import { BoardAccessService } from '@modules/boards/board-access.service';
import { StorageService, AccessTarget } from '@shared/storage/storage.service';
import { AttachmentResponseDto } from './dto/attachment-response.dto';
import {
  AttachmentsRepository,
  UploadedAttachmentData,
} from './repositories/attachments.repository';

type AttachmentRecord = {
  id: number;
  fileName: string;
  mimeType: string;
  fileSize: number;
};

export type DownloadTarget = AccessTarget & {
  fileName: string;
  mimeType: string;
};

export type DownloadLink = { u: number; exp: number; sig: string };

/**
 * Link tải sống 1–2 giờ. Hạn làm tròn theo khung giờ để cùng một file cho
 * cùng một người có URL ổn định suốt khung đó (trình duyệt cache được ảnh).
 * FE refetch card/comment (mở lại, focus tab) là nhận link mới.
 */
const DOWNLOAD_LINK_WINDOW_SECONDS = 60 * 60;

@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);
  /** Khoá HMAC riêng cho link tải, dẫn xuất từ JWT access secret (không cần env mới). */
  private readonly linkKey: Buffer;

  constructor(
    private readonly attachmentsRepository: AttachmentsRepository,
    private readonly storageService: StorageService,
    private readonly boardAccessService: BoardAccessService,
    private readonly configService: ConfigService,
  ) {
    this.linkKey = createHmac(
      'sha256',
      this.configService.getOrThrow<string>('jwt.accessSecret'),
    )
      .update('attachment-download-link:v1')
      .digest();
  }

  /**
   * Upload file lên storage và trả metadata sẵn sàng để lưu DB.
   * KHÔNG đụng DB — dùng để ghép vào nested-write khi tạo mới comment/card,
   * đảm bảo record cha + attachment cùng thành công hoặc cùng thất bại,
   * tránh tạo "record mồ côi" nếu upload file lỗi.
   * File của một card (kể cả từ comment) nằm chung thư mục `cardCode`.
   * Caller ghi DB lỗi sau bước này thì gọi `discardUploaded` để dọn file.
   */
  async uploadFiles(
    files: UploadedFile[] | undefined,
    cardCode: string,
    userId: number,
  ): Promise<UploadedAttachmentData[]> {
    if (!files || files.length === 0) return [];

    const prepared: UploadedAttachmentData[] = [];
    try {
      for (const file of files) {
        if (!file.buffer) continue;
        const { key } = await this.storageService.upload({
          filename: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          folder: cardCode,
        });
        prepared.push({
          fileName: file.originalname,
          fileKey: key,
          mimeType: file.mimetype,
          fileSize: file.size,
          uploadedByUserId: userId,
        });
      }
    } catch (error) {
      // Các file trước đã lên storage nhưng sẽ không có bản ghi nào trỏ tới.
      await this.discardUploaded(prepared);
      throw error;
    }
    return prepared;
  }

  /** Như `uploadFiles`, cho nơi chỉ có id của card (comment). */
  async uploadFilesForCard(
    cardId: number,
    files: UploadedFile[] | undefined,
    userId: number,
  ): Promise<UploadedAttachmentData[]> {
    if (!files || files.length === 0) return [];

    const cardCode = await this.attachmentsRepository.findCardCode(cardId);
    if (!cardCode) {
      throw new BusinessException(
        ErrorCode.CARD_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }
    return this.uploadFiles(files, cardCode, userId);
  }

  /**
   * Xoá file vừa upload khi bản ghi sở hữu chúng không được tạo (file sau
   * upload lỗi, ghi DB lỗi) — không để file mồ côi trong thư mục của card.
   */
  async discardUploaded(uploaded: Array<{ fileKey: string }>): Promise<void> {
    await this.deleteStoredFiles(uploaded);
  }

  /** Thêm file mới vào một comment đã tồn tại (dùng khi sửa comment). */
  async addFilesToComment(
    commentId: number,
    cardId: number,
    files: UploadedFile[] | undefined,
    userId: number,
  ): Promise<AttachmentResponseDto[]> {
    const prepared = await this.uploadFilesForCard(cardId, files, userId);
    return this.saveUploaded(prepared, { commentId }, userId);
  }

  /** Thêm file mới vào một ticket đã tồn tại (dùng khi sửa ticket). */
  async addFilesToCard(
    cardId: number,
    cardCode: string,
    files: UploadedFile[] | undefined,
    userId: number,
  ): Promise<AttachmentResponseDto[]> {
    const prepared = await this.uploadFiles(files, cardCode, userId);
    return this.saveUploaded(prepared, { cardId }, userId);
  }

  private async saveUploaded(
    prepared: UploadedAttachmentData[],
    owner: { cardId: number } | { commentId: number },
    userId: number,
  ): Promise<AttachmentResponseDto[]> {
    if (prepared.length === 0) return [];

    try {
      const created = await this.attachmentsRepository.createMany(
        prepared.map((row) => ({ ...row, ...owner })),
      );
      return created.map((attachment) => this.toResponse(attachment, userId));
    } catch (error) {
      await this.discardUploaded(prepared);
      throw error;
    }
  }

  async removeFromComment(commentId: number, ids?: number[]): Promise<void> {
    if (!ids || ids.length === 0) return;
    const removed = await this.attachmentsRepository.findActiveKeysForComment(
      commentId,
      ids,
    );
    await this.attachmentsRepository.softDeleteForComment(commentId, ids);
    await this.deleteStoredFiles(removed);
  }

  async removeFromCard(cardId: number, ids?: number[]): Promise<void> {
    if (!ids || ids.length === 0) return;
    const removed = await this.attachmentsRepository.findActiveKeysForCard(
      cardId,
      ids,
    );
    await this.attachmentsRepository.softDeleteForCard(cardId, ids);
    await this.deleteStoredFiles(removed);
  }

  /**
   * File không còn bản ghi nào dùng (attachment đã soft-delete, hoặc upload
   * xong nhưng không lưu được) chỉ tốn chỗ trong storage → xoá luôn.
   * Lỗi xoá file không làm hỏng request (file mồ côi vô hại, chỉ tốn chỗ): log.
   */
  private async deleteStoredFiles(
    rows: Array<{ fileKey: string }>,
  ): Promise<void> {
    await Promise.all(
      rows.map(async ({ fileKey }) => {
        try {
          await this.storageService.delete(fileKey);
        } catch (error) {
          this.logger.warn(
            `Could not delete stored file ${fileKey}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }),
    );
  }

  /**
   * Kiểm chữ ký link tải, rồi kiểm quyền: người được cấp link phải còn là
   * thành viên board chứa comment/card sở hữu attachment. Trả thông tin để
   * controller stream/redirect file. Response của attachment chỉ trả URL
   * route này, không trả fileKey thật.
   * Lưu ý: với driver local, file vẫn nằm trong thư mục được serve tĩnh
   * ở `/uploads` (dùng cho avatar), nên ai biết đúng key UUIDv4 vẫn tải được
   * không qua kiểm quyền — chấp nhận vì key không đoán được.
   */
  async getDownloadTarget(
    id: number,
    link: DownloadLink,
  ): Promise<DownloadTarget> {
    const userId = this.verifyDownloadLink(id, link);

    const attachment =
      await this.attachmentsRepository.findActiveWithBoardContext(id);
    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    const boardId =
      attachment.card?.boardId ?? attachment.comment?.card.boardId;
    if (!boardId) {
      throw new NotFoundException('Attachment not found');
    }

    await this.boardAccessService.ensureMember(boardId, userId);

    const target = await this.storageService.getAccessTarget(
      attachment.fileKey,
      { mimeType: attachment.mimeType, fileName: attachment.fileName },
    );

    return {
      ...target,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
    };
  }

  /**
   * `viewerUserId`: người sẽ nhận response — link tải được ký cho người này,
   * nên phải là user của request, không phải người upload.
   */
  toResponse(
    attachment: AttachmentRecord,
    viewerUserId: number,
  ): AttachmentResponseDto {
    return {
      id: attachment.id,
      fileName: attachment.fileName,
      fileUrl: this.buildDownloadUrl(attachment.id, viewerUserId),
      mimeType: attachment.mimeType,
      fileSize: attachment.fileSize,
    };
  }

  /**
   * `<a href>` / `<img src>` không gửi được header Authorization (access token
   * chỉ nhận qua Bearer), nên link tự mang danh tính người xem + hạn dùng,
   * ký HMAC. Không dùng cookie để tránh mở lại CSRF.
   */
  private buildDownloadUrl(id: number, userId: number): string {
    const base = this.configService
      .get<string>('app.publicUrl', 'http://localhost:3000')
      .replace(/\/+$/, '');
    const prefix = this.configService
      .get<string>('app.apiPrefix', 'v1')
      .replace(/^\/+|\/+$/g, '');
    const nowSeconds = Math.floor(Date.now() / 1000);
    const exp =
      (Math.floor(nowSeconds / DOWNLOAD_LINK_WINDOW_SECONDS) + 2) *
      DOWNLOAD_LINK_WINDOW_SECONDS;
    const query = new URLSearchParams({
      u: String(userId),
      exp: String(exp),
      sig: this.signDownloadLink(id, userId, exp),
    });
    return `${base}/${prefix}/attachments/${id}/download?${query.toString()}`;
  }

  /** Trả userId được ký trong link; sai chữ ký hoặc hết hạn → 401. */
  private verifyDownloadLink(id: number, link: DownloadLink): number {
    const expected = Buffer.from(this.signDownloadLink(id, link.u, link.exp));
    const actual = Buffer.from(link.sig);
    const valid =
      expected.length === actual.length && timingSafeEqual(expected, actual);

    if (!valid || link.exp * 1000 <= Date.now()) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
        'Invalid or expired download link. Reload the page to get a new one.',
      );
    }
    return link.u;
  }

  private signDownloadLink(id: number, userId: number, exp: number): string {
    return createHmac('sha256', this.linkKey)
      .update(`${id}.${userId}.${exp}`)
      .digest('base64url');
  }
}
