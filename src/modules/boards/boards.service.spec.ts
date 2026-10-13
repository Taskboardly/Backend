import { EventEmitter2 } from '@nestjs/event-emitter';
import { mock, MockProxy } from 'jest-mock-extended';
import { BoardMemberRole, BoardType } from '@prisma/client';
import { BoardMembersService } from '@modules/board-members/board-members.service';
import { NOTIFICATION_EVENTS } from '@modules/notifications/notification-events';
import { BoardsService } from './boards.service';
import { BoardAccessService } from './board-access.service';
import { BoardsRepository } from './repositories/boards.repository';
import { CreateSampleBoardDto, DuplicateBoardDto } from './dto/board.dto';
import { DEFAULT_SAMPLE_BOARD_LOCALE } from './constants';
import { makeBoardRecord } from '../../../test/factories/board.factory';
import { makeJwtPayload } from '../../../test/factories/jwt-payload.factory';

/**
 * Cover `duplicate` và `createSample` — các method còn lại
 * (create/update/findOne/...) chưa có test riêng.
 */
describe('BoardsService', () => {
  let service: BoardsService;
  let boardsRepository: MockProxy<BoardsRepository>;
  let boardAccessService: MockProxy<BoardAccessService>;
  let boardMembersService: MockProxy<BoardMembersService>;
  let eventEmitter: MockProxy<EventEmitter2>;

  const user = makeJwtPayload({ userId: 7 });
  const dto: DuplicateBoardDto = {
    title: 'Copy of Board',
    boardCode: 'COPY',
  };

  beforeEach(() => {
    boardsRepository = mock<BoardsRepository>();
    boardAccessService = mock<BoardAccessService>();
    boardMembersService = mock<BoardMembersService>();
    eventEmitter = mock<EventEmitter2>();
    eventEmitter.emit.mockReturnValue(true);
    service = new BoardsService(
      boardsRepository,
      boardAccessService,
      boardMembersService,
      eventEmitter,
    );
  });

  describe('duplicate', () => {
    it('should throw a conflict when the new boardCode already exists', async () => {
      boardsRepository.findByCode.mockResolvedValue({ id: 5 });

      await expect(service.duplicate(user, 1, dto)).rejects.toMatchObject({
        response: expect.objectContaining({ errorCode: 'BOARD_CODE_EXISTS' }),
      });
      expect(boardsRepository.duplicateBoard).not.toHaveBeenCalled();
    });

    it('should throw BOARD_NOT_FOUND when the source board does not exist', async () => {
      boardsRepository.findByCode.mockResolvedValue(null);
      boardsRepository.duplicateBoard.mockResolvedValue(null);

      await expect(service.duplicate(user, 1, dto)).rejects.toMatchObject({
        response: expect.objectContaining({ errorCode: 'BOARD_NOT_FOUND' }),
      });
    });

    it('should duplicate with the given sourceBoardId, dto and actor userId', async () => {
      boardsRepository.findByCode.mockResolvedValue(null);
      const newBoard = makeBoardRecord({ id: 99, boardCode: 'COPY' });
      boardsRepository.duplicateBoard.mockResolvedValue(newBoard);
      boardsRepository.findBoardCards.mockResolvedValue([]);

      await service.duplicate(user, 1, dto);

      expect(boardsRepository.duplicateBoard).toHaveBeenCalledWith({
        sourceBoardId: 1,
        dto,
        userId: 7,
      });
      expect(boardsRepository.findBoardCards).toHaveBeenCalledWith(99);
    });

    it('should map the new board and its cards into the response dto', async () => {
      boardsRepository.findByCode.mockResolvedValue(null);
      const newBoard = makeBoardRecord({
        id: 99,
        boardCode: 'COPY',
        type: BoardType.PUBLIC,
      });
      boardsRepository.duplicateBoard.mockResolvedValue(newBoard);
      boardsRepository.findBoardCards.mockResolvedValue([
        {
          id: 501,
          boardId: 99,
          columnId: newBoard.columns[0].id,
          cardNumber: 1,
          cardCode: 'COPY-1',
          title: 'Copied card',
          description: null,
          priority: null,
          assigneeUserId: null,
          position: 0,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
        },
      ] as never);

      const result = await service.duplicate(user, 1, dto);

      expect(result.id).toBe(99);
      expect(result.boardCode).toBe('COPY');
      expect(result.columns[0].cards).toHaveLength(1);
      expect(result.columns[0].cards[0].title).toBe('Copied card');
    });
  });

  describe('createSample', () => {
    const sampleDto: CreateSampleBoardDto = {
      title: 'Sample Project',
      boardCode: 'SAMPLE',
    };

    it('should throw a conflict when the boardCode already exists', async () => {
      boardsRepository.findByCode.mockResolvedValue({ id: 5 });

      await expect(service.createSample(user, sampleDto)).rejects.toMatchObject(
        {
          response: expect.objectContaining({ errorCode: 'BOARD_CODE_EXISTS' }),
        },
      );
      expect(boardsRepository.createSampleBoard).not.toHaveBeenCalled();
    });

    it('should fall back to the default locale when the dto omits it', async () => {
      boardsRepository.findByCode.mockResolvedValue(null);
      boardsRepository.createSampleBoard.mockResolvedValue(
        makeBoardRecord({ id: 99, boardCode: 'SAMPLE' }),
      );
      boardsRepository.findBoardCards.mockResolvedValue([]);

      await service.createSample(user, sampleDto);

      expect(boardsRepository.createSampleBoard).toHaveBeenCalledWith({
        dto: sampleDto,
        userId: 7,
        locale: DEFAULT_SAMPLE_BOARD_LOCALE,
      });
      expect(boardsRepository.findBoardCards).toHaveBeenCalledWith(99);
    });

    it('should pass the requested locale through to the repository', async () => {
      boardsRepository.findByCode.mockResolvedValue(null);
      boardsRepository.createSampleBoard.mockResolvedValue(
        makeBoardRecord({ id: 99, boardCode: 'SAMPLE' }),
      );
      boardsRepository.findBoardCards.mockResolvedValue([]);

      await service.createSample(user, { ...sampleDto, locale: 'vi' });

      expect(boardsRepository.createSampleBoard).toHaveBeenCalledWith(
        expect.objectContaining({ locale: 'vi' }),
      );
    });

    it('should throw BOARD_NOT_FOUND when the repository returns nothing', async () => {
      boardsRepository.findByCode.mockResolvedValue(null);
      boardsRepository.createSampleBoard.mockResolvedValue(null);

      await expect(service.createSample(user, sampleDto)).rejects.toMatchObject(
        {
          response: expect.objectContaining({ errorCode: 'BOARD_NOT_FOUND' }),
        },
      );
    });

    it('should nest the sample cards under their column in the response', async () => {
      boardsRepository.findByCode.mockResolvedValue(null);
      const newBoard = makeBoardRecord({ id: 99, boardCode: 'SAMPLE' });
      boardsRepository.createSampleBoard.mockResolvedValue(newBoard);
      boardsRepository.findBoardCards.mockResolvedValue([
        {
          id: 501,
          boardId: 99,
          columnId: newBoard.columns[0].id,
          cardNumber: 1,
          cardCode: 'SAMPLE-1',
          title: 'Sample card',
          description: null,
          priority: null,
          assigneeUserId: null,
          position: 0,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
        },
      ] as never);

      const result = await service.createSample(user, sampleDto);

      expect(result.id).toBe(99);
      expect(result.columns[0].cards[0].cardCode).toBe('SAMPLE-1');
    });
  });

  describe('updateMemberRole', () => {
    const makeMember = (over: Record<string, unknown> = {}) =>
      ({
        id: 3,
        boardId: 1,
        userId: 8,
        role: BoardMemberRole.MEMBER,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        ...over,
      }) as any;

    it('should emit member.role-changed after the repository update when the role really changes', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());
      boardsRepository.updateMemberRole.mockResolvedValue({
        userId: 8,
        role: BoardMemberRole.PM,
      });

      const result = await service.updateMemberRole(user, 1, 8, {
        role: BoardMemberRole.PM,
      });

      expect(result).toEqual({ userId: 8, role: BoardMemberRole.PM });
      expect(boardsRepository.updateMemberRole).toHaveBeenCalledWith(
        3,
        BoardMemberRole.PM,
      );
      expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED,
        {
          boardId: 1,
          targetUserId: 8,
          actorUserId: 7,
          oldRole: BoardMemberRole.MEMBER,
          newRole: BoardMemberRole.PM,
        },
      );
      expect(
        boardsRepository.updateMemberRole.mock.invocationCallOrder[0],
      ).toBeLessThan(eventEmitter.emit.mock.invocationCallOrder[0]);
    });

    it('should return early without touching the repository when the role is unchanged', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());

      const result = await service.updateMemberRole(user, 1, 8, {
        role: BoardMemberRole.MEMBER,
      });

      expect(result).toEqual({ userId: 8, role: BoardMemberRole.MEMBER });
      expect(boardsRepository.updateMemberRole).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should still emit when the actor changes their own role', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(
        makeMember({ userId: 7, role: BoardMemberRole.ADMIN }),
      );
      boardsRepository.countActiveAdmins.mockResolvedValue(2);
      boardsRepository.updateMemberRole.mockResolvedValue({
        userId: 7,
        role: BoardMemberRole.PM,
      });

      await service.updateMemberRole(user, 1, 7, { role: BoardMemberRole.PM });

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED,
        expect.objectContaining({ targetUserId: 7, actorUserId: 7 }),
      );
    });

    it('should not emit when demoting the last admin', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(
        makeMember({ role: BoardMemberRole.ADMIN }),
      );
      boardsRepository.countActiveAdmins.mockResolvedValue(1);

      await expect(
        service.updateMemberRole(user, 1, 8, { role: BoardMemberRole.PM }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: 'CANNOT_REMOVE_LAST_ADMIN',
        }),
      });
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should not emit when the target is not an active member', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(null);

      await expect(
        service.updateMemberRole(user, 1, 8, { role: BoardMemberRole.PM }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: 'BOARD_MEMBER_NOT_FOUND',
        }),
      });
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should not emit on removeMember', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());
      boardsRepository.softDeleteMember.mockResolvedValue(undefined);

      await service.removeMember(user, 1, 8);

      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });
});
