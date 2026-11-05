import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';

// `fileKey` không được chọn ở đây: response luôn trả link qua endpoint
// download có kiểm tra quyền, không lộ URL storage thật (xem AttachmentsService).
export const attachmentSelect = {
  id: true,
  fileName: true,
  mimeType: true,
  fileSize: true,
} satisfies Prisma.AttachmentSelect;

export type UploadedAttachmentData = {
  fileName: string;
  /** Key trong storage (local: `<uuid>.ext`; S3: `attachments/<uuid>.ext`). Không lưu URL. */
  fileKey: string;
  mimeType: string;
  fileSize: number;
  uploadedByUserId?: number;
};

export type CreateAttachmentData = UploadedAttachmentData & {
  cardId?: number;
  commentId?: number;
};

@Injectable()
export class AttachmentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Mã card làm thư mục chứa file trong storage. */
  async findCardCode(cardId: number): Promise<string> {
    const card = await this.prisma.card.findUniqueOrThrow({
      where: { id: cardId },
      select: { cardCode: true },
    });
    return card.cardCode;
  }

  async findCardCodeOfComment(commentId: number): Promise<string> {
    const comment = await this.prisma.comment.findUniqueOrThrow({
      where: { id: commentId },
      select: { card: { select: { cardCode: true } } },
    });
    return comment.card.cardCode;
  }

  createMany(rows: CreateAttachmentData[]) {
    return this.prisma.$transaction(
      rows.map((row) =>
        this.prisma.attachment.create({ data: row, select: attachmentSelect }),
      ),
    );
  }

  softDeleteForComment(commentId: number, ids: number[]) {
    return this.prisma.attachment.updateMany({
      where: { id: { in: ids }, commentId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  }

  softDeleteForCard(cardId: number, ids: number[]) {
    return this.prisma.attachment.updateMany({
      where: { id: { in: ids }, cardId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  }

  /** Key file của các attachment còn sống sắp bị gỡ — để xoá file thật sau soft delete. */
  findActiveKeysForComment(commentId: number, ids: number[]) {
    return this.prisma.attachment.findMany({
      where: { id: { in: ids }, commentId, deletedAt: null },
      select: { id: true, fileKey: true },
    });
  }

  findActiveKeysForCard(cardId: number, ids: number[]) {
    return this.prisma.attachment.findMany({
      where: { id: { in: ids }, cardId, deletedAt: null },
      select: { id: true, fileKey: true },
    });
  }

  findActiveWithBoardContext(id: number) {
    return this.prisma.attachment.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        fileName: true,
        fileKey: true,
        mimeType: true,
        card: { select: { boardId: true } },
        comment: { select: { card: { select: { boardId: true } } } },
      },
    });
  }
}
