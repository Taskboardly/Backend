import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import {
  OnGatewayConnection,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { DisconnectReason, Namespace, Socket } from 'socket.io';
import { NotificationResponseDto } from './dto/notification-response.dto';
import {
  BoardMemberRemovedEvent,
  NOTIFICATION_EVENTS,
  SessionEndReason,
  UserSessionEndedEvent,
} from './notification-events';
import {
  SOCKET_AUTH_ERRORS,
  SOCKET_EVENTS,
  SOCKET_NAMESPACE,
  userRoom,
} from './notification.constants';
import { NotificationPublisher } from './ports/notification-publisher.port';
import { WsAuthError, WsAuthService, WsUser } from './socket/ws-auth.service';

/** Contract server → client (README 4.6). Không có event client → server (D18). */
export interface ServerToClientEvents {
  [SOCKET_EVENTS.NEW]: (notification: NotificationResponseDto) => void;
  [SOCKET_EVENTS.UNREAD_COUNT]: (payload: { unreadCount: number }) => void;
  [SOCKET_EVENTS.SESSION]: (payload: { reason: SessionEndReason }) => void;
  [SOCKET_EVENTS.BOARD_MEMBER_REMOVED]: (
    payload: BoardMemberRemovedPayload,
  ) => void;
}

/** Payload `board.member-removed` tới người bị gỡ; FE đang mở board đó → rời sang /403. */
export interface BoardMemberRemovedPayload {
  boardId: number;
  boardTitle: string;
}
type ClientEvents = Record<string, never>;

export interface NotificationSocketData {
  user?: WsUser;
  expiryTimer?: NodeJS.Timeout;
}

export type NotificationsNamespace = Namespace<
  ClientEvents,
  ServerToClientEvents,
  Record<string, never>,
  NotificationSocketData
>;
export type NotificationSocket = Socket<
  ClientEvents,
  ServerToClientEvents,
  Record<string, never>,
  NotificationSocketData
>;

/** setTimeout tối đa 2^31-1 ms (~24,8 ngày); clamp để JWT_ACCESS_EXPIRES_IN dài hơn không làm timer bắn ngay. */
export const MAX_TIMER_MS = 2_147_483_647;

/**
 * Port NOTIFICATION_PUBLISHER thật (README 4.7): phát notification.new /
 * notification.unread-count tới room user:{id}. Nest không chạy Guard/Filter ở
 * handshake nên mọi xác thực làm tay trong middleware namespace; không có
 * @SubscribeMessage nào (D18) để APP_GUARD/HttpExceptionFilter không chạm context ws.
 * Không inject NotificationsService (service → publisher → gateway → service = vòng).
 */
@WebSocketGateway({ namespace: SOCKET_NAMESPACE })
export class NotificationsGateway
  implements
    OnGatewayInit<NotificationsNamespace>,
    OnGatewayConnection<NotificationSocket>,
    OnModuleDestroy,
    NotificationPublisher
{
  @WebSocketServer()
  server?: NotificationsNamespace;

  private readonly logger = new Logger(NotificationsGateway.name);
  private readonly maxSocketsPerUser: number;

  constructor(
    private readonly wsAuthService: WsAuthService,
    configService: ConfigService,
  ) {
    this.maxSocketsPerUser = configService.get<number>(
      'socket.maxSocketsPerUser',
      10,
    );
  }

  /** Middleware namespace: chạy trước event 'connection'. next(err) → client nhận connect_error, err.message = mã lỗi. */
  afterInit(server: NotificationsNamespace): void {
    server.use((socket, next) => {
      this.authorize(socket).then(
        () => next(),
        (error: unknown) => next(this.toHandshakeError(socket, error)),
      );
    });
    this.logger.log(
      `Namespace ${SOCKET_NAMESPACE} ready, maxSocketsPerUser=${this.maxSocketsPerUser}`,
    );
  }

  handleConnection(socket: NotificationSocket): void {
    const user = socket.data.user;
    if (!user) {
      // Middleware luôn set; nhánh phòng thủ nếu ai đó bypass.
      socket.disconnect(true);
      return;
    }

    void socket.join(userRoom(user.userId));
    this.scheduleExpiry(socket, user.exp * 1000);
    socket.once('disconnect', (reason) => this.onDisconnect(socket, reason));
    this.logger.log(
      `connected socket=${socket.id} userId=${user.userId} exp=${new Date(user.exp * 1000).toISOString()}`,
    );
  }

  onModuleDestroy(): void {
    // enableShutdownHooks: xóa timer để process thoát sạch; Nest tự close server.
    this.server?.sockets.forEach((socket) =>
      clearTimeout(socket.data.expiryTimer),
    );
  }

  // ---------- NotificationPublisher (README 4.7) ----------

  publishNew(
    recipientUserId: number,
    notification: NotificationResponseDto,
  ): Promise<void> {
    if (!this.ensureServer(SOCKET_EVENTS.NEW, recipientUserId)) {
      return Promise.resolve();
    }
    // Room rỗng (user offline) → no-op, không lỗi. Gửi đúng DTO, không bọc { item }.
    this.server!.to(userRoom(recipientUserId)).emit(
      SOCKET_EVENTS.NEW,
      notification,
    );
    return Promise.resolve();
  }

  publishUnreadCount(
    recipientUserId: number,
    unreadCount: number,
  ): Promise<void> {
    if (!this.ensureServer(SOCKET_EVENTS.UNREAD_COUNT, recipientUserId)) {
      return Promise.resolve();
    }
    this.server!.to(userRoom(recipientUserId)).emit(
      SOCKET_EVENTS.UNREAD_COUNT,
      { unreadCount },
    );
    return Promise.resolve();
  }

  /** Emit notification.session rồi ngắt mọi socket trong room. engine.io flush buffer trước khi close nên client nhận event trước 'disconnect'. */
  disconnectUser(userId: number, reason: SessionEndReason): Promise<void> {
    if (!this.ensureServer(SOCKET_EVENTS.SESSION, userId)) {
      return Promise.resolve();
    }
    const room = userRoom(userId);
    this.server!.to(room).emit(SOCKET_EVENTS.SESSION, { reason });
    this.server!.in(room).disconnectSockets(true);
    this.logger.log(`disconnectUser userId=${userId} reason=${reason}`);
    return Promise.resolve();
  }

  @OnEvent(NOTIFICATION_EVENTS.USER_SESSION_ENDED, {
    async: true,
    suppressErrors: true,
  })
  handleSessionEnded(event: UserSessionEndedEvent): Promise<void> {
    return this.disconnectUser(event.userId, event.reason);
  }

  /**
   * Bị gỡ khỏi board: báo thẳng cho người bị gỡ (không tạo notification, không
   * ngắt socket — user vẫn đăng nhập, chỉ mất quyền trên một board).
   */
  publishBoardMemberRemoved(
    userId: number,
    payload: BoardMemberRemovedPayload,
  ): Promise<void> {
    if (!this.ensureServer(SOCKET_EVENTS.BOARD_MEMBER_REMOVED, userId)) {
      return Promise.resolve();
    }
    this.server!.to(userRoom(userId)).emit(
      SOCKET_EVENTS.BOARD_MEMBER_REMOVED,
      payload,
    );
    this.logger.log(
      `boardMemberRemoved userId=${userId} boardId=${payload.boardId}`,
    );
    return Promise.resolve();
  }

  @OnEvent(NOTIFICATION_EVENTS.BOARD_MEMBER_REMOVED, {
    async: true,
    suppressErrors: true,
  })
  handleBoardMemberRemoved(event: BoardMemberRemovedEvent): Promise<void> {
    return this.publishBoardMemberRemoved(event.targetUserId, {
      boardId: event.boardId,
      boardTitle: event.boardTitle,
    });
  }

  // ---------- private ----------

  private async authorize(socket: NotificationSocket): Promise<void> {
    const user = await this.wsAuthService.authenticate(socket.handshake);
    // Socket mới chưa join room nên count = số socket đang mở của user (local instance).
    const current = await socket.nsp.in(userRoom(user.userId)).fetchSockets();
    if (current.length >= this.maxSocketsPerUser) {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.TOO_MANY_CONNECTIONS);
    }
    socket.data.user = user;
  }

  private toHandshakeError(socket: NotificationSocket, error: unknown): Error {
    if (error instanceof WsAuthError) {
      // Không log token. address đủ để truy vết abuse.
      this.logger.warn(
        `handshake rejected socket=${socket.id} code=${error.code} address=${socket.handshake.address}`,
      );
      return new Error(error.code);
    }
    // Lỗi hạ tầng (DB down...). Không trả UNAUTHORIZED vì FE sẽ hiểu là "đừng reconnect".
    this.logger.error(
      `handshake failed socket=${socket.id}`,
      error instanceof Error ? error.stack : String(error),
    );
    return new Error(SOCKET_AUTH_ERRORS.SERVER_ERROR);
  }

  private ensureServer(event: string, userId: number): boolean {
    if (!this.server) {
      this.logger.warn(
        `server not initialized, drop ${event} for userId=${userId}`,
      );
      return false;
    }
    return true;
  }

  private scheduleExpiry(socket: NotificationSocket, expMs: number): void {
    const delay = expMs - Date.now();
    if (delay <= 0) {
      this.endSession(socket, 'TOKEN_EXPIRED');
      return;
    }
    socket.data.expiryTimer = setTimeout(
      () => {
        if (Date.now() < expMs) {
          // đã bị clamp, hẹn tiếp
          this.scheduleExpiry(socket, expMs);
          return;
        }
        this.endSession(socket, 'TOKEN_EXPIRED');
      },
      Math.min(delay, MAX_TIMER_MS),
    );
  }

  private endSession(
    socket: NotificationSocket,
    reason: SessionEndReason,
  ): void {
    socket.emit(SOCKET_EVENTS.SESSION, { reason });
    socket.disconnect(true);
  }

  private onDisconnect(
    socket: NotificationSocket,
    reason: DisconnectReason,
  ): void {
    clearTimeout(socket.data.expiryTimer);
    this.logger.log(
      `disconnected socket=${socket.id} userId=${socket.data.user?.userId} reason=${reason}`,
    );
  }
}
