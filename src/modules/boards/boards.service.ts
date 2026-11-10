import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BoardMemberRole, Prisma } from '@prisma/client';
import { BoardMembersService } from '@modules/board-members/board-members.service';
import {
  NOTIFICATION_EVENTS,
  emitNotificationEvent,
} from '@modules/notifications/notification-events';
import { JwtPayload } from '@/types/jwt-payload.type';
import {
  BoardAccessService,
  ensureCanManageBoardRole,
} from './board-access.service';
import {
  CreateBoardDto,
  CreateSampleBoardDto,
  DuplicateBoardDto,
  GetBoardDetailQueryDto,
  GetBoardUsersQueryDto,
  UpdateBoardDto,
  UpdateMemberRoleDto,
} from './dto/board.dto';
import { DEFAULT_SAMPLE_BOARD_LOCALE } from './constants';
import {
  BoardCardResponseDto,
  BoardColumnResponseDto,
  BoardMemberResponseDto,
  BoardResponseDto,
  BoardUserResponseDto,
  BoardUsersResponseDto,
} from './dto/board-response.dto';
import { BoardsRepository } from './repositories/boards.repository';
import { StorageService } from '@shared/storage/storage.service';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';

type BoardDetail = NonNullable<
  Awaited<ReturnType<BoardsRepository['findBoardDetail']>>
>;
type BoardListItem = Awaited<
  ReturnType<BoardsRepository['findBoardsByUser']>
>[number];
type BoardCard = Awaited<
  ReturnType<BoardsRepository['findBoardCards']>
>[number];

@Injectable()
export class BoardsService {
  constructor(
    private readonly boardsRepository: BoardsRepository,
    private readonly boardAccessService: BoardAccessService,
    private readonly boardMembersService: BoardMembersService,
    private readonly eventEmitter: EventEmitter2,
    private readonly storageService: StorageService,
  ) {}

  async create(
    user: JwtPayload,
    dto: CreateBoardDto,
  ): Promise<BoardResponseDto> {
    await this.ensureBoardCodeAvailable(dto.boardCode);
    const board = await this.handleUniqueConflict(() =>
      this.boardsRepository.createBoardWithDefaults({
        dto,
        userId: user.userId,
      }),
    );

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.toBoardResponse(board, []);
  }

  /**
   * Nhân bản board nguồn (cột, loại issue, milestone, card) thành board mới
   * do người thực hiện làm ADMIN duy nhất. Không copy comment/attachment/
   * lịch sử. Quyền đọc board nguồn đã được `BoardRolesGuard`/`@BoardMember()`
   * ở controller kiểm tra trước khi vào đây.
   */
  async duplicate(
    user: JwtPayload,
    sourceBoardId: number,
    dto: DuplicateBoardDto,
  ): Promise<BoardResponseDto> {
    await this.ensureBoardCodeAvailable(dto.boardCode);

    const board = await this.handleUniqueConflict(() =>
      this.boardsRepository.duplicateBoard({
        sourceBoardId,
        dto,
        userId: user.userId,
      }),
    );

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    const cards = await this.boardsRepository.findBoardCards(board.id);
    return this.toBoardResponse(board, cards);
  }

