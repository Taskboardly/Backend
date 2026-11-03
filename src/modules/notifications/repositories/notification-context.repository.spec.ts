import { DeepMockProxy, mockDeep } from 'jest-mock-extended';
import { BoardMemberRole } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import {
  NotificationContextRepository,
  cardContextSelect,
  dueCardSelect,
} from './notification-context.repository';

describe('NotificationContextRepository', () => {
  let prisma: DeepMockProxy<PrismaService>;
  let repository: NotificationContextRepository;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    repository = new NotificationContextRepository(prisma);
  });

  describe('findCardContext', () => {
    it('should query a live card on a live board with the context select', async () => {
      await repository.findCardContext(5);

      expect(prisma.card.findFirst).toHaveBeenCalledWith({
        where: { id: 5, deletedAt: null, board: { deletedAt: null } },
        select: cardContextSelect,
      });
    });
  });

  describe('findBoardContext', () => {
    it('should query a live board with id, title and boardCode', async () => {
      await repository.findBoardContext(3);

      expect(prisma.board.findFirst).toHaveBeenCalledWith({
        where: { id: 3, deletedAt: null },
        select: { id: true, title: true, boardCode: true },
      });
    });
  });

  describe('findColumnTitles', () => {
    it('should return an empty map without querying when no ids are given', async () => {
      const result = await repository.findColumnTitles([]);

      expect(result.size).toBe(0);
      expect(prisma.column.findMany).not.toHaveBeenCalled();
    });

    it('should dedupe ids, not filter deletedAt and return a map of titles', async () => {
      prisma.column.findMany.mockResolvedValue([
        { id: 1, title: 'To Do' },
        { id: 2, title: 'Done' },
      ] as never);

      const result = await repository.findColumnTitles([1, 2, 1]);

      expect(prisma.column.findMany).toHaveBeenCalledWith({
        where: { id: { in: [1, 2] } },
        select: { id: true, title: true },
      });
      expect(result.get(1)).toBe('To Do');
      expect(result.get(2)).toBe('Done');
    });
  });

  describe('findActorSnapshot', () => {
    it('should resolve null without querying when userId is null', async () => {
      await expect(repository.findActorSnapshot(null)).resolves.toBeNull();
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('should query the user by id with id and displayName', async () => {
      await repository.findActorSnapshot(7);

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 7 },
        select: { id: true, displayName: true },
      });
    });
  });

  describe('findActiveMembers', () => {
    it('should resolve an empty array without querying when no ids are given', async () => {
      await expect(repository.findActiveMembers(1, [])).resolves.toEqual([]);
      expect(prisma.boardMember.findMany).not.toHaveBeenCalled();
    });

    it('should require an active membership and an active user', async () => {
      await repository.findActiveMembers(1, [2, 3]);

      expect(prisma.boardMember.findMany).toHaveBeenCalledWith({
        where: {
          boardId: 1,
          userId: { in: [2, 3] },
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
        select: { userId: true, role: true },
      });
    });
  });

  describe('findActiveUsers', () => {
    it('should resolve an empty array without querying when no ids are given', async () => {
      await expect(repository.findActiveUsers([])).resolves.toEqual([]);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('should return the ids of active, non-deleted users', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 2 }] as never);

      const result = await repository.findActiveUsers([2, 3]);

      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: { id: { in: [2, 3] }, isActive: true, deletedAt: null },
        select: { id: true },
      });
      expect(result).toEqual([2]);
    });
  });

  describe('findActiveUsersByUserCodes', () => {
    it('should resolve an empty array without querying when no codes are given', async () => {
      await expect(repository.findActiveUsersByUserCodes([])).resolves.toEqual(
        [],
      );
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('should query active users by userCode', async () => {
      await repository.findActiveUsersByUserCodes(['U-000001']);

      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          userCode: { in: ['U-000001'] },
          isActive: true,
          deletedAt: null,
        },
        select: { id: true, userCode: true, displayName: true },
      });
    });
  });

  describe('findActiveMembersByRole', () => {
    it('should query active members of the board with any of the given roles', async () => {
      await repository.findActiveMembersByRole(1, [
        BoardMemberRole.ADMIN,
        BoardMemberRole.PM,
      ]);

      expect(prisma.boardMember.findMany).toHaveBeenCalledWith({
        where: {
          boardId: 1,
          role: { in: [BoardMemberRole.ADMIN, BoardMemberRole.PM] },
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
        select: { userId: true, role: true },
      });
    });

    it('should return an empty array without querying when no role is given', async () => {
      await expect(repository.findActiveMembersByRole(1, [])).resolves.toEqual(
        [],
      );
      expect(prisma.boardMember.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findDueCardsBatch', () => {
    it('should query live cards on live columns/boards in the due range, keyset by id', async () => {
      const range = {
        from: new Date('2026-09-26T00:00:00.000Z'),
        to: new Date('2026-09-27T00:00:00.000Z'),
      };

      await repository.findDueCardsBatch(range, 40, 500);

      expect(prisma.card.findMany).toHaveBeenCalledWith({
        where: {
          id: { gt: 40 },
          deletedAt: null,
          dueDate: { gte: range.from, lte: range.to },
          column: { deletedAt: null },
          board: { deletedAt: null },
        },
        orderBy: { id: 'asc' },
        take: 500,
        select: dueCardSelect,
      });
    });
  });

  describe('findLastColumnIdByBoard', () => {
    it('should return an empty map without querying when no board is given', async () => {
      const result = await repository.findLastColumnIdByBoard([]);

      expect(result.size).toBe(0);
      expect(prisma.column.findMany).not.toHaveBeenCalled();
    });

    it('should pick the highest position (then id) live column per board', async () => {
      prisma.column.findMany.mockResolvedValue([
        { boardId: 1, id: 4 },
        { boardId: 2, id: 9 },
      ] as never);

      const result = await repository.findLastColumnIdByBoard([1, 2]);

      expect(prisma.column.findMany).toHaveBeenCalledWith({
        where: { boardId: { in: [1, 2] }, deletedAt: null },
        orderBy: [{ boardId: 'asc' }, { position: 'desc' }, { id: 'desc' }],
        distinct: ['boardId'],
        select: { boardId: true, id: true },
      });
      expect(result).toEqual(
        new Map([
          [1, 4],
          [2, 9],
        ]),
      );
    });
  });
});
