import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CommentType } from '@prisma/client';
import { JwtPayload } from '@/types/jwt-payload.type';
import { BOARD_CONTRIBUTOR_ROLES } from '@modules/boards/board-access.service';
import { CardsService } from '@modules/cards/cards.service';
import { AttachmentsService } from '@modules/attachments/attachments.service';
import { UploadedFile } from '@common/upload';
import {
  NOTIFICATION_EVENTS,
  emitNotificationEvent,
} from '@modules/notifications/notification-events';
import {
  CreateCommentDto,
  ListCommentsQueryDto,
  UpdateCommentDto,
} from './dto/comment.dto';
import {
  CommentListResponseDto,
  CommentResponseDto,
  DeleteCommentResponseDto,
} from './dto/comment-response.dto';
import { StorageService } from '@shared/storage/storage.service';
import { CommentsRepository } from './repositories/comments.repository';
import { buildCommentExcerpt, parseMentionedUserCodes } from './comments.utils';

type CommentRecord = NonNullable<
  Awaited<ReturnType<CommentsRepository['findActiveById']>>
>;

@Injectable()
export class CommentsService {
  constructor(
    private readonly commentsRepository: CommentsRepository,
    private readonly cardsService: CardsService,
    private readonly attachmentsService: AttachmentsService,
    private readonly eventEmitter: EventEmitter2,
    private readonly storageService: StorageService,
  ) {}

  async create(
    user: JwtPayload,
    cardId: number,
    dto: CreateCommentDto,
    files?: UploadedFile[],
  ): Promise<CommentResponseDto> {
    const boardId = await this.cardsService.ensureCardAccessible(
      user,
      cardId,
      BOARD_CONTRIBUTOR_ROLES,
    );

    const content = dto.content?.trim() ?? '';
    if (!content && (!files || files.length === 0)) {
      throw new BadRequestException(
        'Comment must have content or at least one attachment.',
      );
    }

    // Upload trước, tạo comment + attachment cùng lúc (nested write) —
    // nếu upload lỗi thì chưa có gì được ghi vào DB.
    const prepared = await this.attachmentsService.uploadFilesForCard(
      cardId,
      files,
      user.userId,
    );
    let comment: CommentRecord;
    try {
      comment = await this.commentsRepository.create(
        cardId,
        user.userId,
        content,
        prepared,
      );
    } catch (error) {
      await this.attachmentsService.discardUploaded(prepared);
      throw error;
    }

    // Chỉ comment USER đi qua đây; comment SYSTEM (CardHistoryService) gọi thẳng
    // repository nên không bao giờ emit. Comment chỉ có file → excerpt ''.
    emitNotificationEvent(
      this.eventEmitter,
      NOTIFICATION_EVENTS.COMMENT_CREATED,
      {
        commentId: comment.id,
        cardId,
        boardId,
        actorUserId: user.userId,
        excerpt: buildCommentExcerpt(content),
        mentionedUserCodes: parseMentionedUserCodes(content),
      },
    );

    return this.toResponse(comment, user.userId);
  }

  async findByCard(
    user: JwtPayload,
    cardId: number,
    query: ListCommentsQueryDto,
  ): Promise<CommentListResponseDto> {
    await this.cardsService.ensureCardAccessible(user, cardId);
    const result = await this.commentsRepository.findByCard(cardId, query);

    return {
      total: result.total,
      items: result.items.map((comment) =>
        this.toResponse(comment, user.userId),
      ),
    };
  }

  async update(
    user: JwtPayload,
    id: number,
    dto: UpdateCommentDto,
    files?: UploadedFile[],
  ): Promise<CommentResponseDto> {
    const existing = await this.ensureCommentEditable(user, id);

    // `content` là optional: không gửi nghĩa là "giữ nguyên", KHÔNG phải
    // "xoá về rỗng" — tránh xoá mất nội dung cũ khi client chỉ muốn
    // thêm/gỡ attachment mà không đụng vào text.
    const nextContent =
      dto.content !== undefined ? dto.content.trim() : existing.content;

    const removeIds = dto.removeAttachmentIds ?? [];
    const remainingCount = existing.attachments.filter(
      (a) => !removeIds.includes(a.id),
    ).length;
    const newFilesCount = files?.length ?? 0;

    if (!nextContent && remainingCount + newFilesCount === 0) {
      throw new BadRequestException(
        'Comment must have content or at least one attachment.',
      );
    }

    if (dto.content !== undefined) {
      await this.commentsRepository.update(id, nextContent);
    }
    await this.attachmentsService.removeFromComment(
      id,
      dto.removeAttachmentIds,
    );
    await this.attachmentsService.addFilesToComment(
      id,
      existing.cardId,
      files,
      user.userId,
    );

    const updated = await this.commentsRepository.findActiveById(id);
    if (!updated) {
      throw new NotFoundException('Comment not found');
    }

    return this.toResponse(updated, user.userId);
  }

  async remove(
    user: JwtPayload,
    id: number,
  ): Promise<DeleteCommentResponseDto> {
    await this.ensureCommentEditable(user, id);
    await this.commentsRepository.softDelete(id);
    return { deleteResult: 'Comment deleted successfully!' };
  }

  /**
   * Comment chỉ sửa/xoá được khi: còn tồn tại, KHÔNG phải SYSTEM, do chính
   * user tạo, và user vẫn còn quyền đóng góp trên board của card.
   * - SYSTEM là lịch sử thay đổi card do CardHistoryService ghi, đứng tên
   *   người sửa card — nếu chỉ so `userId` thì người đó xoá được dấu vết của
   *   chính mình.
   * - Quyền board phải kiểm lại tại thời điểm sửa: người đã rời board hoặc bị
   *   hạ xuống GUEST không còn được đụng vào comment cũ của họ.
   */
  private async ensureCommentEditable(
    user: JwtPayload,
    id: number,
  ): Promise<CommentRecord> {
    const comment = await this.commentsRepository.findActiveById(id);

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    if (comment.type === CommentType.SYSTEM) {
      throw new ForbiddenException('System comments cannot be modified');
    }

    if (comment.userId !== user.userId) {
      throw new ForbiddenException('You can only modify your own comments');
    }

    await this.cardsService.ensureCardAccessible(
      user,
      comment.cardId,
      BOARD_CONTRIBUTOR_ROLES,
    );

    return comment;
  }

  private toResponse(
    comment: CommentRecord,
    viewerUserId: number,
  ): CommentResponseDto {
    return {
      id: comment.id,
      cardId: comment.cardId,
      content: comment.content,
      type: comment.type,
      user: {
        id: comment.user.id,
        email: comment.user.email,
        displayName: comment.user.displayName,
        avatar: this.storageService.toPublicUrl(comment.user.avatar),
      },
      attachments: comment.attachments.map((attachment) =>
        this.attachmentsService.toResponse(attachment, viewerUserId),
      ),
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
    };
  }
}