  /**
   * Tạo project mẫu: board có sẵn cột, loại issue, milestone và ticket demo để
   * người dùng chưa quen tool xem trước một dự án thật trông như thế nào.
   * Không cần board nguồn — dữ liệu mẫu nằm trong code.
   */
  async createSample(
    user: JwtPayload,
    dto: CreateSampleBoardDto,
  ): Promise<BoardResponseDto> {
    await this.ensureBoardCodeAvailable(dto.boardCode);

    const board = await this.handleUniqueConflict(() =>
      this.boardsRepository.createSampleBoard({
        dto,
        userId: user.userId,
        locale: dto.locale ?? DEFAULT_SAMPLE_BOARD_LOCALE,
      }),
    );

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.BAD_REQUEST,
      );
    }

    const cards = await this.boardsRepository.findBoardCards(board.id);
    return this.toBoardResponse(board, cards);
  }

  async findAll(user: JwtPayload): Promise<BoardResponseDto[]> {
    const boards = await this.boardsRepository.findBoardsByUser(user.userId);
    return boards.map((board) => this.toBoardResponse(board, []));
  }

  async findOne(
    user: JwtPayload,
    boardId: number,
    query: GetBoardDetailQueryDto,
  ): Promise<BoardResponseDto> {
    const board = await this.boardsRepository.findBoardDetail(boardId);

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.BAD_REQUEST,
      );
    }

    const cards = await this.boardsRepository.findBoardCards(boardId, {
      assigneeUserId: query.assigneeUserId,
      issueTypeId: query.issueTypeId,
    });

    return this.toBoardResponse(board, cards);
  }

  async findOneByCode(
    user: JwtPayload,
    boardCode: string,
    query: GetBoardDetailQueryDto,
  ): Promise<BoardResponseDto> {
    const boardRecord =
      await this.boardsRepository.findBoardIdByCode(boardCode);
    if (!boardRecord) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    await this.boardAccessService.ensureMember(boardRecord.id, user.userId);
    const board = await this.boardsRepository.findBoardDetailByCode(boardCode);

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.BAD_REQUEST,
      );
    }

    const cards = await this.boardsRepository.findBoardCards(board.id, {
      assigneeUserId: query.assigneeUserId,
      issueTypeId: query.issueTypeId,
    });

    return this.toBoardResponse(board, cards);
  }

  async findByCode(code: string) {
    return this.boardsRepository.findByCode(code);
  }

  async findById(id: number) {
    return this.boardsRepository.findBoardById(id);
  }

  async update(
    user: JwtPayload,
    boardId: number,
    dto: UpdateBoardDto,
  ): Promise<BoardResponseDto> {
    const existingBoard = await this.boardsRepository.findBoardById(boardId);

    if (!existingBoard) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    if (dto.columns) {
      await this.ensureColumnsBelongToBoard(boardId, dto.columns);
    }

    const data: {
      title?: string;
      boardCode?: string;
      description?: string;
      type?: UpdateBoardDto['type'];
    } = {};

    if (dto.title !== undefined && dto.title !== existingBoard.title) {
      data.title = dto.title;
    }

    if (
      dto.boardCode !== undefined &&
      dto.boardCode !== existingBoard.boardCode
    ) {
      const cardCount = await this.boardsRepository.countCards(boardId);

      if (cardCount > 0) {
        throw new BusinessException(
          ErrorCode.BOARD_CODE_UPDATE_FORBIDDEN,
          HttpStatus.BAD_REQUEST,
        );
      }

      await this.ensureBoardCodeAvailable(dto.boardCode, boardId);
      data.boardCode = dto.boardCode;
    }

    if (dto.description !== undefined) {
      data.description = dto.description;
    }

    if (dto.type !== undefined) {
      data.type = dto.type;
    }

    const board = await this.handleUniqueConflict(() =>
      this.boardsRepository.updateBoard(boardId, data, dto.columns),
    );

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.BAD_REQUEST,
      );
    }

    const cards = await this.boardsRepository.findBoardCards(boardId);
    return this.toBoardResponse(board, cards);
  }

  async findUsers(
    user: JwtPayload,
    boardId: number,
    query: GetBoardUsersQueryDto,
  ): Promise<BoardUsersResponseDto> {
    const result = await this.boardsRepository.findBoardUsers(boardId, query);

    return {
      total: result.total,
      items: result.items.map((item): BoardUserResponseDto => {
        const emailPrefix = item.user.email.split('@')[0] || item.user.email;

        return {
          userId: item.user.id,
          role: item.role,
          email: item.user.email,
          username: emailPrefix,
          displayName: item.user.displayName,
          avatar: this.storageService.toPublicUrl(item.user.avatar),
          userCode: item.user.userCode,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        };
      }),
    };
  }

  async updateMemberRole(
    user: JwtPayload,
    boardId: number,
    targetUserId: number,
    dto: UpdateMemberRoleDto,
  ): Promise<BoardMemberResponseDto> {
    this.ensureNotSelf(user, targetUserId);
    const [actorRole, member] = await Promise.all([
      this.boardAccessService.findMemberRole(boardId, user.userId),
      this.ensureBoardMember(boardId, targetUserId),
    ]);
    // PM không được cấp role ADMIN hay đổi role của một ADMIN.
    ensureCanManageBoardRole(actorRole, [member.role, dto.role]);

    if (member.role === dto.role) {
      return { userId: targetUserId, role: member.role };
    }

    if (
      member.role === BoardMemberRole.ADMIN &&
      dto.role !== BoardMemberRole.ADMIN
    ) {
      await this.ensureNotLastAdmin(boardId);
    }

    const updated = await this.boardsRepository.updateMemberRole(
      member.id,
      dto.role,
    );

    // Actor không tự đổi được role mình (ensureNotSelf) nên target luôn khác actor;
    // listener vẫn tự loại actor (README 4.3 rule 1).
    emitNotificationEvent(
      this.eventEmitter,
      NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED,
      {
        boardId,
        targetUserId,
        actorUserId: user.userId,
        oldRole: member.role,
        newRole: updated.role,
      },
    );

    return { userId: updated.userId, role: updated.role };
  }

  async removeMember(
    user: JwtPayload,
    boardId: number,
    targetUserId: number,
  ): Promise<void> {
    this.ensureNotSelf(user, targetUserId);
    const [actorRole, member, board] = await Promise.all([
      this.boardAccessService.findMemberRole(boardId, user.userId),
      this.ensureBoardMember(boardId, targetUserId),
      this.boardsRepository.findBoardById(boardId),
    ]);
    // PM không được xoá một ADMIN.
    ensureCanManageBoardRole(actorRole, [member.role]);

    if (member.role === BoardMemberRole.ADMIN) {
      await this.ensureNotLastAdmin(boardId);
    }

    await this.boardsRepository.softDeleteMember(member.id);

    // Người bị gỡ đang mở board này sẽ bị đẩy ra ngay qua socket (gateway lắng
    // nghe event), không phải chờ request API kế tiếp trả 403 NOT_BOARD_MEMBER.
    emitNotificationEvent(
      this.eventEmitter,
      NOTIFICATION_EVENTS.BOARD_MEMBER_REMOVED,
      {
        boardId,
        boardTitle: board?.title ?? '',
        targetUserId,
        actorUserId: user.userId,
      },
    );
  }

  /**
   * Không tự đổi role/xoá chính mình qua endpoint quản lý thành viên: chặn PM
   * tự nâng mình lên ADMIN rồi hạ admin gốc.
   */
  private ensureNotSelf(user: JwtPayload, targetUserId: number): void {
    if (user.userId === targetUserId) {
      throw new BusinessException(
        ErrorCode.BOARD_ROLE_CHANGE_FORBIDDEN,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private async ensureBoardMember(boardId: number, targetUserId: number) {
    const member = await this.boardMembersService.getActiveMember(
      boardId,
      targetUserId,
    );

    if (!member) {
      throw new BusinessException(
        ErrorCode.BOARD_MEMBER_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    return member;
  }

  private async ensureNotLastAdmin(boardId: number): Promise<void> {
    const adminCount = await this.boardsRepository.countActiveAdmins(boardId);

    if (adminCount <= 1) {
      throw new BusinessException(
        ErrorCode.CANNOT_REMOVE_LAST_ADMIN,
        HttpStatus.CONFLICT,
      );
    }
  }

  private async ensureBoardCodeAvailable(
    boardCode: string,
    currentBoardId?: number,
  ): Promise<void> {
    const existing = await this.boardsRepository.findByCode(boardCode);

    if (existing && existing.id !== currentBoardId) {
      throw new BusinessException(
        ErrorCode.BOARD_CODE_EXISTS,
        HttpStatus.CONFLICT,
      );
    }
  }

  private async ensureColumnsBelongToBoard(
    boardId: number,
    columns: { id: number; position: number }[],
  ): Promise<void> {
    const uniqueColumnIds = [...new Set(columns.map((column) => column.id))];
    const matchingCount = await this.boardsRepository.countMatchingColumns(
      boardId,
      uniqueColumnIds,
    );

    if (matchingCount !== uniqueColumnIds.length) {
      throw new BusinessException(
        ErrorCode.COLUMNS_NOT_BELONG_TO_BOARD,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private async handleUniqueConflict<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new BusinessException(
          ErrorCode.BOARD_CODE_EXISTS,
          HttpStatus.CONFLICT,
        );
      }

      throw error;
    }
  }

  private toBoardResponse(
    board: BoardDetail | BoardListItem,
    cards: BoardCard[],
  ): BoardResponseDto {
    const cardsByColumnId = this.groupCardsByColumnId(cards);

    return {
      id: board.id,
      title: board.title,
      boardCode: board.boardCode,
      description: board.description,
      type: board.type,
      members: board.members.map((member) => ({
        userId: member.userId,
        role: member.role,
      })),
      columns: board.columns.map(
        (column): BoardColumnResponseDto => ({
          id: column.id,
          boardId: column.boardId,
          title: column.title,
          statusColor: column.statusColor,
          position: column.position,
          createdAt: column.createdAt,
          updatedAt: column.updatedAt,
          cards: cardsByColumnId.get(column.id) ?? [],
        }),
      ),
      createdAt: board.createdAt,
      updatedAt: board.updatedAt,
    };
  }

  private groupCardsByColumnId(cards: BoardCard[]) {
    const cardsByColumnId = new Map<number, BoardCardResponseDto[]>();

    for (const card of cards) {
      const list = cardsByColumnId.get(card.columnId) ?? [];
      list.push({
        id: card.id,
        boardId: card.boardId,
        columnId: card.columnId,
        cardNumber: card.cardNumber,
        cardCode: card.cardCode,
        title: card.title,
        description: card.description,
        priority: card.priority,
        assigneeUserId: card.assigneeUserId,
        assignee: this.storageService.withAvatarUrl(card.assignee),
        issueTypeId: card.issueTypeId,
        issueType: card.issueType,
        dueDate: card.dueDate,
        countComment: card._count.comments,
        position: card.position,
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
      });
      cardsByColumnId.set(card.columnId, list);
    }

    return cardsByColumnId;
  }
}
