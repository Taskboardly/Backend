import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BoardMemberRole, BoardInvitationStatus, Prisma } from '@prisma/client';
import { mock, MockProxy } from 'jest-mock-extended';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { EmailProvider } from '@/providers/brevo.provider';
import { BoardMembersService } from '@modules/board-members/board-members.service';
import { BoardAccessService } from '@modules/boards/board-access.service';
import { BoardsService } from '@modules/boards/boards.service';
import { NOTIFICATION_EVENTS } from '@modules/notifications/notification-events';
import { UsersService } from '@modules/users/users.service';
import { InvitationsService } from './invitations.service';
import { InvitationsRepository } from './repositories/invitations.repository';
import { makeJwtPayload } from '../../../test/factories/jwt-payload.factory';
import { makeInvitationRecord } from '../../../test/factories/invitation.factory';
import { makeUserEntity } from '../../../test/factories/user.factory';
import { StorageService } from '@shared/storage/storage.service';
import { mockStorageService } from '../../../test/factories/storage.factory';

describe('InvitationsService', () => {
  let service: InvitationsService;
  let invitationsRepository: MockProxy<InvitationsRepository>;
  let boardMembersService: MockProxy<BoardMembersService>;
  let boardsService: MockProxy<BoardsService>;
  let boardAccessService: MockProxy<BoardAccessService>;
  let usersService: MockProxy<UsersService>;
  let configService: MockProxy<ConfigService>;
  let emailProvider: MockProxy<EmailProvider>;
  let eventEmitter: MockProxy<EventEmitter2>;
  let storageService: MockProxy<StorageService>;

  const board = { id: 1, title: 'Taskboardly Board', boardCode: 'BLB' };
  const inviter = makeUserEntity({
    id: 1,
    displayName: 'Inviter',
    email: 'inviter@example.com',
  });

  beforeEach(() => {
    invitationsRepository = mock<InvitationsRepository>();
    boardMembersService = mock<BoardMembersService>();
    boardsService = mock<BoardsService>();
    boardAccessService = mock<BoardAccessService>();
    usersService = mock<UsersService>();
    storageService = mockStorageService();
    configService = mock<ConfigService>();
    emailProvider = mock<EmailProvider>();
    eventEmitter = mock<EventEmitter2>();
    eventEmitter.emit.mockReturnValue(true);

    service = new InvitationsService(
      invitationsRepository,
      boardMembersService,
      boardsService,
      boardAccessService,
      usersService,
      configService,
      emailProvider,
      eventEmitter,
      storageService,
    );

    configService.getOrThrow.mockReturnValue('https://frontend.example.com');
    // Actor mặc định là ADMIN; test leo thang quyền tự override thành PM.
    boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.ADMIN);
  });

  describe('createForBoard', () => {
    const user = makeJwtPayload({ userId: 1 });
    const dto = { email: 'invitee@example.com', role: BoardMemberRole.MEMBER };

    beforeEach(() => {
      boardsService.findById.mockResolvedValue(board as any);
      usersService.findByIdForAuth.mockResolvedValue(inviter);
      boardMembersService.getActiveMemberByEmail.mockResolvedValue(null);
      usersService.findByEmail.mockResolvedValue(null);
      invitationsRepository.create.mockResolvedValue(makeInvitationRecord());
    });

    it('should throw BOARD_NOT_FOUND when the board does not exist', async () => {
      boardsService.findById.mockResolvedValue(null);

      const promise = service.createForBoard(user, 1, dto);

      await expect(promise).rejects.toBeInstanceOf(BusinessException);
      await promise.catch((error: BusinessException) => {
        expect(error.getStatus()).toBe(HttpStatus.NOT_FOUND);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({ errorCode: ErrorCode.BOARD_NOT_FOUND }),
        );
      });
      expect(invitationsRepository.create).not.toHaveBeenCalled();
    });

    it('should throw USER_NOT_FOUND when the inviter does not exist', async () => {
      usersService.findByIdForAuth.mockResolvedValue(null);

      const promise = service.createForBoard(user, 1, dto);

      await expect(promise).rejects.toBeInstanceOf(BusinessException);
      await promise.catch((error: BusinessException) => {
        expect(error.getStatus()).toBe(HttpStatus.NOT_FOUND);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({ errorCode: ErrorCode.USER_NOT_FOUND }),
        );
      });
      expect(invitationsRepository.create).not.toHaveBeenCalled();
    });

    it('should normalize the email before checking active membership', async () => {
      await service.createForBoard(user, 1, {
        email: '  Invitee@Example.COM  ',
        role: BoardMemberRole.MEMBER,
      });

      expect(boardMembersService.getActiveMemberByEmail).toHaveBeenCalledWith(
        1,
        'invitee@example.com',
      );
    });

    it('should throw USER_ALREADY_MEMBER when the email already belongs to an active member', async () => {
      boardMembersService.getActiveMemberByEmail.mockResolvedValue({
        id: 9,
      } as any);

      const promise = service.createForBoard(user, 1, dto);

      await expect(promise).rejects.toBeInstanceOf(BusinessException);
      await promise.catch((error: BusinessException) => {
        expect(error.getStatus()).toBe(HttpStatus.CONFLICT);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({ errorCode: ErrorCode.USER_ALREADY_MEMBER }),
        );
      });
      expect(invitationsRepository.create).not.toHaveBeenCalled();
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should translate a P2002 conflict from the repository into INVITATION_ALREADY_PENDING', async () => {
      const prismaError = Object.create(
        Prisma.PrismaClientKnownRequestError.prototype,
      );
      prismaError.code = 'P2002';
      invitationsRepository.create.mockRejectedValue(prismaError);

      const promise = service.createForBoard(user, 1, dto);

      await expect(promise).rejects.toBeInstanceOf(BusinessException);
      await promise.catch((error: BusinessException) => {
        expect(error.getStatus()).toBe(HttpStatus.CONFLICT);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({
            errorCode: ErrorCode.INVITATION_ALREADY_PENDING,
          }),
        );
      });
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should rethrow non-P2002 errors from the repository unchanged', async () => {
      const otherError = new Error('unexpected failure');
      invitationsRepository.create.mockRejectedValue(otherError);

      await expect(service.createForBoard(user, 1, dto as any)).rejects.toThrow(
        'unexpected failure',
      );
    });

    it('should set inviteeUserId to null and use the register URL when there is no matching user', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      await service.createForBoard(user, 1, dto);

      expect(invitationsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ inviteeUserId: null }),
      );
      const html = emailProvider.sendEmail.mock.calls[0][2];
      expect(html).toContain('/register?invitationToken=');
    });

    it('should set inviteeUserId to null and use the register URL when the user exists but is not active', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ id: 5, isActive: false, email: dto.email }),
      );

      await service.createForBoard(user, 1, dto);

      expect(invitationsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ inviteeUserId: null }),
      );
      const html = emailProvider.sendEmail.mock.calls[0][2];
      expect(html).toContain('/register?invitationToken=');
    });

    it('should set inviteeUserId to the user id and use the accept URL when the user exists and is active', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ id: 5, isActive: true, email: dto.email }),
      );

      await service.createForBoard(user, 1, dto);

      expect(invitationsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ inviteeUserId: 5 }),
      );
      const html = emailProvider.sendEmail.mock.calls[0][2];
      expect(html).toContain('/invitations/');
      expect(html).not.toContain('/register?invitationToken=');
    });

    it('should send the invitation email with the board title, inviter name, and role', async () => {
      await service.createForBoard(user, 1, dto);

      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        dto.email,
        expect.stringContaining(board.title),
        expect.stringContaining(dto.role),
      );
      const html = emailProvider.sendEmail.mock.calls[0][2];
      expect(html).toContain(inviter.displayName);
    });

    it('should fall back to the inviter email in the invitation email when displayName is not set', async () => {
      usersService.findByIdForAuth.mockResolvedValue(
        makeUserEntity({
          id: 1,
          email: 'inviter@example.com',
          displayName: null as unknown as string,
        }),
      );

      await service.createForBoard(user, 1, dto);

      const html = emailProvider.sendEmail.mock.calls[0][2];
      expect(html).toContain('inviter@example.com');
    });

    it('should pass boardId, role, invitedByUserId, and generated token/expiresAt to the repository', async () => {
      await service.createForBoard(user, 1, dto);

      expect(invitationsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          boardId: 1,
          email: dto.email,
          invitedByUserId: inviter.id,
          role: dto.role,
          token: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      );
    });

    it('should return the mapped InvitationResponseDto built from the created record', async () => {
      const record = makeInvitationRecord({ id: 42, email: dto.email });
      invitationsRepository.create.mockResolvedValue(record);

      const result = await service.createForBoard(user, 1, dto);

      expect(result).toEqual({
        id: record.id,
        boardId: record.boardId,
        email: record.email,
        inviteeUserId: record.inviteeUserId,
        invitedByUserId: record.invitedByUserId,
        role: record.role,
        status: record.status,
        expiresAt: record.expiresAt,
        respondedAt: record.respondedAt,
        board: record.board,
        invitee: record.invitee,
        invitedBy: record.invitedBy,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });
    });

    it('should reject a PM inviting as ADMIN', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);

      await expect(
        service.createForBoard(user, 1, {
          ...dto,
          role: BoardMemberRole.ADMIN,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.BOARD_ROLE_CHANGE_FORBIDDEN },
      });
      expect(boardAccessService.findMemberRole).toHaveBeenCalledWith(1, 1);
      expect(invitationsRepository.create).not.toHaveBeenCalled();
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should allow a PM inviting as MEMBER', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);

      await service.createForBoard(user, 1, dto);

      expect(invitationsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ role: BoardMemberRole.MEMBER }),
      );
    });

    it('should allow an ADMIN inviting as ADMIN', async () => {
      await service.createForBoard(user, 1, {
        ...dto,
        role: BoardMemberRole.ADMIN,
      });

      expect(invitationsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ role: BoardMemberRole.ADMIN }),
      );
    });

    it('should throw INSUFFICIENT_BOARD_PERMISSION when the inviter is not a board member', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(null);

      await expect(service.createForBoard(user, 1, dto)).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.INSUFFICIENT_BOARD_PERMISSION },
      });
      expect(invitationsRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('listForBoard', () => {
    const user = makeJwtPayload({ userId: 1 });

    it('should expire pending invitations before fetching the list, in order', async () => {
      const callOrder: string[] = [];
      invitationsRepository.expirePendingForBoard.mockImplementation(
        async () => {
          callOrder.push('expire');
          return 0;
        },
      );
      invitationsRepository.findByBoard.mockImplementation(async () => {
        callOrder.push('find');
        return [];
      });

      await service.listForBoard(user, 1, {});

      expect(invitationsRepository.expirePendingForBoard).toHaveBeenCalledWith(
        1,
      );
      expect(invitationsRepository.findByBoard).toHaveBeenCalledWith(
        1,
        undefined,
      );
      expect(callOrder).toEqual(['expire', 'find']);
    });

    it('should pass the status filter through to findByBoard', async () => {
      invitationsRepository.expirePendingForBoard.mockResolvedValue(0);
      invitationsRepository.findByBoard.mockResolvedValue([]);

      await service.listForBoard(user, 1, {
        status: BoardInvitationStatus.PENDING,
      });

      expect(invitationsRepository.findByBoard).toHaveBeenCalledWith(
        1,
        BoardInvitationStatus.PENDING,
      );
    });

    it('should map each repository record to an InvitationResponseDto', async () => {
      invitationsRepository.expirePendingForBoard.mockResolvedValue(0);
      const recordA = makeInvitationRecord({ id: 1 });
      const recordB = makeInvitationRecord({ id: 2 });
      invitationsRepository.findByBoard.mockResolvedValue([recordA, recordB]);

      const result = await service.listForBoard(user, 1, {});

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual(expect.objectContaining({ id: 1 }));
      expect(result[1]).toEqual(expect.objectContaining({ id: 2 }));
    });

    it('should return an empty array when there are no invitations', async () => {
      invitationsRepository.expirePendingForBoard.mockResolvedValue(0);
      invitationsRepository.findByBoard.mockResolvedValue([]);

      const result = await service.listForBoard(user, 1, {});

      expect(result).toEqual([]);
    });
  });

  describe('revoke', () => {
    const user = makeJwtPayload({ userId: 1 });

    it('should throw BOARD_NOT_FOUND when the board does not exist', async () => {
      boardsService.findById.mockResolvedValue(null);

      await expect(service.revoke(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.BOARD_NOT_FOUND },
      });
      expect(invitationsRepository.findByIdForBoard).not.toHaveBeenCalled();
      expect(invitationsRepository.revoke).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_NOT_FOUND when the invitation does not exist', async () => {
      boardsService.findById.mockResolvedValue(board as any);
      invitationsRepository.findByIdForBoard.mockResolvedValue(null);

      await expect(service.revoke(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.INVITATION_NOT_FOUND },
      });
      expect(invitationsRepository.revoke).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_ALREADY_RESPONDED when the invitation is no longer pending', async () => {
      boardsService.findById.mockResolvedValue(board as any);
      invitationsRepository.findByIdForBoard.mockResolvedValue(
        makeInvitationRecord({ id: 5 }),
      );
      invitationsRepository.revoke.mockResolvedValue(null);

      await expect(service.revoke(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.INVITATION_ALREADY_RESPONDED },
      });
    });

    it('should mark the invitation REVOKED and return the mapped response', async () => {
      boardsService.findById.mockResolvedValue(board as any);
      invitationsRepository.findByIdForBoard.mockResolvedValue(
        makeInvitationRecord({ id: 5, email: 'invitee@example.com' }),
      );
      invitationsRepository.revoke.mockResolvedValue(
        makeInvitationRecord({
          id: 5,
          email: 'invitee@example.com',
          status: BoardInvitationStatus.REVOKED,
        }),
      );

      const result = await service.revoke(user, 1, 5);

      // Lọc theo board trong URL, không tra theo id toàn hệ thống.
      expect(invitationsRepository.findByIdForBoard).toHaveBeenCalledWith(1, 5);
      expect(invitationsRepository.revoke).toHaveBeenCalledWith(5);
      expect(result).toEqual(
        expect.objectContaining({
          id: 5,
          email: 'invitee@example.com',
          status: BoardInvitationStatus.REVOKED,
        }),
      );
    });

    it('should reject a PM revoking an ADMIN invitation', async () => {
      boardsService.findById.mockResolvedValue(board as any);
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      invitationsRepository.findByIdForBoard.mockResolvedValue(
        makeInvitationRecord({ id: 5, role: BoardMemberRole.ADMIN }),
      );

      await expect(service.revoke(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.BOARD_ROLE_CHANGE_FORBIDDEN },
      });
      expect(invitationsRepository.revoke).not.toHaveBeenCalled();
    });

    it('should allow a PM to revoke a MEMBER invitation', async () => {
      boardsService.findById.mockResolvedValue(board as any);
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      invitationsRepository.findByIdForBoard.mockResolvedValue(
        makeInvitationRecord({ id: 5, role: BoardMemberRole.MEMBER }),
      );
      invitationsRepository.revoke.mockResolvedValue(
        makeInvitationRecord({
          id: 5,
          role: BoardMemberRole.MEMBER,
          status: BoardInvitationStatus.REVOKED,
        }),
      );

      await expect(service.revoke(user, 1, 5)).resolves.toEqual(
        expect.objectContaining({ status: BoardInvitationStatus.REVOKED }),
      );
    });
  });

  describe('resend', () => {
    const user = makeJwtPayload({ userId: 1 });

    beforeEach(() => {
      boardsService.findById.mockResolvedValue(board as any);
      usersService.findByIdForAuth.mockResolvedValue(inviter);
      usersService.findByEmail.mockResolvedValue(null);
      invitationsRepository.findByIdForBoard.mockResolvedValue(
        makeInvitationRecord({ id: 5, email: 'invitee@example.com' }),
      );
      invitationsRepository.resend.mockResolvedValue(
        makeInvitationRecord({ id: 5, email: 'invitee@example.com' }),
      );
    });

    it('should throw BOARD_NOT_FOUND when the board does not exist', async () => {
      boardsService.findById.mockResolvedValue(null);

      await expect(service.resend(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.BOARD_NOT_FOUND },
      });
      expect(invitationsRepository.resend).not.toHaveBeenCalled();
    });

    it('should throw USER_NOT_FOUND when the inviter does not exist', async () => {
      usersService.findByIdForAuth.mockResolvedValue(null);

      await expect(service.resend(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.USER_NOT_FOUND },
      });
      expect(invitationsRepository.resend).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_NOT_FOUND when the invitation does not belong to the board', async () => {
      invitationsRepository.findByIdForBoard.mockResolvedValue(null);

      await expect(service.resend(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.INVITATION_NOT_FOUND },
      });
      expect(invitationsRepository.resend).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_ALREADY_RESPONDED when the invitation is no longer pending or expired', async () => {
      invitationsRepository.resend.mockResolvedValue(null);

      await expect(service.resend(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.INVITATION_ALREADY_RESPONDED },
      });
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should generate a new token/expiry, resend the email, and return the mapped response', async () => {
      const result = await service.resend(user, 1, 5);

      expect(invitationsRepository.resend).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          token: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      );
      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        'invitee@example.com',
        expect.stringContaining(board.title),
        expect.any(String),
      );
      expect(result).toEqual(
        expect.objectContaining({ id: 5, email: 'invitee@example.com' }),
      );
    });

    it('should use the register URL when there is no active user for the invitation email', async () => {
      await service.resend(user, 1, 5);

      const html = emailProvider.sendEmail.mock.calls[0][2];
      expect(html).toContain('/register?invitationToken=');
    });

    it('should use the accept URL when the invitation email belongs to an active user', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ id: 5, isActive: true, email: 'invitee@example.com' }),
      );

      await service.resend(user, 1, 5);

      const html = emailProvider.sendEmail.mock.calls[0][2];
      expect(html).toContain('/invitations/');
      expect(html).not.toContain('/register?invitationToken=');
    });

    it('should reject a PM resending an ADMIN invitation', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);
      invitationsRepository.findByIdForBoard.mockResolvedValue(
        makeInvitationRecord({ id: 5, role: BoardMemberRole.ADMIN }),
      );

      await expect(service.resend(user, 1, 5)).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.BOARD_ROLE_CHANGE_FORBIDDEN },
      });
      expect(invitationsRepository.resend).not.toHaveBeenCalled();
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should allow a PM to resend a MEMBER invitation', async () => {
      boardAccessService.findMemberRole.mockResolvedValue(BoardMemberRole.PM);

      await service.resend(user, 1, 5);

      expect(invitationsRepository.resend).toHaveBeenCalledWith(
        5,
        expect.any(Object),
      );
    });

    it('should allow an ADMIN to resend an ADMIN invitation', async () => {
      invitationsRepository.findByIdForBoard.mockResolvedValue(
        makeInvitationRecord({ id: 5, role: BoardMemberRole.ADMIN }),
      );

      await service.resend(user, 1, 5);

      expect(invitationsRepository.resend).toHaveBeenCalled();
    });
  });

  describe('findByToken', () => {
    it('should throw INVITATION_NOT_FOUND when no invitation matches the token', async () => {
      invitationsRepository.findByToken.mockResolvedValue(null);

      await expect(service.findByToken('missing-token')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.INVITATION_NOT_FOUND },
      });
    });

    it('should throw BOARD_NOT_FOUND when the board no longer exists', async () => {
      const invitation = makeInvitationRecord({ boardId: 7 });
      invitationsRepository.findByToken.mockResolvedValue(invitation);
      boardsService.findById.mockResolvedValue(null);

      await expect(service.findByToken('token')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.BOARD_NOT_FOUND },
      });
      expect(boardsService.findById).toHaveBeenCalledWith(7);
    });

    it('should return the mapped invitation response when both invitation and board exist', async () => {
      const invitation = makeInvitationRecord({ id: 3, boardId: 7 });
      invitationsRepository.findByToken.mockResolvedValue(invitation);
      boardsService.findById.mockResolvedValue(board as any);

      const result = await service.findByToken('token');

      expect(result).toEqual(expect.objectContaining({ id: 3, boardId: 7 }));
    });
  });

  describe('accept', () => {
    const user = makeJwtPayload({ userId: 10, email: 'invitee@example.com' });

    it('should throw INVITATION_NOT_FOUND when no invitation matches the token', async () => {
      invitationsRepository.findByToken.mockResolvedValue(null);

      await expect(service.accept(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.INVITATION_NOT_FOUND },
      });
    });

    it('should throw INVITATION_NOT_FOUND when the invitation is bound to a different user id', async () => {
      const invitation = makeInvitationRecord({ inviteeUserId: 999 });
      invitationsRepository.findByToken.mockResolvedValue(invitation);

      await expect(service.accept(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.INVITATION_NOT_FOUND },
      });
      expect(invitationsRepository.accept).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_EMAIL_MISMATCH when inviteeUserId is null and the email does not match', async () => {
      const invitation = makeInvitationRecord({
        inviteeUserId: null,
        email: 'someone-else@example.com',
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);

      await expect(service.accept(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.INVITATION_EMAIL_MISMATCH },
      });
      expect(invitationsRepository.accept).not.toHaveBeenCalled();
    });

    it('should allow acceptance via a case/whitespace-insensitive email match when inviteeUserId is null', async () => {
      const invitation = makeInvitationRecord({
        inviteeUserId: null,
        email: '  Invitee@Example.com  ',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);
      invitationsRepository.accept.mockResolvedValue(invitation);

      await expect(service.accept(user, 'token')).resolves.toBeDefined();
      expect(invitationsRepository.accept).toHaveBeenCalledWith(invitation, 10);
    });

    it('should throw INVITATION_INVALID_OR_EXPIRED when the invitation status is not PENDING', async () => {
      const invitation = makeInvitationRecord({
        inviteeUserId: 10,
        status: BoardInvitationStatus.ACCEPTED,
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);

      await expect(service.accept(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.INVITATION_INVALID_OR_EXPIRED },
      });
      expect(invitationsRepository.accept).not.toHaveBeenCalled();
    });

    it('should mark the invitation expired and throw INVITATION_INVALID_OR_EXPIRED when past its expiry', async () => {
      const invitation = makeInvitationRecord({
        id: 8,
        inviteeUserId: 10,
        status: BoardInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() - 1000),
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);

      await expect(service.accept(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.INVITATION_INVALID_OR_EXPIRED },
      });
      expect(invitationsRepository.markExpired).toHaveBeenCalledWith(8);
      expect(invitationsRepository.accept).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_INVALID_OR_EXPIRED when the repository fails to accept (e.g. concurrent response)', async () => {
      const invitation = makeInvitationRecord({
        inviteeUserId: 10,
        status: BoardInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);
      invitationsRepository.accept.mockResolvedValue(null);

      await expect(service.accept(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.INVITATION_INVALID_OR_EXPIRED },
      });
    });

    it('should accept the invitation and return the mapped response on success', async () => {
      const invitation = makeInvitationRecord({
        id: 8,
        inviteeUserId: 10,
        status: BoardInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      const accepted = makeInvitationRecord({
        id: 8,
        status: BoardInvitationStatus.ACCEPTED,
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);
      invitationsRepository.accept.mockResolvedValue(accepted);

      const result = await service.accept(user, 'token');

      expect(invitationsRepository.accept).toHaveBeenCalledWith(invitation, 10);
      expect(result).toEqual(
        expect.objectContaining({
          id: 8,
          status: BoardInvitationStatus.ACCEPTED,
        }),
      );
    });
  });

  describe('decline', () => {
    const user = makeJwtPayload({ userId: 10, email: 'invitee@example.com' });

    it('should throw INVITATION_NOT_FOUND when no invitation matches the token', async () => {
      invitationsRepository.findByToken.mockResolvedValue(null);

      await expect(service.decline(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.INVITATION_NOT_FOUND },
      });
    });

    it('should throw INVITATION_NOT_FOUND when the invitation is bound to a different user id', async () => {
      const invitation = makeInvitationRecord({ inviteeUserId: 999 });
      invitationsRepository.findByToken.mockResolvedValue(invitation);

      await expect(service.decline(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.INVITATION_NOT_FOUND },
      });
      expect(invitationsRepository.decline).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_INVALID_OR_EXPIRED when the invitation status is not PENDING', async () => {
      const invitation = makeInvitationRecord({
        inviteeUserId: 10,
        status: BoardInvitationStatus.DECLINED,
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);

      await expect(service.decline(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.INVITATION_INVALID_OR_EXPIRED },
      });
      expect(invitationsRepository.decline).not.toHaveBeenCalled();
    });

    it('should throw INVITATION_INVALID_OR_EXPIRED when the repository fails to decline', async () => {
      const invitation = makeInvitationRecord({
        inviteeUserId: 10,
        status: BoardInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);
      invitationsRepository.decline.mockResolvedValue(null);

      await expect(service.decline(user, 'token')).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.INVITATION_INVALID_OR_EXPIRED },
      });
    });

    it('should decline the invitation and return the mapped response on success', async () => {
      const invitation = makeInvitationRecord({
        id: 9,
        inviteeUserId: 10,
        status: BoardInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      const declined = makeInvitationRecord({
        id: 9,
        status: BoardInvitationStatus.DECLINED,
      });
      invitationsRepository.findByToken.mockResolvedValue(invitation);
      invitationsRepository.decline.mockResolvedValue(declined);

      const result = await service.decline(user, 'token');

      expect(invitationsRepository.decline).toHaveBeenCalledWith(9);
      expect(result).toEqual(
        expect.objectContaining({
          id: 9,
          status: BoardInvitationStatus.DECLINED,
        }),
      );
    });
  });

  describe('listMine', () => {
    const user = makeJwtPayload({ userId: 10, email: 'me@example.com' });

    it('should expire pending invitations for the user before fetching the list, in order', async () => {
      const callOrder: string[] = [];
      invitationsRepository.expirePendingForUser.mockImplementation(
        async () => {
          callOrder.push('expire');
          return 0;
        },
      );
      invitationsRepository.findPendingForUser.mockImplementation(async () => {
        callOrder.push('find');
        return [];
      });

      await service.listMine(user);

      expect(invitationsRepository.expirePendingForUser).toHaveBeenCalledWith(
        10,
        'me@example.com',
      );
      expect(invitationsRepository.findPendingForUser).toHaveBeenCalledWith(
        10,
        'me@example.com',
      );
      expect(callOrder).toEqual(['expire', 'find']);
    });

    it('should map each repository record to an InvitationResponseDto including its token', async () => {
      invitationsRepository.expirePendingForUser.mockResolvedValue(0);
      const recordA = makeInvitationRecord({ id: 1, token: 'token-a' });
      const recordB = makeInvitationRecord({ id: 2, token: 'token-b' });
      invitationsRepository.findPendingForUser.mockResolvedValue([
        recordA,
        recordB,
      ]);

      const result = await service.listMine(user);

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual(
        expect.objectContaining({ id: 1, token: 'token-a' }),
      );
      expect(result[1]).toEqual(
        expect.objectContaining({ id: 2, token: 'token-b' }),
      );
    });

    it('should return an empty array when there are no pending invitations', async () => {
      invitationsRepository.expirePendingForUser.mockResolvedValue(0);
      invitationsRepository.findPendingForUser.mockResolvedValue([]);

      const result = await service.listMine(user);

      expect(result).toEqual([]);
    });
  });

  describe('bindPendingByEmail', () => {
    it('should return 0 without calling the repository when the user is inactive', async () => {
      const result = await service.bindPendingByEmail({
        id: 3,
        email: 'user@example.com',
        isActive: false,
      });

      expect(result).toBe(0);
      expect(invitationsRepository.bindPendingByEmail).not.toHaveBeenCalled();
    });

    it('should bind pending invitations by email and return the bound count when the user is active', async () => {
      invitationsRepository.bindPendingByEmail.mockResolvedValue(2);

      const result = await service.bindPendingByEmail({
        id: 3,
        email: 'user@example.com',
        isActive: true,
      });

      expect(invitationsRepository.bindPendingByEmail).toHaveBeenCalledWith(
        'user@example.com',
        3,
      );
      expect(result).toBe(2);
    });
  });

  describe('notification events', () => {
    describe('createForBoard', () => {
      const user = makeJwtPayload({ userId: 1 });
      const dto = {
        email: 'invitee@example.com',
        role: BoardMemberRole.MEMBER,
      };

      beforeEach(() => {
        boardsService.findById.mockResolvedValue(board as any);
        usersService.findByIdForAuth.mockResolvedValue(inviter);
        boardMembersService.getActiveMemberByEmail.mockResolvedValue(null);
      });

      it('should emit invitation.created before sending the email when the invitee is an active user', async () => {
        usersService.findByEmail.mockResolvedValue(
          makeUserEntity({ id: 5, isActive: true, email: dto.email }),
        );
        invitationsRepository.create.mockResolvedValue(
          makeInvitationRecord({ id: 11, inviteeUserId: 5, token: 'tok' }),
        );

        await service.createForBoard(user, 1, dto);

        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.INVITATION_CREATED,
          {
            invitationId: 11,
            boardId: 1,
            boardTitle: 'Taskboardly Board',
            boardCode: 'BLB',
            inviteeUserId: 5,
            invitedByUserId: 1,
            role: BoardMemberRole.MEMBER,
            token: 'tok',
          },
        );
        expect(eventEmitter.emit.mock.invocationCallOrder[0]).toBeLessThan(
          emailProvider.sendEmail.mock.invocationCallOrder[0],
        );
      });

      it('should not emit when the invitee is not registered', async () => {
        usersService.findByEmail.mockResolvedValue(null);
        invitationsRepository.create.mockResolvedValue(
          makeInvitationRecord({ inviteeUserId: null }),
        );

        await service.createForBoard(user, 1, dto);

        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should not emit when the invitee exists but is not active', async () => {
        usersService.findByEmail.mockResolvedValue(
          makeUserEntity({ id: 5, isActive: false, email: dto.email }),
        );
        invitationsRepository.create.mockResolvedValue(
          makeInvitationRecord({ inviteeUserId: null }),
        );

        await service.createForBoard(user, 1, dto);

        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should keep the emitted event when the email provider fails afterwards', async () => {
        usersService.findByEmail.mockResolvedValue(
          makeUserEntity({ id: 5, isActive: true, email: dto.email }),
        );
        invitationsRepository.create.mockResolvedValue(
          makeInvitationRecord({ id: 11, inviteeUserId: 5 }),
        );
        emailProvider.sendEmail.mockRejectedValue(
          new BusinessException(
            ErrorCode.EMAIL_SERVICE_UNAVAILABLE,
            HttpStatus.SERVICE_UNAVAILABLE,
          ),
        );

        await expect(
          service.createForBoard(user, 1, dto),
        ).rejects.toMatchObject({ status: HttpStatus.SERVICE_UNAVAILABLE });
        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
      });

      it('should not emit when a pending invitation already exists', async () => {
        usersService.findByEmail.mockResolvedValue(
          makeUserEntity({ id: 5, isActive: true, email: dto.email }),
        );
        invitationsRepository.create.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('dup', {
            code: 'P2002',
            clientVersion: 'test',
          }),
        );

        await expect(
          service.createForBoard(user, 1, dto),
        ).rejects.toMatchObject({
          response: { errorCode: ErrorCode.INVITATION_ALREADY_PENDING },
        });
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });
    });

    describe('accept', () => {
      const user = makeJwtPayload({ userId: 10, email: 'invitee@example.com' });

      const pending = () =>
        makeInvitationRecord({
          id: 11,
          inviteeUserId: 10,
          status: BoardInvitationStatus.PENDING,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        });

      it('should emit invitation.accepted with the inviter as recipient hint', async () => {
        invitationsRepository.findByToken.mockResolvedValue(pending());
        invitationsRepository.accept.mockResolvedValue(
          makeInvitationRecord({
            id: 11,
            invitedByUserId: 3,
            inviteeUserId: 10,
            role: BoardMemberRole.PM,
            status: BoardInvitationStatus.ACCEPTED,
          }),
        );

        await service.accept(user, 'token');

        expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.INVITATION_ACCEPTED,
          {
            invitationId: 11,
            boardId: 1,
            boardTitle: 'Taskboardly Board',
            boardCode: 'BLB',
            inviteeUserId: 10,
            invitedByUserId: 3,
            role: BoardMemberRole.PM,
          },
        );
      });

      it('should still emit with invitedByUserId null when the inviter was deleted', async () => {
        invitationsRepository.findByToken.mockResolvedValue(pending());
        invitationsRepository.accept.mockResolvedValue(
          makeInvitationRecord({
            id: 11,
            invitedByUserId: null,
            inviteeUserId: 10,
            status: BoardInvitationStatus.ACCEPTED,
          }),
        );

        await service.accept(user, 'token');

        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.INVITATION_ACCEPTED,
          expect.objectContaining({ invitedByUserId: null }),
        );
      });

      it('should not emit when the repository reports the invitation as invalid', async () => {
        invitationsRepository.findByToken.mockResolvedValue(pending());
        invitationsRepository.accept.mockResolvedValue(null);

        await expect(service.accept(user, 'token')).rejects.toMatchObject({
          response: { errorCode: ErrorCode.INVITATION_INVALID_OR_EXPIRED },
        });
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should not emit when the invitation belongs to another user', async () => {
        invitationsRepository.findByToken.mockResolvedValue(
          makeInvitationRecord({ inviteeUserId: 999 }),
        );

        await expect(service.accept(user, 'token')).rejects.toBeInstanceOf(
          BusinessException,
        );
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });

      it('should not emit when the invitation is no longer pending', async () => {
        invitationsRepository.findByToken.mockResolvedValue(
          makeInvitationRecord({
            inviteeUserId: 10,
            status: BoardInvitationStatus.REVOKED,
          }),
        );

        await expect(service.accept(user, 'token')).rejects.toBeInstanceOf(
          BusinessException,
        );
        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });
    });

    describe('other flows', () => {
      const user = makeJwtPayload({ userId: 1 });

      it('should not emit on resend, revoke, decline or bindPendingByEmail', async () => {
        boardsService.findById.mockResolvedValue(board as any);
        usersService.findByIdForAuth.mockResolvedValue(inviter);
        usersService.findByEmail.mockResolvedValue(null);
        invitationsRepository.findByIdForBoard.mockResolvedValue(
          makeInvitationRecord({ id: 5 }),
        );
        invitationsRepository.resend.mockResolvedValue(
          makeInvitationRecord({ id: 5, token: 'new' }),
        );
        invitationsRepository.findByIdForBoard.mockResolvedValue(
          makeInvitationRecord({ id: 5 }),
        );
        invitationsRepository.revoke.mockResolvedValue(
          makeInvitationRecord({
            id: 5,
            status: BoardInvitationStatus.REVOKED,
          }),
        );
        invitationsRepository.findByToken.mockResolvedValue(
          makeInvitationRecord({
            inviteeUserId: 1,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          }),
        );
        invitationsRepository.decline.mockResolvedValue(
          makeInvitationRecord({ status: BoardInvitationStatus.DECLINED }),
        );
        invitationsRepository.bindPendingByEmail.mockResolvedValue(1);

        await service.resend(user, 1, 5);
        await service.revoke(user, 1, 5);
        await service.decline(user, 'token');
        await service.bindPendingByEmail({
          id: 1,
          email: 'x@example.com',
          isActive: true,
        });

        expect(eventEmitter.emit).not.toHaveBeenCalled();
      });
    });
  });
});
