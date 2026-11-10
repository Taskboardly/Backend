import { HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { mock, MockProxy } from 'jest-mock-extended';
import { BoardMemberRole, BoardType } from '@prisma/client';
import { BoardMembersService } from '@modules/board-members/board-members.service';
import { BoardMemberRecord } from '@modules/board-members/repositories/board-members.repository';
import { NOTIFICATION_EVENTS } from '@modules/notifications/notification-events';
import { BoardsService } from './boards.service';
import { BoardAccessService } from './board-access.service';
import { BoardsRepository } from './repositories/boards.repository';
import { CreateSampleBoardDto, DuplicateBoardDto } from './dto/board.dto';
import { DEFAULT_SAMPLE_BOARD_LOCALE } from './constants';
import { makeBoardRecord } from '../../../test/factories/board.factory';
import { makeJwtPayload } from '../../../test/factories/jwt-payload.factory';
import { StorageService } from '@shared/storage/storage.service';
import {
  mockStorageService,
  publicFileUrl,
} from '../../../test/factories/storage.factory';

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
  let storageService: MockProxy<StorageService>;

  const user = makeJwtPayload({ userId: 7 });
  const dto: DuplicateBoardDto = {
    title: 'Copy of Board',
    boardCode: 'COPY',
  };
  const makeMember = (
    over: Partial<BoardMemberRecord> = {},
  ): BoardMemberRecord => ({
    id: 3,
    boardId: 1,
    userId: 8,
    role: BoardMemberRole.MEMBER,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...over,
  });

  beforeEach(() => {
    boardsRepository = mock<BoardsRepository>();
    boardAccessService = mock<BoardAccessService>();
    boardMembersService = mock<BoardMembersService>();
    storageService = mockStorageService();
    eventEmitter = mock<EventEmitter2>();
    eventEmitter.emit.mockReturnValue(true);
    // Actor mặc định là ADMIN; test leo thang quyền tự override thành PM.
    boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.ADMIN);
    service = new BoardsService(
      boardsRepository,
      boardAccessService,
      boardMembersService,
      eventEmitter,
      storageService,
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
          assignee: null,
          issueTypeId: null,
          issueType: null,
          dueDate: null,
          position: 0,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          _count: { comments: 0 },
        },
      ] as never);

      const result = await service.duplicate(user, 1, dto);

      expect(result.id).toBe(99);
      expect(result.boardCode).toBe('COPY');
      expect(result.columns[0].cards).toHaveLength(1);
      expect(result.columns[0].cards[0].title).toBe('Copied card');
    });
  });

  describe('findOne', () => {
    it('should return what each board card shows: assignee, issue type, due date and comment count', async () => {
      const board = makeBoardRecord({ id: 9 });
      boardsRepository.findBoardDetail.mockResolvedValue(board as never);
      const dueDate = new Date('2026-11-04T00:00:00Z');
      boardsRepository.findBoardCards.mockResolvedValue([
        {
          id: 11,
          boardId: 9,
          columnId: board.columns[0].id,
          cardNumber: 3,
          cardCode: 'TB-3',
          title: 'Build the login API',
          description: null,
          priority: 3,
          assigneeUserId: 8,
          assignee: {
            id: 8,
            email: 'bob@example.com',
            displayName: 'Bob',
            avatar: 'avatars/8.png',
          },
          issueTypeId: 2,
          issueType: { id: 2, boardId: 9, name: 'Bug', statusColor: 3 },
          dueDate,
          position: 0,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          _count: { comments: 4 },
        },
      ] as never);

      const result = await service.findOne(user, 9, {});

      expect(result.columns[0].cards[0]).toMatchObject({
        assigneeUserId: 8,
        assignee: {
          id: 8,
          email: 'bob@example.com',
          displayName: 'Bob',
          avatar: publicFileUrl('avatars/8.png'),
        },
        issueTypeId: 2,
        issueType: { id: 2, name: 'Bug', statusColor: 3 },
        dueDate,
        countComment: 4,
      });
      expect(result.columns[0].cards[0]).not.toHaveProperty('_count');
    });

    it('should pass the assignee and issue type filters through to the card query', async () => {
      boardsRepository.findBoardDetail.mockResolvedValue(
        makeBoardRecord({ id: 9 }) as never,
      );
      boardsRepository.findBoardCards.mockResolvedValue([]);

      await service.findOne(user, 9, { assigneeUserId: 7, issueTypeId: 8 });

      expect(boardsRepository.findBoardCards).toHaveBeenCalledWith(9, {
        assigneeUserId: 7,
        issueTypeId: 8,
      });
    });

    it('should return null assignee and issue type for an unassigned, untyped card', async () => {
      const board = makeBoardRecord({ id: 9 });
      boardsRepository.findBoardDetail.mockResolvedValue(board as never);
      boardsRepository.findBoardCards.mockResolvedValue([
        {
          id: 12,
          boardId: 9,
          columnId: board.columns[0].id,
          cardNumber: 4,
          cardCode: 'TB-4',
          title: 'Plain card',
          description: null,
          priority: null,
          assigneeUserId: null,
          assignee: null,
          issueTypeId: null,
          issueType: null,
          dueDate: null,
          position: 0,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          _count: { comments: 0 },
        },
      ] as never);

      const result = await service.findOne(user, 9, {});

      expect(result.columns[0].cards[0]).toMatchObject({
        assignee: null,
        issueType: null,
        dueDate: null,
        countComment: 0,
      });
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
          assignee: null,
          issueTypeId: null,
          issueType: null,
          dueDate: null,
          position: 0,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          _count: { comments: 0 },
        },
      ] as never);

      const result = await service.createSample(user, sampleDto);

      expect(result.id).toBe(99);
      expect(result.columns[0].cards[0].cardCode).toBe('SAMPLE-1');
    });
  });

  describe('updateMemberRole', () => {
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

    it('should reject the actor changing their own role and not emit', async () => {
      await expect(
        service.updateMemberRole(user, 1, 7, { role: BoardMemberRole.PM }),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: 'BOARD_ROLE_CHANGE_FORBIDDEN' },
      });
      expect(boardMembersService.getActiveMember).not.toHaveBeenCalled();
      expect(boardsRepository.updateMemberRole).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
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

    it('should emit board.member-removed to the removed user on removeMember', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());
      boardsRepository.findBoardById.mockResolvedValue(
        makeBoardRecord({ id: 1, title: 'Sprint board' }),
      );
      boardsRepository.softDeleteMember.mockResolvedValue(undefined);

      await service.removeMember(user, 1, 8);

      expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        NOTIFICATION_EVENTS.BOARD_MEMBER_REMOVED,
        {
          boardId: 1,
          boardTitle: 'Sprint board',
          targetUserId: 8,
          actorUserId: user.userId,
        },
      );
      // emit sau khi đã soft-delete: listener không thể chạy trước khi DB đổi
      expect(
        boardsRepository.softDeleteMember.mock.invocationCallOrder[0],
      ).toBeLessThan(eventEmitter.emit.mock.invocationCallOrder[0]);
    });

    it('should not emit when removeMember fails before the soft delete', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(
        makeMember({ role: BoardMemberRole.ADMIN }),
      );
      boardsRepository.countActiveAdmins.mockResolvedValue(1);

      await expect(service.removeMember(user, 1, 8)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: 'CANNOT_REMOVE_LAST_ADMIN',
        }),
      });
      expect(boardsRepository.softDeleteMember).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });

  /**
   * Chống leo thang quyền: PM không được cấp/đụng vào role ADMIN, không ai tự
   * đổi role/xoá chính mình qua endpoint quản lý thành viên.
   */
  describe('member role escalation guard', () => {
    const forbidden = {
      status: HttpStatus.FORBIDDEN,
      response: { errorCode: 'BOARD_ROLE_CHANGE_FORBIDDEN' },
    };

    beforeEach(() => {
      boardsRepository.countActiveAdmins.mockResolvedValue(2);
      boardsRepository.softDeleteMember.mockResolvedValue(undefined);
    });

    it('should reject a PM promoting themselves to ADMIN', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);

      await expect(
        service.updateMemberRole(user, 1, 7, { role: BoardMemberRole.ADMIN }),
      ).rejects.toMatchObject(forbidden);
      expect(boardsRepository.updateMemberRole).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should reject a PM assigning the ADMIN role to a MEMBER', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());

      await expect(
        service.updateMemberRole(user, 1, 8, { role: BoardMemberRole.ADMIN }),
      ).rejects.toMatchObject(forbidden);
      expect(boardAccessService.findMemberRole).toHaveBeenCalledWith(1, 7);
      expect(boardsRepository.updateMemberRole).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should reject a PM changing the role of an ADMIN', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      boardMembersService.getActiveMember.mockResolvedValue(
        makeMember({ role: BoardMemberRole.ADMIN }),
      );

      await expect(
        service.updateMemberRole(user, 1, 8, { role: BoardMemberRole.MEMBER }),
      ).rejects.toMatchObject(forbidden);
      expect(boardsRepository.countActiveAdmins).not.toHaveBeenCalled();
      expect(boardsRepository.updateMemberRole).not.toHaveBeenCalled();
    });

    it('should reject a PM removing an ADMIN', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      boardMembersService.getActiveMember.mockResolvedValue(
        makeMember({ role: BoardMemberRole.ADMIN }),
      );

      await expect(service.removeMember(user, 1, 8)).rejects.toMatchObject(
        forbidden,
      );
      expect(boardsRepository.softDeleteMember).not.toHaveBeenCalled();
    });

    it('should reject the actor removing themselves', async () => {
      await expect(service.removeMember(user, 1, 7)).rejects.toMatchObject(
        forbidden,
      );
      expect(boardMembersService.getActiveMember).not.toHaveBeenCalled();
      expect(boardsRepository.softDeleteMember).not.toHaveBeenCalled();
    });

    it('should allow a PM to demote another PM to MEMBER', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      boardMembersService.getActiveMember.mockResolvedValue(
        makeMember({ role: BoardMemberRole.PM }),
      );
      boardsRepository.updateMemberRole.mockResolvedValue({
        userId: 8,
        role: BoardMemberRole.MEMBER,
      });

      const result = await service.updateMemberRole(user, 1, 8, {
        role: BoardMemberRole.MEMBER,
      });

      expect(result).toEqual({ userId: 8, role: BoardMemberRole.MEMBER });
      expect(boardsRepository.updateMemberRole).toHaveBeenCalledWith(
        3,
        BoardMemberRole.MEMBER,
      );
    });

    it('should allow a PM to remove a MEMBER', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());

      await service.removeMember(user, 1, 8);

      expect(boardsRepository.softDeleteMember).toHaveBeenCalledWith(3);
    });

    it('should allow an ADMIN to promote a MEMBER to ADMIN', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());
      boardsRepository.updateMemberRole.mockResolvedValue({
        userId: 8,
        role: BoardMemberRole.ADMIN,
      });

      const result = await service.updateMemberRole(user, 1, 8, {
        role: BoardMemberRole.ADMIN,
      });

      expect(result).toEqual({ userId: 8, role: BoardMemberRole.ADMIN });
      expect(boardsRepository.updateMemberRole).toHaveBeenCalledWith(
        3,
        BoardMemberRole.ADMIN,
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED,
        expect.objectContaining({ newRole: BoardMemberRole.ADMIN }),
      );
    });

    it('should allow an ADMIN to remove another ADMIN when one more remains', async () => {
      boardMembersService.getActiveMember.mockResolvedValue(
        makeMember({ role: BoardMemberRole.ADMIN }),
      );

      await service.removeMember(user, 1, 8);

      expect(boardsRepository.countActiveAdmins).toHaveBeenCalledWith(1);
      expect(boardsRepository.softDeleteMember).toHaveBeenCalledWith(3);
    });

    it('should reject with INSUFFICIENT_BOARD_PERMISSION when the actor is no longer a member', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(null);
      boardMembersService.getActiveMember.mockResolvedValue(makeMember());

      await expect(
        service.updateMemberRole(user, 1, 8, { role: BoardMemberRole.PM }),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: 'INSUFFICIENT_BOARD_PERMISSION' },
      });
      expect(boardsRepository.updateMemberRole).not.toHaveBeenCalled();
    });
  });
});
