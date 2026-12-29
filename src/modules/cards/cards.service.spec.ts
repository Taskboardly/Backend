import { StatusColor } from '@prisma/client';
import { mock, MockProxy } from 'jest-mock-extended';
import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { NOTIFICATION_EVENTS } from '@modules/notifications/notification-events';
import { Priority } from '@common/enums/priority.enum';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { BoardAccessService } from '@modules/boards/board-access.service';
import { IssueTypesService } from '@modules/issue-types/issue-types.service';
import { VersionsService } from '@modules/versions/versions.service';
import { AttachmentsService } from '@modules/attachments/attachments.service';
import { CardsService } from './cards.service';
import { CardHistoryService } from './card-history.service';
import { CardsRepository } from './repositories/cards.repository';
import { CreateCardDto, MoveCardDto, UpdateCardDto } from './dto/card.dto';
import {
  makeCardColumn,
  makeCardRecord,
  makeCardUser,
} from '../../../test/factories/card.factory';
import { makeJwtPayload } from '../../../test/factories/jwt-payload.factory';
import { StorageService } from '@shared/storage/storage.service';
import { mockStorageService } from '../../../test/factories/storage.factory';

const reservedCode = { cardNumber: 1, cardCode: 'TASK-1' };

describe('CardsService', () => {
  let service: CardsService;
  let cardsRepository: MockProxy<CardsRepository>;
  let boardAccessService: MockProxy<BoardAccessService>;
  let issueTypesService: MockProxy<IssueTypesService>;
  let versionsService: MockProxy<VersionsService>;
  let attachmentsService: MockProxy<AttachmentsService>;
  let cardHistoryService: MockProxy<CardHistoryService>;
  let eventEmitter: MockProxy<EventEmitter2>;
  let storageService: MockProxy<StorageService>;
  let configService: MockProxy<ConfigService>;

  const user = makeJwtPayload({ userId: 42 });

  beforeEach(() => {
    cardsRepository = mock<CardsRepository>();
    boardAccessService = mock<BoardAccessService>();
    issueTypesService = mock<IssueTypesService>();
    versionsService = mock<VersionsService>();
    attachmentsService = mock<AttachmentsService>();
    cardHistoryService = mock<CardHistoryService>();
    storageService = mockStorageService();
    configService = mock<ConfigService>();
    configService.get.mockReturnValue('Asia/Ho_Chi_Minh');
    cardHistoryService.recordCardUpdate.mockResolvedValue([]);
    eventEmitter = mock<EventEmitter2>();
    eventEmitter.emit.mockReturnValue(true);
    attachmentsService.uploadFiles.mockResolvedValue([]);
    cardsRepository.reserveCardCode.mockResolvedValue(reservedCode);
    attachmentsService.addFilesToCard.mockResolvedValue([]);
    attachmentsService.removeFromCard.mockResolvedValue(undefined);
    attachmentsService.toResponse.mockImplementation((a) => ({
      id: a.id,
      fileName: a.fileName,
      fileUrl: `http://localhost/v1/attachments/${a.id}/download`,
      mimeType: a.mimeType,
      fileSize: a.fileSize,
    }));
    service = new CardsService(
      cardsRepository,
      boardAccessService,
      issueTypesService,
      versionsService,
      attachmentsService,
      cardHistoryService,
      eventEmitter,
      storageService,
      configService,
    );
  });

  describe('create', () => {
    const baseDto: CreateCardDto = {
      boardId: 1,
      columnId: 2,
      title: 'New card',
    };

    it('should propagate the error when the user lacks a contributor role', async () => {
      const error = new BusinessException(
        ErrorCode.NOT_BOARD_MEMBER,
        HttpStatus.FORBIDDEN,
      );
      boardAccessService.ensureRole.mockRejectedValue(error);

      await expect(service.create(user, baseDto)).rejects.toThrow(error);
      expect(cardsRepository.findActiveColumnByBoard).not.toHaveBeenCalled();
    });

    it('should throw COLUMN_NOT_FOUND when the column does not belong to the board', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue(null);

      await expect(service.create(user, baseDto)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.COLUMN_NOT_FOUND,
        }),
        status: HttpStatus.NOT_FOUND,
      });
    });

    it('should throw INVALID_DATE_RANGE when startDate is after dueDate', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });

      await expect(
        service.create(user, {
          ...baseDto,
          startDate: '2026-05-30',
          dueDate: '2026-05-25',
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.INVALID_DATE_RANGE,
        }),
        status: HttpStatus.BAD_REQUEST,
      });
    });

    it('should allow startDate equal to dueDate', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
      cardsRepository.create.mockResolvedValue(makeCardRecord() as any);

      await expect(
        service.create(user, {
          ...baseDto,
          startDate: '2026-05-25',
          dueDate: '2026-05-25',
        }),
      ).resolves.toBeDefined();
    });

    it('should throw ASSIGNEE_NOT_BOARD_MEMBER when assignee is not an active board member', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
      cardsRepository.countActiveBoardMember.mockResolvedValue(0);

      await expect(
        service.create(user, { ...baseDto, assigneeUserId: 7 }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.ASSIGNEE_NOT_BOARD_MEMBER,
        }),
        status: HttpStatus.FORBIDDEN,
      });
    });

    it('should skip the assignee check when assigneeUserId is explicitly null', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
      cardsRepository.create.mockResolvedValue(makeCardRecord() as any);

      await service.create(user, { ...baseDto, assigneeUserId: null as never });

      expect(cardsRepository.countActiveBoardMember).not.toHaveBeenCalled();
    });

    it('should delegate issueTypeId validation to issueTypesService and propagate rejection', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
      const error = new BusinessException(
        ErrorCode.ISSUE_TYPE_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
      issueTypesService.ensureBelongsToBoard.mockRejectedValue(error);

      await expect(
        service.create(user, { ...baseDto, issueTypeId: 3 }),
      ).rejects.toThrow(error);
      expect(issueTypesService.ensureBelongsToBoard).toHaveBeenCalledWith(
        baseDto.boardId,
        3,
      );
    });

    it('should delegate versionId validation to versionsService and propagate rejection', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
      const error = new BusinessException(
        ErrorCode.VERSION_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
      versionsService.ensureBelongsToBoard.mockRejectedValue(error);

      await expect(
        service.create(user, { ...baseDto, versionId: 5 }),
      ).rejects.toThrow(error);
      expect(versionsService.ensureBelongsToBoard).toHaveBeenCalledWith(
        baseDto.boardId,
        5,
      );
    });

    it('should create the card and map it to a response dto on success', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
      cardsRepository.countActiveBoardMember.mockResolvedValue(1);
      issueTypesService.ensureBelongsToBoard.mockResolvedValue(
        undefined as never,
      );
      versionsService.ensureBelongsToBoard.mockResolvedValue(
        undefined as never,
      );
      const record: any = makeCardRecord({
        id: 10,
        assigneeUserId: 7,
        assignee: makeCardUser({ id: 7 }),
        priority: Priority.HIGH,
      });
      cardsRepository.create.mockResolvedValue(record);

      const dto: CreateCardDto = {
        ...baseDto,
        assigneeUserId: 7,
        issueTypeId: 3,
        versionId: 5,
        priority: Priority.HIGH,
      };

      const result = await service.create(user, dto);

      expect(cardsRepository.create).toHaveBeenCalledWith(
        dto,
        user.userId,
        reservedCode,
        [],
      );
      expect(result.id).toBe(10);
      expect(result.priority).toBe(Priority.HIGH);
      expect(result.assignee).toEqual({
        id: 7,
        email: record.assignee!.email,
        displayName: record.assignee!.displayName,
        avatar: record.assignee!.avatar,
      });
    });
  });

  describe('create with attachments', () => {
    const user = makeJwtPayload({ userId: 1 });
    const dto = { boardId: 1, columnId: 2, title: 'Card' } as CreateCardDto;
    const files = [{ originalname: 'a.png' }] as never;
    const prepared = [
      {
        fileName: 'a.png',
        fileKey: 'attachments/TASK-1/a.png',
        mimeType: 'image/png',
        fileSize: 10,
        uploadedByUserId: 1,
      },
    ];

    beforeEach(() => {
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
    });

    it('should upload into the reserved card folder, then create the card with the files', async () => {
      attachmentsService.uploadFiles.mockResolvedValue(prepared);
      cardsRepository.create.mockResolvedValue(makeCardRecord() as any);

      await service.create(user, dto, files);

      expect(cardsRepository.reserveCardCode).toHaveBeenCalledWith(1);
      expect(attachmentsService.uploadFiles).toHaveBeenCalledWith(
        files,
        'TASK-1',
        1,
      );
      expect(cardsRepository.create).toHaveBeenCalledWith(
        dto,
        1,
        reservedCode,
        prepared,
      );
    });

    it('should not create a card when the upload fails', async () => {
      attachmentsService.uploadFiles.mockRejectedValue(new Error('s3 down'));

      await expect(service.create(user, dto, files)).rejects.toThrow('s3 down');
      expect(cardsRepository.create).not.toHaveBeenCalled();
    });

    it('should remove the uploaded files when creating the card fails', async () => {
      attachmentsService.uploadFiles.mockResolvedValue(prepared);
      cardsRepository.create.mockRejectedValue(new Error('db down'));

      await expect(service.create(user, dto, files)).rejects.toThrow('db down');
      expect(attachmentsService.discardUploaded).toHaveBeenCalledWith(prepared);
    });
  });

  describe('findOneByCode', () => {
    it('should look up the uppercased code and return the card', async () => {
      const record: any = makeCardRecord({ id: 5 });
      cardsRepository.findActiveByCode.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);

      const result = await service.findOneByCode(user, ' tbl-53 ');

      expect(cardsRepository.findActiveByCode).toHaveBeenCalledWith('TBL-53');
      expect(boardAccessService.ensureMember).toHaveBeenCalledWith(
        record.boardId,
        user.userId,
      );
      expect(result.id).toBe(5);
    });

    it('should throw CARD_NOT_FOUND when no card has the code', async () => {
      cardsRepository.findActiveByCode.mockResolvedValue(null);

      await expect(
        service.findOneByCode(user, 'TBL-999'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.CARD_NOT_FOUND,
        }),
        status: HttpStatus.NOT_FOUND,
      });
      expect(boardAccessService.ensureMember).not.toHaveBeenCalled();
    });

    it('should propagate the error when user is not a board member', async () => {
      cardsRepository.findActiveByCode.mockResolvedValue(
        makeCardRecord() as any,
      );
      const error = new BusinessException(
        ErrorCode.NOT_BOARD_MEMBER,
        HttpStatus.FORBIDDEN,
      );
      boardAccessService.ensureMember.mockRejectedValue(error);

      await expect(service.findOneByCode(user, 'TBL-1')).rejects.toThrow(error);
    });
  });

  describe('findOne', () => {
    it('should throw CARD_NOT_FOUND when the card does not exist', async () => {
      cardsRepository.findActiveById.mockResolvedValue(null);

      await expect(service.findOne(user, 1)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.CARD_NOT_FOUND,
        }),
        status: HttpStatus.NOT_FOUND,
      });
      expect(boardAccessService.ensureMember).not.toHaveBeenCalled();
    });

    it('should propagate the error when user is not a board member', async () => {
      const record: any = makeCardRecord();
      cardsRepository.findActiveById.mockResolvedValue(record);
      const error = new BusinessException(
        ErrorCode.NOT_BOARD_MEMBER,
        HttpStatus.FORBIDDEN,
      );
      boardAccessService.ensureMember.mockRejectedValue(error);

      await expect(service.findOne(user, record.id)).rejects.toThrow(error);
    });

    it('should return the mapped card response when found and accessible', async () => {
      const record: any = makeCardRecord({ id: 5 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);

      const result = await service.findOne(user, 5);

      expect(cardsRepository.findActiveById).toHaveBeenCalledWith(5);
      expect(boardAccessService.ensureMember).toHaveBeenCalledWith(
        record.boardId,
        user.userId,
      );
      expect(result.id).toBe(5);
      expect(result.assignee).toBeNull();
      expect(result.issueType).toBeNull();
      expect(result.version).toBeNull();
    });

    it('should return issueTypeId and versionId next to the issue type and version objects', async () => {
      const record: any = makeCardRecord({
        id: 6,
        issueTypeId: 3,
        issueType: {
          id: 3,
          boardId: 1,
          name: 'Bug',
          statusColor: StatusColor.RED,
        },
        versionId: 5,
        version: { id: 5, boardId: 1, name: 'v1.0' },
      });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);

      const result = await service.findOne(user, 6);

      expect(result).toMatchObject({
        issueTypeId: 3,
        issueType: { id: 3, name: 'Bug' },
        versionId: 5,
        version: { id: 5, name: 'v1.0' },
      });
    });

    it('should return null ids when the card has no issue type or version', async () => {
      const record: any = makeCardRecord({ id: 7 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);

      const result = await service.findOne(user, 7);

      expect(result.issueTypeId).toBeNull();
      expect(result.versionId).toBeNull();
    });
  });

  describe('update', () => {
    it('should throw CARD_NOT_FOUND when the card does not exist', async () => {
      cardsRepository.findActiveById.mockResolvedValue(null);

      await expect(
        service.update(user, 1, { title: 'New title' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.CARD_NOT_FOUND,
        }),
      });
    });

    it('should fall back to the existing columnId when dto.columnId is undefined', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockResolvedValue(record);

      await service.update(user, record.id, { title: 'Updated' });

      expect(cardsRepository.findActiveColumnByBoard).toHaveBeenCalledWith(
        record.boardId,
        3,
      );
      expect(cardsRepository.update).toHaveBeenCalledWith(
        record.id,
        { title: 'Updated' },
        false,
      );
    });

    it('should throw COLUMN_NOT_FOUND when the target column does not belong to the board', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue(null);

      await expect(
        service.update(user, record.id, { columnId: 99 }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.COLUMN_NOT_FOUND,
        }),
      });
    });

    it('should mark columnChanged=true and pass it to repository.update when columnId differs', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 8 });
      cardsRepository.update.mockResolvedValue(record);

      await service.update(user, record.id, { columnId: 8 });

      expect(cardsRepository.update).toHaveBeenCalledWith(
        record.id,
        { columnId: 8 },
        true,
      );
    });

    it('should validate the date range using the existing card dates converted via toDateInput when dto omits them', async () => {
      const record: any = makeCardRecord({
        columnId: 3,
        startDate: new Date('2026-05-30T00:00:00Z'),
        dueDate: new Date('2026-05-25T00:00:00Z'),
      });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });

      await expect(
        service.update(user, record.id, { title: 'New title' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.INVALID_DATE_RANGE,
        }),
      });
    });

    it('should use the dto date over the existing card date when only one is provided', async () => {
      const record: any = makeCardRecord({
        columnId: 3,
        startDate: new Date('2026-05-01T00:00:00Z'),
        dueDate: null,
      });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockResolvedValue(record);

      await expect(
        service.update(user, record.id, { dueDate: '2026-04-01' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.INVALID_DATE_RANGE,
        }),
      });
    });

    it('should throw ASSIGNEE_NOT_BOARD_MEMBER when the new assignee is not an active board member', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.countActiveBoardMember.mockResolvedValue(0);

      await expect(
        service.update(user, record.id, { assigneeUserId: 99 }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.ASSIGNEE_NOT_BOARD_MEMBER,
        }),
      });
    });

    it('should skip the assignee check when assigneeUserId is explicitly null', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockResolvedValue(record);

      await service.update(user, record.id, { assigneeUserId: null as never });

      expect(cardsRepository.countActiveBoardMember).not.toHaveBeenCalled();
    });

    it('should delegate issueTypeId validation and propagate rejection', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      const error = new BusinessException(
        ErrorCode.ISSUE_TYPE_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
      issueTypesService.ensureBelongsToBoard.mockRejectedValue(error);

      await expect(
        service.update(user, record.id, { issueTypeId: 4 }),
      ).rejects.toThrow(error);
      expect(issueTypesService.ensureBelongsToBoard).toHaveBeenCalledWith(
        record.boardId,
        4,
      );
    });

    it('should delegate versionId validation and propagate rejection', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      const error = new BusinessException(
        ErrorCode.VERSION_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
      versionsService.ensureBelongsToBoard.mockRejectedValue(error);

      await expect(
        service.update(user, record.id, { versionId: 6 }),
      ).rejects.toThrow(error);
      expect(versionsService.ensureBelongsToBoard).toHaveBeenCalledWith(
        record.boardId,
        6,
      );
    });

    it('should update the card and map the result to a response dto on success', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      const updated: any = makeCardRecord({
        columnId: 3,
        title: 'Updated title',
      });
      cardsRepository.findActiveById
        .mockResolvedValueOnce(record)
        .mockResolvedValueOnce(updated);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockResolvedValue(record);

      const dto: UpdateCardDto = { title: 'Updated title' };
      const result = await service.update(user, record.id, dto);

      expect(cardsRepository.update).toHaveBeenCalledWith(
        record.id,
        dto,
        false,
      );
      expect(result.title).toBe('Updated title');
    });

    it('should record the update history with the before and after snapshots', async () => {
      const record: any = makeCardRecord({
        columnId: 3,
        description: 'Old description',
      });
      const updated: any = makeCardRecord({
        columnId: 3,
        description: 'New description',
      });
      cardsRepository.findActiveById
        .mockResolvedValueOnce(record)
        .mockResolvedValueOnce(updated);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockResolvedValue(updated);

      await service.update(user, record.id, { description: 'New description' });

      expect(cardHistoryService.recordCardUpdate).toHaveBeenCalledTimes(1);
      expect(cardHistoryService.recordCardUpdate).toHaveBeenCalledWith(
        record.id,
        user.userId,
        record,
        updated,
      );
    });

    it('should not record history when the update itself fails', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById.mockResolvedValueOnce(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockRejectedValue(new Error('db down'));

      await expect(
        service.update(user, record.id, { title: 'Updated' }),
      ).rejects.toThrow('db down');
      expect(cardHistoryService.recordCardUpdate).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should upload new files and remove requested attachments', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById
        .mockResolvedValueOnce(record)
        .mockResolvedValueOnce(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockResolvedValue(record);
      const files = [{ originalname: 'a.png' }] as never;

      const dto: UpdateCardDto = { removeAttachmentIds: [1, 2] };
      await service.update(user, record.id, dto, files);

      expect(attachmentsService.removeFromCard).toHaveBeenCalledWith(
        record.id,
        [1, 2],
      );
      expect(attachmentsService.addFilesToCard).toHaveBeenCalledWith(
        record.id,
        record.cardCode,
        files,
        user.userId,
      );
    });

    it('should throw CARD_NOT_FOUND when the card disappears between update and refetch', async () => {
      const record: any = makeCardRecord({ columnId: 3 });
      cardsRepository.findActiveById
        .mockResolvedValueOnce(record)
        .mockResolvedValueOnce(null);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 3 });
      cardsRepository.update.mockResolvedValue(record);

      await expect(
        service.update(user, record.id, { title: 'Updated' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.CARD_NOT_FOUND,
        }),
      });
    });
  });

  describe('findByBoard', () => {
    it('should propagate the error when the user is not a board member', async () => {
      const error = new BusinessException(
        ErrorCode.NOT_BOARD_MEMBER,
        HttpStatus.FORBIDDEN,
      );
      boardAccessService.ensureMember.mockRejectedValue(error);

      await expect(
        service.findByBoard(user, 1, { skip: 0, limit: 10 }),
      ).rejects.toThrow(error);
      expect(cardsRepository.findByBoard).not.toHaveBeenCalled();
    });

    it('should return total and mapped items on success', async () => {
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      const record1: any = makeCardRecord({ id: 1 });
      const record2: any = makeCardRecord({ id: 2 });
      cardsRepository.findByBoard.mockResolvedValue({
        total: 2,
        items: [record1, record2],
      });

      const query = { skip: 0, limit: 10 };
      const result = await service.findByBoard(user, 1, query);

      expect(cardsRepository.findByBoard).toHaveBeenCalledWith(1, query);
      expect(result.total).toBe(2);
      expect(result.items).toHaveLength(2);
      expect(result.items[0].id).toBe(1);
      expect(result.items[1].id).toBe(2);
    });
  });

  describe('findDueByBoard', () => {
    const dbDate = (key: string) => new Date(`${key}T00:00:00.000Z`);

    beforeEach(() => {
      // 18:30Z ngày 27 = 01:30 ngày 28 giờ VN → "hôm nay" phải là 2026-12-28
      jest.useFakeTimers().setSystemTime(new Date('2026-12-27T18:30:00Z'));
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findLastColumnId.mockResolvedValue(99);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should propagate the error when the user is not a board member', async () => {
      const error = new BusinessException(
        ErrorCode.NOT_BOARD_MEMBER,
        HttpStatus.FORBIDDEN,
      );
      boardAccessService.ensureMember.mockRejectedValue(error);

      await expect(
        service.findDueByBoard(user, 1, { days: 7, scope: 'all', limit: 6 }),
      ).rejects.toThrow(error);
      expect(cardsRepository.findDueByBoard).not.toHaveBeenCalled();
    });

    it('should query up to today + days in the cron timezone with no overdue limit, excluding the done column', async () => {
      cardsRepository.findDueByBoard.mockResolvedValue({
        counts: { overdue: 0, today: 0, upcoming: 0 },
        items: [],
      });

      const result = await service.findDueByBoard(user, 5, {
        days: 7,
        scope: 'all',
        limit: 6,
      });

      expect(cardsRepository.findLastColumnId).toHaveBeenCalledWith(5);
      expect(cardsRepository.findDueByBoard).toHaveBeenCalledWith({
        boardId: 5,
        excludeColumnId: 99,
        assigneeUserId: undefined,
        to: dbDate('2027-01-04'),
        today: dbDate('2026-12-28'),
        take: 6,
      });
      expect(result).toEqual({
        today: '2026-12-28',
        days: 7,
        total: 0,
        counts: { overdue: 0, today: 0, upcoming: 0 },
        items: [],
      });
    });

    it('should filter by the caller when scope is mine', async () => {
      cardsRepository.findDueByBoard.mockResolvedValue({
        counts: { overdue: 0, today: 0, upcoming: 0 },
        items: [],
      });

      await service.findDueByBoard(user, 5, {
        days: 3,
        scope: 'mine',
        limit: 6,
      });

      expect(cardsRepository.findDueByBoard).toHaveBeenCalledWith(
        expect.objectContaining({
          assigneeUserId: 42,
          to: dbDate('2026-12-31'),
        }),
      );
    });

    it('should add daysLeft and sum the group counts into total', async () => {
      const overdue: any = makeCardRecord({
        id: 1,
        dueDate: dbDate('2026-12-25'),
      });
      const dueToday: any = makeCardRecord({
        id: 2,
        dueDate: dbDate('2026-12-28'),
      });
      const upcoming: any = makeCardRecord({
        id: 3,
        dueDate: dbDate('2027-01-02'),
      });
      cardsRepository.findDueByBoard.mockResolvedValue({
        counts: { overdue: 2, today: 1, upcoming: 5 },
        items: [overdue, dueToday, upcoming],
      });

      const result = await service.findDueByBoard(user, 5, {
        days: 7,
        scope: 'all',
        limit: 3,
      });

      expect(result.total).toBe(8);
      expect(result.counts).toEqual({ overdue: 2, today: 1, upcoming: 5 });
      expect(result.items.map((item) => [item.id, item.daysLeft])).toEqual([
        [1, -3],
        [2, 0],
        [3, 5],
      ]);
    });
  });

  describe('move', () => {
    const baseDto: MoveCardDto = {
      currentCardId: 1,
      prevColumnId: 10,
      nextColumnId: 20,
      prevCards: [],
      nextCards: [{ id: 1, position: 0 }],
    };

    it('should throw CARD_NOT_FOUND when the card does not exist', async () => {
      cardsRepository.findActiveById.mockResolvedValue(null);

      await expect(service.move(user, baseDto)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.CARD_NOT_FOUND,
        }),
      });
    });

    it('should throw COLUMN_NOT_FOUND when prevColumn is not found', async () => {
      const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnWithBoard
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 20, boardId: 1 });

      await expect(service.move(user, baseDto)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.COLUMN_NOT_FOUND,
        }),
      });
    });

    it('should throw COLUMN_NOT_FOUND when prevColumn belongs to a different board', async () => {
      const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnWithBoard
        .mockResolvedValueOnce({ id: 10, boardId: 999 })
        .mockResolvedValueOnce({ id: 20, boardId: 1 });

      await expect(service.move(user, baseDto)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.COLUMN_NOT_FOUND,
        }),
      });
    });

    it('should throw COLUMN_NOT_FOUND when nextColumn is not found', async () => {
      const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnWithBoard
        .mockResolvedValueOnce({ id: 10, boardId: 1 })
        .mockResolvedValueOnce(null);

      await expect(service.move(user, baseDto)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.COLUMN_NOT_FOUND,
        }),
      });
    });

    it('should throw COLUMN_NOT_FOUND when nextColumn belongs to a different board', async () => {
      const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnWithBoard
        .mockResolvedValueOnce({ id: 10, boardId: 1 })
        .mockResolvedValueOnce({ id: 20, boardId: 999 });

      await expect(service.move(user, baseDto)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.COLUMN_NOT_FOUND,
        }),
      });
    });

    it('should throw MOVE_CARD_WRONG_COLUMN when the card is not currently in prevColumnId', async () => {
      const record: any = makeCardRecord({ boardId: 1, columnId: 999 });
      cardsRepository.findActiveById.mockResolvedValue(record);
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);
      cardsRepository.findActiveColumnWithBoard
        .mockResolvedValueOnce({ id: 10, boardId: 1 })
        .mockResolvedValueOnce({ id: 20, boardId: 1 });

      await expect(service.move(user, baseDto)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: ErrorCode.MOVE_CARD_WRONG_COLUMN,
        }),
        status: HttpStatus.BAD_REQUEST,
      });
    });

    describe('ensureMoveCardsBelongToColumns validation', () => {
      const setupColumns = (boardId = 1) => {
        cardsRepository.findActiveColumnWithBoard
          .mockResolvedValueOnce({ id: 10, boardId })
          .mockResolvedValueOnce({ id: 20, boardId });
      };

      it('should throw MOVE_CARD_MISSING_CURRENT when nextCards does not include currentCardId', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureMember.mockResolvedValue(undefined as never);
        setupColumns();

        const dto: MoveCardDto = {
          ...baseDto,
          nextCards: [{ id: 2, position: 0 }],
        };

        await expect(service.move(user, dto)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: ErrorCode.MOVE_CARD_MISSING_CURRENT,
          }),
        });
      });

      it('should throw MOVE_CARD_INVALID_PREV when prevCards includes currentCardId', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureMember.mockResolvedValue(undefined as never);
        setupColumns();

        const dto: MoveCardDto = {
          ...baseDto,
          prevCards: [{ id: 1, position: 0 }],
        };

        await expect(service.move(user, dto)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: ErrorCode.MOVE_CARD_INVALID_PREV,
          }),
        });
      });

      it('should throw MOVE_CARD_DUPLICATE_IDS when prevCards has duplicate ids', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureMember.mockResolvedValue(undefined as never);
        setupColumns();

        const dto: MoveCardDto = {
          ...baseDto,
          prevCards: [
            { id: 2, position: 0 },
            { id: 2, position: 1 },
          ],
        };

        await expect(service.move(user, dto)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: ErrorCode.MOVE_CARD_DUPLICATE_IDS,
          }),
        });
      });

      it('should throw MOVE_CARD_DUPLICATE_IDS when nextCards has duplicate ids', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureMember.mockResolvedValue(undefined as never);
        setupColumns();

        const dto: MoveCardDto = {
          ...baseDto,
          nextCards: [
            { id: 1, position: 0 },
            { id: 1, position: 1 },
          ],
        };

        await expect(service.move(user, dto)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: ErrorCode.MOVE_CARD_DUPLICATE_IDS,
          }),
        });
      });

      it('should throw MOVE_CARD_PREV_MISMATCH when countCardsInColumn does not match prevCards length', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureMember.mockResolvedValue(undefined as never);
        setupColumns();

        const dto: MoveCardDto = {
          ...baseDto,
          prevCards: [{ id: 2, position: 0 }],
        };
        cardsRepository.countCardsInColumn.mockResolvedValue(0 as never);
        cardsRepository.countNextColumnCardsForMove.mockResolvedValue(
          1 as never,
        );

        await expect(service.move(user, dto)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: ErrorCode.MOVE_CARD_PREV_MISMATCH,
          }),
        });
      });

      it('should throw MOVE_CARD_NEXT_MISMATCH when countNextColumnCardsForMove does not match nextCards length', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureMember.mockResolvedValue(undefined as never);
        setupColumns();

        cardsRepository.countCardsInColumn.mockResolvedValue(0 as never);
        cardsRepository.countNextColumnCardsForMove.mockResolvedValue(
          0 as never,
        );

        await expect(service.move(user, baseDto)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: ErrorCode.MOVE_CARD_NEXT_MISMATCH,
          }),
        });
      });

      it('should call repository.move and return a success result when all checks pass', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureMember.mockResolvedValue(undefined as never);
        setupColumns();
        cardsRepository.countCardsInColumn.mockResolvedValue(0 as never);
        cardsRepository.countNextColumnCardsForMove.mockResolvedValue(
          1 as never,
        );
        cardsRepository.move.mockResolvedValue(undefined as never);

        const result = await service.move(user, baseDto);

        expect(cardsRepository.move).toHaveBeenCalledWith(baseDto);
        expect(result).toEqual({ updateResult: 'Successfully!' });
      });
    });

    describe('history', () => {
      const setupMove = (dto: MoveCardDto) => {
        boardAccessService.ensureRole.mockResolvedValue(undefined as never);
        cardsRepository.findActiveColumnWithBoard
          .mockResolvedValueOnce({ id: dto.prevColumnId, boardId: 1 })
          .mockResolvedValueOnce({ id: dto.nextColumnId, boardId: 1 });
        cardsRepository.countCardsInColumn.mockResolvedValue(0 as never);
        cardsRepository.countNextColumnCardsForMove.mockResolvedValue(
          1 as never,
        );
        cardsRepository.move.mockResolvedValue(undefined as never);
      };

      it('should record the status change with the pre-move and re-read snapshots when the column changes', async () => {
        const record: any = makeCardRecord({
          id: 1,
          boardId: 1,
          columnId: 10,
          column: makeCardColumn({ id: 10, title: 'To Do' }),
        });
        const moved: any = makeCardRecord({
          id: 1,
          boardId: 1,
          columnId: 20,
          column: makeCardColumn({ id: 20, title: 'In Progress' }),
        });
        cardsRepository.findActiveById
          .mockResolvedValueOnce(record)
          .mockResolvedValueOnce(moved);
        setupMove(baseDto);

        await service.move(user, baseDto);

        expect(cardsRepository.findActiveById).toHaveBeenCalledTimes(2);
        expect(cardHistoryService.recordCardUpdate).toHaveBeenCalledTimes(1);
        expect(cardHistoryService.recordCardUpdate).toHaveBeenCalledWith(
          baseDto.currentCardId,
          user.userId,
          record,
          moved,
        );
        expect(cardsRepository.move.mock.invocationCallOrder[0]).toBeLessThan(
          cardHistoryService.recordCardUpdate.mock.invocationCallOrder[0],
        );
        // Ghi lịch sử xong mới phát event, giống update(); chỉ một event.
        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        expect(
          cardHistoryService.recordCardUpdate.mock.invocationCallOrder[0],
        ).toBeLessThan(eventEmitter.emit.mock.invocationCallOrder[0]);
      });

      it('should not re-read or record history when the card is reordered within the same column', async () => {
        const dto: MoveCardDto = { ...baseDto, nextColumnId: 10 };
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById.mockResolvedValue(record);
        setupMove(dto);

        await service.move(user, dto);

        expect(cardsRepository.move).toHaveBeenCalledTimes(1);
        expect(cardsRepository.findActiveById).toHaveBeenCalledTimes(1);
        expect(cardHistoryService.recordCardUpdate).not.toHaveBeenCalled();
      });

      it('should throw CARD_NOT_FOUND when the card disappears between move and refetch', async () => {
        const record: any = makeCardRecord({ boardId: 1, columnId: 10 });
        cardsRepository.findActiveById
          .mockResolvedValueOnce(record)
          .mockResolvedValueOnce(null);
        setupMove(baseDto);

        await expect(service.move(user, baseDto)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: ErrorCode.CARD_NOT_FOUND,
          }),
        });
        expect(cardHistoryService.recordCardUpdate).not.toHaveBeenCalled();
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });
    });
  });

  describe('ensureCardAccessible', () => {
    it('should throw CARD_NOT_FOUND when the card does not exist', async () => {
      cardsRepository.findActiveBoardId.mockResolvedValue(null);

      await expect(service.ensureCardAccessible(user, 1)).rejects.toMatchObject(
        {
          response: expect.objectContaining({
            errorCode: ErrorCode.CARD_NOT_FOUND,
          }),
          status: HttpStatus.NOT_FOUND,
        },
      );
      expect(boardAccessService.ensureMember).not.toHaveBeenCalled();
    });

    it('should propagate the error when the user is not a board member', async () => {
      cardsRepository.findActiveBoardId.mockResolvedValue({ boardId: 3 });
      const error = new BusinessException(
        ErrorCode.NOT_BOARD_MEMBER,
        HttpStatus.FORBIDDEN,
      );
      boardAccessService.ensureMember.mockRejectedValue(error);

      await expect(service.ensureCardAccessible(user, 1)).rejects.toThrow(
        error,
      );
    });

    it('should return the boardId on success', async () => {
      cardsRepository.findActiveBoardId.mockResolvedValue({ boardId: 3 });
      boardAccessService.ensureMember.mockResolvedValue(undefined as never);

      const result = await service.ensureCardAccessible(user, 1);

      expect(cardsRepository.findActiveBoardId).toHaveBeenCalledWith(1);
      expect(boardAccessService.ensureMember).toHaveBeenCalledWith(
        3,
        user.userId,
      );
      expect(result).toBe(3);
    });
  });
  describe('notification events', () => {
    describe('create', () => {
      const dto: CreateCardDto = { boardId: 1, columnId: 2, title: 'New card' };

      const setupCreate = (record: any) => {
        boardAccessService.ensureRole.mockResolvedValue(undefined as never);
        cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
        cardsRepository.countActiveBoardMember.mockResolvedValue(1);
        cardsRepository.create.mockResolvedValue(record);
      };

      it('should emit card.assigned with the card snapshot when the assignee differs from the actor', async () => {
        const record: any = makeCardRecord({
          id: 9,
          boardId: 1,
          columnId: 2,
          cardCode: 'BLB-9',
          title: 'New card',
          assigneeUserId: 7,
          assignee: makeCardUser({ id: 7 }),
          createdBy: makeCardUser({ id: 42 }),
          registeredByUserId: 42,
        });
        setupCreate(record);

        await service.create(user, { ...dto, assigneeUserId: 7 });

        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.CARD_ASSIGNED,
          {
            card: {
              cardId: 9,
              boardId: 1,
              cardCode: 'BLB-9',
              title: 'New card',
              columnId: 2,
              assigneeUserId: 7,
              createdByUserId: 42,
            },
            actorUserId: 42,
            assigneeUserId: 7,
          },
        );
      });

      it('should not emit when the card has no assignee', async () => {
        setupCreate(makeCardRecord({ assigneeUserId: null }));

        await service.create(user, dto);

        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should not emit when the actor assigns the card to themselves', async () => {
        setupCreate(makeCardRecord({ assigneeUserId: 42 }));

        await service.create(user, { ...dto, assigneeUserId: 42 });

        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should fall back to registeredByUserId for createdByUserId when createdBy is null', async () => {
        setupCreate(
          makeCardRecord({
            assigneeUserId: 7,
            createdBy: null,
            registeredByUserId: 42,
          }),
        );

        await service.create(user, { ...dto, assigneeUserId: 7 });

        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.CARD_ASSIGNED,
          expect.objectContaining({
            card: expect.objectContaining({ createdByUserId: 42 }),
          }),
        );
      });

      it('should not emit when the repository create fails', async () => {
        boardAccessService.ensureRole.mockResolvedValue(undefined as never);
        cardsRepository.findActiveColumnByBoard.mockResolvedValue({ id: 2 });
        cardsRepository.countActiveBoardMember.mockResolvedValue(1);
        cardsRepository.create.mockRejectedValue(new Error('db down'));

        await expect(
          service.create(user, { ...dto, assigneeUserId: 7 }),
        ).rejects.toThrow('db down');
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should still resolve when the emitter throws', async () => {
        setupCreate(makeCardRecord({ assigneeUserId: 7 }));
        eventEmitter.emit.mockImplementation(() => {
          throw new Error('listener boom');
        });

        await expect(
          service.create(user, { ...dto, assigneeUserId: 7 }),
        ).resolves.toBeDefined();
      });
    });

    describe('update', () => {
      const setupUpdate = (
        before: any,
        after: any,
        changedFields: string[],
      ) => {
        cardsRepository.findActiveById
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(after);
        boardAccessService.ensureRole.mockResolvedValue(undefined as never);
        cardsRepository.findActiveColumnByBoard.mockResolvedValue({
          id: after.columnId,
        });
        cardsRepository.countActiveBoardMember.mockResolvedValue(1);
        cardsRepository.update.mockResolvedValue(after);
        cardHistoryService.recordCardUpdate.mockResolvedValue(changedFields);
      };

      it('should emit a single card.updated with the assignee change when the assignee is set', async () => {
        const before: any = makeCardRecord({
          columnId: 3,
          assigneeUserId: null,
        });
        const after: any = makeCardRecord({
          id: 1,
          boardId: 1,
          columnId: 3,
          cardCode: 'BLB-1',
          title: 'Sample card',
          assigneeUserId: 7,
          createdBy: makeCardUser({ id: 42 }),
        });
        setupUpdate(before, after, ['assignee']);

        await service.update(user, 1, { assigneeUserId: 7 });

        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.CARD_UPDATED,
          {
            card: {
              cardId: 1,
              boardId: 1,
              cardCode: 'BLB-1',
              title: 'Sample card',
              columnId: 3,
              assigneeUserId: 7,
              createdByUserId: 42,
            },
            actorUserId: 42,
            changes: {
              assigneeUserId: { from: null, to: 7 },
              changedFields: ['assignee'],
            },
          },
        );
        const payload = eventEmitter.emit.mock.calls[0][1] as any;
        expect(payload.changes.columnId).toBeUndefined();
      });

      it.each([
        [1, 2],
        [2, null],
        [7, 42],
      ])(
        'should emit card.updated with from/to when the assignee changes %s → %s',
        async (from, to) => {
          const before: any = makeCardRecord({
            columnId: 3,
            assigneeUserId: from,
          });
          const after: any = makeCardRecord({
            columnId: 3,
            assigneeUserId: to,
          });
          setupUpdate(before, after, ['assignee']);

          await service.update(user, 1, {
            assigneeUserId: to ?? undefined,
          } as UpdateCardDto);

          expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
          expect(eventEmitter.emit).toHaveBeenCalledWith(
            NOTIFICATION_EVENTS.CARD_UPDATED,
            expect.objectContaining({
              changes: expect.objectContaining({
                assigneeUserId: { from, to },
              }),
            }),
          );
          expect(eventEmitter.emit).not.toHaveBeenCalledWith(
            NOTIFICATION_EVENTS.CARD_ASSIGNED,
            expect.anything(),
          );
        },
      );

      it('should still emit with the assignee change when history returns no changed fields', async () => {
        const before: any = makeCardRecord({ columnId: 3, assigneeUserId: 1 });
        const after: any = makeCardRecord({ columnId: 3, assigneeUserId: 2 });
        setupUpdate(before, after, []);

        await service.update(user, 1, { assigneeUserId: 2 });

        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.CARD_UPDATED,
          expect.objectContaining({
            changes: { assigneeUserId: { from: 1, to: 2 }, changedFields: [] },
          }),
        );
      });

      it('should emit card.updated with the column change and never card.status-changed', async () => {
        const before: any = makeCardRecord({ columnId: 3 });
        const after: any = makeCardRecord({ columnId: 4 });
        setupUpdate(before, after, ['status']);

        await service.update(user, 1, { columnId: 4 });

        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.CARD_UPDATED,
          expect.objectContaining({
            changes: {
              columnId: { from: 3, to: 4 },
              changedFields: ['status'],
            },
          }),
        );
      });

      it('should emit exactly once with every change when several fields change together', async () => {
        const before: any = makeCardRecord({ columnId: 3, assigneeUserId: 1 });
        const after: any = makeCardRecord({
          columnId: 4,
          assigneeUserId: 7,
          title: 'Renamed',
        });
        setupUpdate(before, after, ['title', 'status', 'assignee', 'dueDate']);

        await service.update(user, 1, {
          title: 'Renamed',
          columnId: 4,
          assigneeUserId: 7,
          dueDate: '2026-12-01',
        });

        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        const payload = eventEmitter.emit.mock.calls[0][1] as any;
        expect(payload.changes).toEqual({
          assigneeUserId: { from: 1, to: 7 },
          columnId: { from: 3, to: 4 },
          changedFields: ['title', 'status', 'assignee', 'dueDate'],
        });
      });

      it('should emit card.updated with only changedFields when a plain field changes', async () => {
        const before: any = makeCardRecord({ columnId: 3 });
        const after: any = makeCardRecord({ columnId: 3, title: 'Renamed' });
        setupUpdate(before, after, ['title']);

        await service.update(user, 1, { title: 'Renamed' });

        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.CARD_UPDATED,
          expect.objectContaining({ changes: { changedFields: ['title'] } }),
        );
      });

      it('should not emit when nothing changed', async () => {
        const record: any = makeCardRecord({ columnId: 3, assigneeUserId: 1 });
        setupUpdate(record, record, []);

        await service.update(user, 1, { title: record.title });

        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should emit after the repository update and after the history was recorded', async () => {
        const before: any = makeCardRecord({ columnId: 3 });
        const after: any = makeCardRecord({ columnId: 3, title: 'Renamed' });
        setupUpdate(before, after, ['title']);

        await service.update(user, 1, { title: 'Renamed' });

        const updateOrder = cardsRepository.update.mock.invocationCallOrder[0];
        const historyOrder =
          cardHistoryService.recordCardUpdate.mock.invocationCallOrder[0];
        const emitOrder = eventEmitter.emit.mock.invocationCallOrder[0];
        expect(updateOrder).toBeLessThan(historyOrder);
        expect(historyOrder).toBeLessThan(emitOrder);
      });

      it('should still resolve when the emitter throws', async () => {
        const before: any = makeCardRecord({ columnId: 3 });
        const after: any = makeCardRecord({ columnId: 3, title: 'Renamed' });
        setupUpdate(before, after, ['title']);
        eventEmitter.emit.mockImplementation(() => {
          throw new Error('listener boom');
        });

        await expect(
          service.update(user, 1, { title: 'Renamed' }),
        ).resolves.toBeDefined();
      });
    });

    describe('move', () => {
      const baseDto: MoveCardDto = {
        currentCardId: 1,
        prevColumnId: 10,
        nextColumnId: 20,
        prevCards: [],
        nextCards: [{ id: 1, position: 0 }],
      };

      const setupMove = (dto: MoveCardDto, record: any) => {
        cardsRepository.findActiveById.mockResolvedValue(record);
        boardAccessService.ensureRole.mockResolvedValue(undefined as never);
        cardsRepository.findActiveColumnWithBoard
          .mockResolvedValueOnce({ id: dto.prevColumnId, boardId: 1 })
          .mockResolvedValueOnce({ id: dto.nextColumnId, boardId: 1 });
        cardsRepository.countCardsInColumn.mockResolvedValue(0 as never);
        cardsRepository.countNextColumnCardsForMove.mockResolvedValue(
          1 as never,
        );
        cardsRepository.move.mockResolvedValue(undefined as never);
      };

      it('should emit card.status-changed with the next column in the snapshot after the move', async () => {
        const record: any = makeCardRecord({
          id: 1,
          boardId: 1,
          columnId: 10,
          cardCode: 'BLB-1',
          assigneeUserId: 7,
          createdBy: makeCardUser({ id: 5 }),
        });
        setupMove(baseDto, record);

        await service.move(user, baseDto);

        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.CARD_STATUS_CHANGED,
          {
            card: {
              cardId: 1,
              boardId: 1,
              cardCode: 'BLB-1',
              title: 'Sample card',
              columnId: 20,
              assigneeUserId: 7,
              createdByUserId: 5,
            },
            actorUserId: 42,
            fromColumnId: 10,
            toColumnId: 20,
          },
        );
        expect(cardsRepository.move.mock.invocationCallOrder[0]).toBeLessThan(
          eventEmitter.emit.mock.invocationCallOrder[0],
        );
      });

      it('should not emit when the card is reordered within the same column', async () => {
        const dto: MoveCardDto = { ...baseDto, nextColumnId: 10 };
        setupMove(dto, makeCardRecord({ boardId: 1, columnId: 10 }));

        await service.move(user, dto);

        expect(cardsRepository.move).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should not emit when the repository move fails', async () => {
        setupMove(baseDto, makeCardRecord({ boardId: 1, columnId: 10 }));
        cardsRepository.move.mockRejectedValue(new Error('db down'));

        await expect(service.move(user, baseDto)).rejects.toThrow('db down');
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should still resolve when the emitter throws', async () => {
        setupMove(baseDto, makeCardRecord({ boardId: 1, columnId: 10 }));
        eventEmitter.emit.mockImplementation(() => {
          throw new Error('listener boom');
        });

        await expect(service.move(user, baseDto)).resolves.toEqual({
          updateResult: 'Successfully!',
        });
      });
    });
  });
});
