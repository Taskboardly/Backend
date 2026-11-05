import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CommentType } from '@prisma/client';
import { mock, MockProxy } from 'jest-mock-extended';
import { NOTIFICATION_EVENTS } from '@modules/notifications/notification-events';
import { CardsService } from '@modules/cards/cards.service';
import { AttachmentsService } from '@modules/attachments/attachments.service';
import { BOARD_CONTRIBUTOR_ROLES } from '@modules/boards/board-access.service';
import { CommentsService } from './comments.service';
import { CommentsRepository } from './repositories/comments.repository';
import { makeJwtPayload } from '../../../test/factories/jwt-payload.factory';
import { makeCommentRecord } from '../../../test/factories/comment.factory';
import { StorageService } from '@shared/storage/storage.service';
import { mockStorageService } from '../../../test/factories/storage.factory';

describe('CommentsService', () => {
  let service: CommentsService;
  let commentsRepository: MockProxy<CommentsRepository>;
  let cardsService: MockProxy<CardsService>;
  let attachmentsService: MockProxy<AttachmentsService>;
  let eventEmitter: MockProxy<EventEmitter2>;
  let storageService: MockProxy<StorageService>;

  beforeEach(() => {
    eventEmitter = mock<EventEmitter2>();
    eventEmitter.emit.mockReturnValue(true);
    commentsRepository = mock<CommentsRepository>();
    cardsService = mock<CardsService>();
    attachmentsService = mock<AttachmentsService>();
    storageService = mockStorageService();
    attachmentsService.uploadFilesForCard.mockResolvedValue([]);
    attachmentsService.addFilesToComment.mockResolvedValue([]);
    attachmentsService.removeFromComment.mockResolvedValue(undefined);
    attachmentsService.toResponse.mockImplementation((a) => ({
      id: a.id,
      fileName: a.fileName,
      fileUrl: `http://localhost/v1/attachments/${a.id}/download`,
      mimeType: a.mimeType,
      fileSize: a.fileSize,
    }));
    service = new CommentsService(
      commentsRepository,
      cardsService,
      attachmentsService,
      eventEmitter,
      storageService,
    );
  });

  describe('create', () => {
    it('should throw when the card is not accessible to the user', async () => {
      const user = makeJwtPayload();
      cardsService.ensureCardAccessible.mockRejectedValue(
        new NotFoundException('Card not found'),
      );

      await expect(
        service.create(user, 1, { content: 'Hello' }),
      ).rejects.toThrow(NotFoundException);
      expect(commentsRepository.create).not.toHaveBeenCalled();
    });

    it('should create the comment and return the mapped response when the card is accessible', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const record = makeCommentRecord({ id: 5, cardId: 1, content: 'Hello' });
      cardsService.ensureCardAccessible.mockResolvedValue(1);
      commentsRepository.create.mockResolvedValue(record);

      const result = await service.create(user, 1, { content: 'Hello' });

      expect(cardsService.ensureCardAccessible).toHaveBeenCalledWith(
        user,
        1,
        BOARD_CONTRIBUTOR_ROLES,
      );
      expect(attachmentsService.uploadFilesForCard).toHaveBeenCalledWith(
        1,
        undefined,
        7,
      );
      expect(commentsRepository.create).toHaveBeenCalledWith(1, 7, 'Hello', []);
      expect(result).toEqual({
        id: record.id,
        cardId: record.cardId,
        content: record.content,
        type: record.type,
        user: {
          id: record.user.id,
          email: record.user.email,
          displayName: record.user.displayName,
          avatar: record.user.avatar,
        },
        attachments: [],
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });
    });

    it('should upload files and pass the prepared attachments to the repository', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const record = makeCommentRecord({ id: 5, cardId: 1, content: 'Hello' });
      const prepared = [
        {
          fileName: 'a.png',
          fileKey: 'key-a',
          mimeType: 'image/png',
          fileSize: 10,
          uploadedByUserId: 7,
        },
      ];
      cardsService.ensureCardAccessible.mockResolvedValue(1);
      attachmentsService.uploadFilesForCard.mockResolvedValue(prepared);
      commentsRepository.create.mockResolvedValue(record);
      const files = [{ originalname: 'a.png' }] as never;

      await service.create(user, 1, { content: 'Hello' }, files);

      expect(attachmentsService.uploadFilesForCard).toHaveBeenCalledWith(
        1,
        files,
        7,
      );
      expect(commentsRepository.create).toHaveBeenCalledWith(
        1,
        7,
        'Hello',
        prepared,
      );
    });

    it('should remove the uploaded files when saving the comment fails', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const prepared = [
        {
          fileName: 'a.png',
          fileKey: 'attachments/TASK-1/a.png',
          mimeType: 'image/png',
          fileSize: 10,
          uploadedByUserId: 7,
        },
      ];
      cardsService.ensureCardAccessible.mockResolvedValue(1);
      attachmentsService.uploadFilesForCard.mockResolvedValue(prepared);
      commentsRepository.create.mockRejectedValue(new Error('db down'));

      await expect(
        service.create(user, 1, { content: 'Hello' }, [
          { originalname: 'a.png' },
        ] as never),
      ).rejects.toThrow('db down');
      expect(attachmentsService.discardUploaded).toHaveBeenCalledWith(prepared);
    });

    it('should throw when there is no content and no attachment', async () => {
      const user = makeJwtPayload({ userId: 7 });
      cardsService.ensureCardAccessible.mockResolvedValue(1);

      await expect(service.create(user, 1, { content: '  ' })).rejects.toThrow(
        'Comment must have content or at least one attachment.',
      );
      expect(commentsRepository.create).not.toHaveBeenCalled();
    });

    it('should not throw when there is no content but a file is attached', async () => {
      const user = makeJwtPayload({ userId: 7 });
      const record = makeCommentRecord({ id: 5, content: '' });
      cardsService.ensureCardAccessible.mockResolvedValue(1);
      commentsRepository.create.mockResolvedValue(record);
      const files = [{ originalname: 'a.png' }] as never;

      await expect(
        service.create(user, 1, { content: '  ' }, files),
      ).resolves.toBeDefined();
    });
  });

  describe('findByCard', () => {
    it('should throw when the card is not accessible to the user', async () => {
      const user = makeJwtPayload();
      cardsService.ensureCardAccessible.mockRejectedValue(
        new ForbiddenException('Not a member'),
      );

      await expect(
        service.findByCard(user, 1, { skip: 0, limit: 20 }),
      ).rejects.toThrow(ForbiddenException);
      expect(commentsRepository.findByCard).not.toHaveBeenCalled();
    });

    it('should return total and mapped items when the card is accessible', async () => {
      const user = makeJwtPayload();
      const recordA = makeCommentRecord({ id: 1 });
      const recordB = makeCommentRecord({ id: 2 });
      cardsService.ensureCardAccessible.mockResolvedValue(1);
      commentsRepository.findByCard.mockResolvedValue({
        total: 2,
        items: [recordA, recordB],
      });
      const query = { skip: 0, limit: 20 };

      const result = await service.findByCard(user, 1, query);

      expect(commentsRepository.findByCard).toHaveBeenCalledWith(1, query);
      expect(result.total).toBe(2);
      expect(result.items).toHaveLength(2);
      expect(result.items[0]).toEqual(
        expect.objectContaining({ id: 1, content: recordA.content }),
      );
      expect(result.items[1]).toEqual(
        expect.objectContaining({ id: 2, content: recordB.content }),
      );
    });

    it('should return an empty items array when there are no comments', async () => {
      const user = makeJwtPayload();
      cardsService.ensureCardAccessible.mockResolvedValue(1);
      commentsRepository.findByCard.mockResolvedValue({ total: 0, items: [] });

      const result = await service.findByCard(user, 1, { skip: 0, limit: 20 });

      expect(result).toEqual({ total: 0, items: [] });
    });
  });

  describe('update', () => {
    it('should throw NotFoundException when the comment does not exist', async () => {
      const user = makeJwtPayload();
      commentsRepository.findActiveById.mockResolvedValue(null);

      await expect(
        service.update(user, 1, { content: 'Updated' }),
      ).rejects.toThrow(new NotFoundException('Comment not found'));
      expect(commentsRepository.update).not.toHaveBeenCalled();
    });

    it('should throw ForbiddenException when the comment belongs to another user', async () => {
      const user = makeJwtPayload({ userId: 1 });
      commentsRepository.findActiveById.mockResolvedValue(
        makeCommentRecord({ id: 5, userId: 2 }),
      );

      await expect(
        service.update(user, 5, { content: 'Updated' }),
      ).rejects.toThrow(
        new ForbiddenException('You can only modify your own comments'),
      );
      expect(commentsRepository.update).not.toHaveBeenCalled();
    });

    it('should refuse to edit a SYSTEM (card history) comment', async () => {
      const user = makeJwtPayload({ userId: 1 });
      commentsRepository.findActiveById.mockResolvedValue(
        makeCommentRecord({ id: 5, userId: 1, type: CommentType.SYSTEM }),
      );

      await expect(
        service.update(user, 5, { content: 'Rewritten history' }),
      ).rejects.toThrow(
        new ForbiddenException('System comments cannot be modified'),
      );
      expect(commentsRepository.update).not.toHaveBeenCalled();
    });

    it('should re-check that the owner can still contribute to the board before editing', async () => {
      const user = makeJwtPayload({ userId: 1 });
      commentsRepository.findActiveById.mockResolvedValue(
        makeCommentRecord({ id: 5, userId: 1, cardId: 9 }),
      );
      cardsService.ensureCardAccessible.mockRejectedValue(
        new NotFoundException('Card not found'),
      );

      await expect(
        service.update(user, 5, { content: 'Updated' }),
      ).rejects.toThrow(NotFoundException);
      expect(cardsService.ensureCardAccessible).toHaveBeenCalledWith(
        user,
        9,
        BOARD_CONTRIBUTOR_ROLES,
      );
      expect(commentsRepository.update).not.toHaveBeenCalled();
    });

    it('should update and return the mapped response when the user owns the comment', async () => {
      const user = makeJwtPayload({ userId: 1 });
      const existing = makeCommentRecord({ id: 5, userId: 1, content: 'Old' });
      const updated = makeCommentRecord({
        id: 5,
        userId: 1,
        content: 'Updated',
      });
      commentsRepository.findActiveById
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(updated);

      const result = await service.update(user, 5, { content: 'Updated' });

      expect(commentsRepository.update).toHaveBeenCalledWith(5, 'Updated');
      expect(result).toEqual(
        expect.objectContaining({ id: 5, content: 'Updated' }),
      );
    });

    it('should preserve the existing content when content is omitted from the request', async () => {
      const user = makeJwtPayload({ userId: 1 });
      const existing = makeCommentRecord({
        id: 5,
        userId: 1,
        content: 'Existing text',
      });
      commentsRepository.findActiveById
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(existing);
      const files = [{ originalname: 'a.png' }] as never;

      await service.update(user, 5, {}, files);

      expect(commentsRepository.update).not.toHaveBeenCalled();
      expect(attachmentsService.addFilesToComment).toHaveBeenCalledWith(
        5,
        existing.cardId,
        files,
        1,
      );
    });

    it('should allow explicitly clearing content when attachments remain', async () => {
      const user = makeJwtPayload({ userId: 1 });
      const existing = makeCommentRecord({
        id: 5,
        userId: 1,
        content: 'Existing text',
        attachments: [
          { id: 1, fileName: 'a.png', mimeType: 'image/png', fileSize: 10 },
        ],
      });
      commentsRepository.findActiveById
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(existing);

      await service.update(user, 5, { content: '' });

      expect(commentsRepository.update).toHaveBeenCalledWith(5, '');
    });

    it('should throw BadRequestException when the update would leave the comment fully empty', async () => {
      const user = makeJwtPayload({ userId: 1 });
      const existing = makeCommentRecord({
        id: 5,
        userId: 1,
        content: 'Existing text',
        attachments: [
          { id: 1, fileName: 'a.png', mimeType: 'image/png', fileSize: 10 },
        ],
      });
      commentsRepository.findActiveById.mockResolvedValueOnce(existing);

      await expect(
        service.update(user, 5, { content: '', removeAttachmentIds: [1] }),
      ).rejects.toThrow(BadRequestException);
      expect(commentsRepository.update).not.toHaveBeenCalled();
      expect(attachmentsService.removeFromComment).not.toHaveBeenCalled();
    });

    it('should not throw when removing all attachments but a new file is attached', async () => {
      const user = makeJwtPayload({ userId: 1 });
      const existing = makeCommentRecord({
        id: 5,
        userId: 1,
        content: 'Existing text',
        attachments: [
          { id: 1, fileName: 'a.png', mimeType: 'image/png', fileSize: 10 },
        ],
      });
      commentsRepository.findActiveById
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(existing);
      const files = [{ originalname: 'b.png' }] as never;

      await expect(
        service.update(
          user,
          5,
          { content: '', removeAttachmentIds: [1] },
          files,
        ),
      ).resolves.toBeDefined();
    });
  });

  describe('remove', () => {
    it('should throw NotFoundException when the comment does not exist', async () => {
      const user = makeJwtPayload();
      commentsRepository.findActiveById.mockResolvedValue(null);

      await expect(service.remove(user, 1)).rejects.toThrow(
        new NotFoundException('Comment not found'),
      );
      expect(commentsRepository.softDelete).not.toHaveBeenCalled();
    });

    it('should throw ForbiddenException when the comment belongs to another user', async () => {
      const user = makeJwtPayload({ userId: 1 });
      commentsRepository.findActiveById.mockResolvedValue(
        makeCommentRecord({ id: 5, userId: 2 }),
      );

      await expect(service.remove(user, 5)).rejects.toThrow(
        new ForbiddenException('You can only modify your own comments'),
      );
      expect(commentsRepository.softDelete).not.toHaveBeenCalled();
    });

    it('should refuse to delete a SYSTEM (card history) comment even for the user it is attributed to', async () => {
      const user = makeJwtPayload({ userId: 1 });
      commentsRepository.findActiveById.mockResolvedValue(
        makeCommentRecord({ id: 5, userId: 1, type: CommentType.SYSTEM }),
      );

      await expect(service.remove(user, 5)).rejects.toThrow(
        new ForbiddenException('System comments cannot be modified'),
      );
      expect(commentsRepository.softDelete).not.toHaveBeenCalled();
      expect(cardsService.ensureCardAccessible).not.toHaveBeenCalled();
    });

    it('should re-check board access and refuse when the owner is no longer a contributor', async () => {
      const user = makeJwtPayload({ userId: 1 });
      commentsRepository.findActiveById.mockResolvedValue(
        makeCommentRecord({ id: 5, userId: 1, cardId: 9 }),
      );
      cardsService.ensureCardAccessible.mockRejectedValue(
        new ForbiddenException('Insufficient board permission'),
      );

      await expect(service.remove(user, 5)).rejects.toThrow(ForbiddenException);
      expect(cardsService.ensureCardAccessible).toHaveBeenCalledWith(
        user,
        9,
        BOARD_CONTRIBUTOR_ROLES,
      );
      expect(commentsRepository.softDelete).not.toHaveBeenCalled();
    });

    it('should soft delete and return the delete message when the user owns the comment', async () => {
      const user = makeJwtPayload({ userId: 1 });
      commentsRepository.findActiveById.mockResolvedValue(
        makeCommentRecord({ id: 5, userId: 1 }),
      );
      commentsRepository.softDelete.mockResolvedValue({ id: 5 });

      const result = await service.remove(user, 5);

      expect(commentsRepository.softDelete).toHaveBeenCalledWith(5);
      expect(result).toEqual({
        deleteResult: 'Comment deleted successfully!',
      });
    });
  });

  describe('notification events', () => {
    const user = makeJwtPayload({ userId: 7 });

    it('should emit comment.created with the excerpt, boardId and mentioned user codes', async () => {
      const content = 'Hello @U-000001 and @U-000002';
      cardsService.ensureCardAccessible.mockResolvedValue(9);
      commentsRepository.create.mockResolvedValue(
        makeCommentRecord({ id: 5, cardId: 1, content }),
      );

      await service.create(user, 1, { content });

      expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        NOTIFICATION_EVENTS.COMMENT_CREATED,
        {
          commentId: 5,
          cardId: 1,
          boardId: 9,
          actorUserId: 7,
          excerpt: content,
          mentionedUserCodes: ['U-000001', 'U-000002'],
        },
      );
    });

    it('should emit with an empty excerpt and no mentions when the comment only has files', async () => {
      cardsService.ensureCardAccessible.mockResolvedValue(9);
      commentsRepository.create.mockResolvedValue(
        makeCommentRecord({ id: 6, cardId: 1, content: '' }),
      );
      const file = { originalname: 'a.png' } as any;

      await service.create(user, 1, {}, [file]);

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        NOTIFICATION_EVENTS.COMMENT_CREATED,
        expect.objectContaining({ excerpt: '', mentionedUserCodes: [] }),
      );
    });

    it('should not emit when the comment has neither content nor files', async () => {
      cardsService.ensureCardAccessible.mockResolvedValue(9);

      await expect(service.create(user, 1, {})).rejects.toThrow(
        BadRequestException,
      );
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should not emit when the card is not accessible', async () => {
      cardsService.ensureCardAccessible.mockRejectedValue(
        new NotFoundException('Card not found'),
      );

      await expect(service.create(user, 1, { content: 'x' })).rejects.toThrow(
        NotFoundException,
      );
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should not emit when the repository create fails', async () => {
      cardsService.ensureCardAccessible.mockResolvedValue(9);
      commentsRepository.create.mockRejectedValue(new Error('db down'));

      await expect(service.create(user, 1, { content: 'x' })).rejects.toThrow(
        'db down',
      );
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should still resolve when the emitter throws', async () => {
      cardsService.ensureCardAccessible.mockResolvedValue(9);
      commentsRepository.create.mockResolvedValue(
        makeCommentRecord({ id: 5, cardId: 1, content: 'x' }),
      );
      eventEmitter.emit.mockImplementation(() => {
        throw new Error('listener boom');
      });

      await expect(
        service.create(user, 1, { content: 'x' }),
      ).resolves.toBeDefined();
    });

    it('should not emit on update or remove', async () => {
      const record = makeCommentRecord({ id: 5, userId: 7, content: 'old' });
      commentsRepository.findActiveById.mockResolvedValue(record);
      commentsRepository.update.mockResolvedValue(undefined as never);
      commentsRepository.softDelete.mockResolvedValue(undefined as never);

      await service.update(user, 5, { content: 'new' });
      await service.remove(user, 5);

      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });
});
