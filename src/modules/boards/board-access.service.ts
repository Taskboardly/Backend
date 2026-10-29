import { HttpStatus, Injectable } from '@nestjs/common';
import { BoardMemberRole } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';

/** Roles allowed to manage a board (mutations on board sub-resources). */
export const BOARD_MANAGER_ROLES: BoardMemberRole[] = [
  BoardMemberRole.ADMIN,
  BoardMemberRole.PM,
];

/**
 * Roles allowed to contribute content (cards, comments). Everyone except
 * GUEST, who has read-only access to the board.
 */
export const BOARD_CONTRIBUTOR_ROLES: BoardMemberRole[] = [
  BoardMemberRole.ADMIN,
  BoardMemberRole.PM,
  BoardMemberRole.MEMBER,
];

/**
 * Chặn leo thang quyền khi đổi role/xoá thành viên hay cấp role qua lời mời.
 * Guard chỉ bảo đảm actor là ADMIN/PM; ở đây thêm: chỉ ADMIN mới được cấp role
 * ADMIN hoặc đụng vào thành viên/lời mời đang là ADMIN. `roles` gồm role hiện
 * tại của target (nếu có) và role sắp gán (nếu có). Hàm thuần để service nào
 * cũng gọi được sau khi đã lấy role của actor qua `findMemberRole`.
 */
export function ensureCanManageBoardRole(
  actorRole: BoardMemberRole | null,
  roles: BoardMemberRole[],
): void {
  if (!actorRole || !BOARD_MANAGER_ROLES.includes(actorRole)) {
    throw new BusinessException(
      ErrorCode.INSUFFICIENT_BOARD_PERMISSION,
      HttpStatus.FORBIDDEN,
    );
  }

  if (
    actorRole !== BoardMemberRole.ADMIN &&
    roles.includes(BoardMemberRole.ADMIN)
  ) {
    throw new BusinessException(
      ErrorCode.BOARD_ROLE_CHANGE_FORBIDDEN,
      HttpStatus.FORBIDDEN,
    );
  }
}

@Injectable()
export class BoardAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureMember(boardId: number, userId: number) {
    const board = await this.prisma.board.findFirst({
      where: { id: boardId, deletedAt: null },
      select: { id: true },
    });

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    const member = await this.prisma.boardMember.findFirst({
      where: {
        boardId,
        userId,
        deletedAt: null,
      },
      select: {
        userId: true,
        role: true,
      },
    });

    if (!member) {
      throw new BusinessException(
        ErrorCode.NOT_BOARD_MEMBER,
        HttpStatus.FORBIDDEN,
      );
    }

    return member;
  }

  async ensureRole(boardId: number, userId: number, roles: BoardMemberRole[]) {
    const member = await this.ensureMember(boardId, userId);

    if (!roles.includes(member.role)) {
      throw new BusinessException(
        ErrorCode.INSUFFICIENT_BOARD_PERMISSION,
        HttpStatus.FORBIDDEN,
      );
    }

    return member;
  }

  /** Role hiện tại của user trên board; null nếu không (còn) là thành viên. */
  async findMemberRole(
    boardId: number,
    userId: number,
  ): Promise<BoardMemberRole | null> {
    const member = await this.prisma.boardMember.findFirst({
      where: { boardId, userId, deletedAt: null },
      select: { role: true },
    });

    return member?.role ?? null;
  }
}
