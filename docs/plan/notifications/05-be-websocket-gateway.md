# Notification – Phần 05: BE – Socket.IO gateway và auth qua cookie

> Phụ thuộc: 03 · Phase: 1 · Ước lượng: 10 giờ · Trạng thái: [x] Done (13/10/2026)

## Mục tiêu

Khi phần này xong, mỗi tab FE đã đăng nhập giữ được một kết nối Socket.IO tới namespace `/notifications` của chính BE (cùng port `8017`), được xác thực bằng cookie `accessToken` (fallback `auth.token`), và nhận realtime hai event `notification.new` / `notification.unread-count` cho đúng user của mình. `NotificationsService.dispatch()` (phần 03) không đổi một dòng: chỉ thay implementation của port `NOTIFICATION_PUBLISHER` từ no-op sang `NotificationsGateway`. Server tự ngắt socket khi access token hết hạn, khi user logout hoặc đổi mật khẩu, kèm event `notification.session { reason }` để FE biết có nên refresh + reconnect hay không.

## Điều kiện bắt đầu

- Phần 01, 02, 03 đã `Done` trong bảng README mục 2. Phần 04 không bắt buộc (05 chỉ phụ thuộc 03), nhưng nếu 04 đã xong thì bước 9 có thể ghi thêm contract socket vào `docs/api/notifications.md`.
- Kiểm tra nhanh trong `BE/`:

```bash
npx prisma validate                                   # schema có Notification (phần 01)
grep -n "USER_SESSION_ENDED" src/modules/notifications/notification-events.ts        # 'user.session-ended' (phần 02)
grep -n "NOTIFICATION_PUBLISHER" src/modules/notifications/notifications.module.ts   # còn useClass NoopNotificationPublisher (phần 03)
grep -n "SOCKET_EVENTS\|SOCKET_AUTH_ERRORS\|userRoom" src/modules/notifications/notification.constants.ts
grep -n "EventEmitterModule.forRoot" src/app.module.ts
npm test -- src/modules/notifications                 # spec phần 03 xanh
npm run build
```

- Baseline đã xác minh khi viết plan: `npx jest src/common/guards/jwt-auth.guard.spec.ts` pass (7 test); `git status` BE còn 4 file dirty (`Dockerfile`, `README.md`, `docker-compose.dev.yml`, `docker-compose.yml`) — không gộp vào commit của phần này.

## Phạm vi

### Làm

- Cài `@nestjs/websockets@11.1.20`, `@nestjs/platform-socket.io@11.1.20`, `socket.io@^4.8.3`, `cookie@^1.1.1` (README 4.9) và devDependency `socket.io-client@^4.8.4` cho e2e/smoke.
- `src/config/socket.config.ts` (`registerAs('socket')`), Joi, `.env.example`, `ConfigKey`.
- `SocketIoAdapter` (extends `IoAdapter`) gắn `path` + `cors` từ `ConfigService` trong `main.ts`; helper `resolveCorsOrigin` dùng chung với HTTP CORS.
- `socket/ws-auth.service.ts`: lấy token theo thứ tự cookie → `handshake.auth.token` → `Authorization: Bearer`, `JwtService.verifyAsync` với `jwt.accessSecret`, kiểm tra `UsersService.findByIdForAuth` + `isActive` + `deletedAt`.
- `notifications.gateway.ts`: namespace `/notifications`, middleware xác thực trong `afterInit`, `handleConnection` join room `user:{id}`, giới hạn `SOCKET_MAX_SOCKETS_PER_USER`, timer ngắt khi `exp`, implement `NotificationPublisher` (`publishNew`, `publishUnreadCount`, `disconnectUser`), `@OnEvent('user.session-ended')`, log connect/disconnect.
- Wiring DI: `{ provide: NOTIFICATION_PUBLISHER, useExisting: NotificationsGateway }`, import `JwtModule.register({})` + `UsersModule` (ngoại lệ được phép ở README mục 3).
- Emit `user.session-ended` từ `AuthService.logout` (`LOGGED_OUT`) và `MeService.changePassword` (`PASSWORD_CHANGED`); `RefreshTokenRepository.revokeByHash` trả `userId` của session vừa revoke.
- Unit test gateway/ws-auth/adapter với `jest-mock-extended` + fake timers; wiring spec module; e2e handshake (khuyến nghị); đạt cổng coverage D46.
- Ghi contract cho FE (URL, path, event, mã lỗi, hành vi reconnect) — bước 9.

### Không làm (thuộc phần khác — ghi số phần)

- Redis adapter `@socket.io/redis-adapter`, `SOCKET_REDIS_ADAPTER_ENABLED`, metric số socket ở `/v1/status` — phần 10.
- FE: `lib/socket.ts`, `useNotificationSocket`, cập nhật `currentUser.accessToken` sau refresh — phần 06.
- Event client → server (`notification.read` qua socket) — không có trong bộ plan (README D18).
- REST `/v1/me/notifications` và `publishUnreadCount` sau markRead/readAll/delete — phần 04 (service đã gọi port; phần này chỉ làm port thật).
- Email, queue — phần 08.
- Thu hồi refresh session khi đổi mật khẩu (`revokeAllForUser`) — ngoài phạm vi, xem "Rủi ro" và câu hỏi mở.
- Endpoint deactivate user không tồn tại trong codebase (`UsersModule` không có controller) → không có hook riêng; xử lý ở handshake và ở `RecipientsResolver` (phần 03).

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `package.json`, `package-lock.json` | Sửa | deps `@nestjs/websockets@11.1.20 @nestjs/platform-socket.io@11.1.20 socket.io@^4.8.3 cookie@^1.1.1`; devDeps `socket.io-client@^4.8.4` |
| `.env.example` | Sửa | `SOCKET_PATH=/socket.io`, `SOCKET_MAX_SOCKETS_PER_USER=10`, `SOCKET_REDIS_ADAPTER_ENABLED=false` |
| `src/config/socket.config.ts` | Mới | `registerAs('socket', ...)`: `path`, `maxSocketsPerUser`, `redisAdapterEnabled` |
| `src/config/index.ts` | Sửa | `export * from './socket.config';` |
| `src/config/validation.config.ts` | Sửa | 3 key Joi có default, không `required` |
| `src/app.module.ts` | Sửa | thêm `socketConfig` vào `load` |
| `src/common/enums/config-key.enum.ts` | Sửa (tùy chọn) | `SOCKET_PATH = 'socket.path'`, `SOCKET_MAX_SOCKETS_PER_USER = 'socket.maxSocketsPerUser'`, `SOCKET_REDIS_ADAPTER_ENABLED = 'socket.redisAdapterEnabled'` |
| `docker-compose.yml` | Sửa (tùy chọn, hoãn) | `environment` của `api`: `SOCKET_PATH`, `SOCKET_MAX_SOCKETS_PER_USER`. File đang dirty chưa commit; `env_file: .env` đã truyền key nên có thể hoãn tới khi working tree sạch |
| `src/common/utils/cors.util.ts`, `cors.util.spec.ts` | Mới | `resolveCorsOrigin(nodeEnv, corsOrigins)` dùng chung HTTP + Socket.IO (src/common cần 90/85 → spec phủ đủ 3 nhánh) |
| `src/main.ts` | Sửa | dùng `resolveCorsOrigin`; `app.useWebSocketAdapter(new SocketIoAdapter(app, configService))` |
| `src/modules/notifications/socket/socket-io.adapter.ts`, `socket-io.adapter.spec.ts` | Mới | `SocketIoAdapter extends IoAdapter`: merge `path`, `cors`; chặn root namespace `/` |
| `src/modules/notifications/socket/ws-auth.service.ts`, `ws-auth.service.spec.ts` | Mới | `WsAuthService.extractToken/authenticate`, `WsAuthError`, `WsUser` |
| `src/modules/notifications/notifications.gateway.ts`, `notifications.gateway.spec.ts` | Mới | gateway + publisher |
| `src/modules/notifications/notifications.module.ts` | Sửa | providers/imports như bước 5 |
| `src/modules/notifications/notifications.module.spec.ts` | Mới | smoke test DI wiring theo mẫu `attachments.module.spec.ts` |
| `src/modules/notifications/notification.constants.ts` | Sửa | thêm `SOCKET_AUTH_ERRORS.SERVER_ERROR` (đề xuất contract, xem cuối file) |
| `src/modules/auth/repositories/refresh-token.repository.ts`, `.spec.ts` | Sửa | `revokeByHash` trả `{ userId } \| null` |
| `src/modules/auth/auth.service.ts`, `auth.service.spec.ts` | Sửa | inject `EventEmitter2`, emit `LOGGED_OUT` trong `logout` |
| `src/modules/me/me.service.ts`, `me.service.spec.ts` | Sửa | inject `EventEmitter2`, emit `PASSWORD_CHANGED` trong `changePassword` |
| `test/e2e/create-app.ts` | Sửa | `app.useWebSocketAdapter(new SocketIoAdapter(...))` trước `app.init()` |
| `test/e2e/notifications-socket.e2e-spec.ts` | Mới (khuyến nghị) | handshake cookie/auth.token/UNAUTHORIZED/TOKEN_EXPIRED, nhận `notification.new`, `disconnectUser` |
| `docs/api/notifications.md` | Sửa (nếu 04 đã tạo) | mục `## WebSocket /notifications` cho FE, chỉ camelCase, không `_id` |
| `docs/plan/notifications/README.md` | Sửa | cột Trạng thái phần 05; ghi quyết định mới vào mục 6 nếu contract change được duyệt |

## Các bước thực hiện

### [x] Bước 1 – Cài package và đọc typings thật trong `node_modules` (0.5 giờ)

Version khớp `@nestjs/core 11.1.20` (README D27). Đã kiểm tra bằng `npm view` khi viết plan: `@nestjs/platform-socket.io@11.1.20` kéo `socket.io 4.8.3`, peer `@nestjs/websockets ^11`; `cookie@1.1.1` có `main: dist/index.js`, `types: dist/index.d.ts`, không có `"type": "module"` (CJS, dùng được với `module: commonjs`), engines `node >=18`.

```bash
cd /home/hiunt/Documents/Hiu/Backlog/BE
npm i @nestjs/websockets@11.1.20 @nestjs/platform-socket.io@11.1.20 socket.io@^4.8.3 cookie@^1.1.1
npm i -D socket.io-client@^4.8.4     # cho e2e/smoke (bước 8); đề xuất bổ sung README 4.9
```

Xác nhận API thật trước khi code (không tin plan mù quáng):

```bash
npm ls @nestjs/websockets @nestjs/platform-socket.io socket.io cookie socket.io-client
node -e "const c=require('cookie'); console.log(typeof c.parse, c.parse('a=1; accessToken=x.y.z').accessToken)"   # function x.y.z
grep -n "createIOServer\|create(" node_modules/@nestjs/platform-socket.io/adapters/io-adapter.d.ts
grep -n "use(\|fetchSockets\|disconnectSockets\|  of(" node_modules/socket.io/dist/namespace.d.ts node_modules/socket.io/dist/index.d.ts | head -20
grep -n "handshake\|data:" node_modules/socket.io/dist/socket.d.ts | head -10
grep -n "afterInit\|handleConnection\|handleDisconnect" node_modules/@nestjs/websockets/interfaces/hooks/*.d.ts
npm run build
```

Sự thật đã đọc từ nguồn `@nestjs/platform-socket.io@11.1.20/adapters/io-adapter.js` (ảnh hưởng thiết kế bước 3):

- `create(port, options)` tách `{ namespace, server, ...opt }` rồi gọi `createIOServer(port, opt).of(namespace)` → override `createIOServer` là chỗ đúng để chèn `path`/`cors`.
- `createIOServer(port, options)` với `port === 0` (mặc định khi `@WebSocketGateway()` không truyền port) chỉ gọi `new Server(this.httpServer, options)` — **không** có default `cors` hay `maxHttpBufferSize` nào; socket.io mặc định `maxHttpBufferSize = 1e6`, không CORS header. Vậy nếu không set `cors` thì browser cross-origin sẽ fail ở transport polling.
- `afterInit(server)` được gọi ngay khi tạo server (ReplaySubject) trong `app.init()` → trước `onModuleInit`/`onApplicationBootstrap` của mọi provider, tức trước khi `EventSubscribersLoader` của `@nestjs/event-emitter` gắn listener. `handleConnection(socket)` nhận đúng 1 arg là socket.

Kiểm chứng bước: `npm run build` pass, `git diff package.json` chỉ có 5 dòng deps mới.

### [x] Bước 2 – Config `socket.*`, Joi, `.env.example`, `ConfigKey` (0.5 giờ)

`src/config/socket.config.ts` (mới):

```ts
import { registerAs } from '@nestjs/config';

export const socketConfig = registerAs('socket', () => ({
  /** Path của engine.io, không chịu setGlobalPrefix. FE phải dùng cùng giá trị (NEXT_PUBLIC_SOCKET_PATH). */
  path: process.env.SOCKET_PATH ?? '/socket.io',
  /** Số socket tối đa cùng lúc cho 1 user (đếm local, phần 10 mới đếm qua Redis adapter). */
  maxSocketsPerUser: Number(process.env.SOCKET_MAX_SOCKETS_PER_USER ?? 10),
  /** Phần 10 dùng; phần 05 chỉ khai báo để .env.example đủ key. */
  redisAdapterEnabled: process.env.SOCKET_REDIS_ADAPTER_ENABLED === 'true',
}));
```

`src/config/index.ts`: thêm `export * from './socket.config';`.

`src/config/validation.config.ts` — chèn sau dòng 47 `REDIS_PORT: Joi.number().port().default(6379),`:

```ts
  SOCKET_PATH: Joi.string().pattern(/^\/\S*$/).default('/socket.io'),
  SOCKET_MAX_SOCKETS_PER_USER: Joi.number().integer().min(1).max(100).default(10),
  SOCKET_REDIS_ADAPTER_ENABLED: Joi.boolean().default(false),
```

`src/app.module.ts` — dòng 4–11 import từ `@config/index` thêm `socketConfig`; dòng 34 hiện tại:

```ts
      load: [appConfig, databaseConfig, jwtConfig, redisConfig, storageConfig],
```

đổi thành `load: [appConfig, databaseConfig, jwtConfig, redisConfig, storageConfig, socketConfig],`.

`.env.example` — thêm block cuối file:

```txt

# Socket.IO (notification realtime). SOCKET_PATH phải khớp NEXT_PUBLIC_SOCKET_PATH của FE.
SOCKET_PATH=/socket.io
SOCKET_MAX_SOCKETS_PER_USER=10
SOCKET_REDIS_ADAPTER_ENABLED=false
```

`.env` thật: không bắt buộc thêm (Joi có default). `ConfigKey` enum: thêm 3 key tùy chọn (không nơi nào bắt buộc dùng). `docker-compose.yml`: hoãn (file dirty), `env_file: .env` đã truyền key.

Kiểm chứng: `npm run build`; `npm run start:dev` boot không lỗi Joi; `node -e "require('dotenv').config(); console.log(process.env.SOCKET_PATH ?? '(default)')"`.

### [x] Bước 3 – `resolveCorsOrigin`, `SocketIoAdapter`, `main.ts` (1 giờ)

Lý do dùng adapter thay vì `cors` trong decorator `@WebSocketGateway({ cors })` (lệch README 4.6, ghi ở "Thay đổi contract đề xuất"): decorator chạy lúc import file gateway, **trước** khi `ConfigModule.forRoot()` (chạy khi decorator `@Module` của `AppModule` được đánh giá) nạp `.env` vào `process.env`. Đọc `process.env.CORS_ORIGINS` trong decorator sẽ lấy giá trị rỗng ở dev (chỉ thấy env thật của shell). Adapter được tạo trong `bootstrap()` khi `ConfigService` đã có đủ giá trị.

`src/common/utils/cors.util.ts` (mới) — tách nguyên logic đang nằm inline ở `main.ts`:

```ts
import { AppEnv } from '@common/enums/app-env.enum';

export type CorsOrigin = string[] | true;

/**
 * Production: chỉ danh sách CORS_ORIGINS (rỗng = chặn hết).
 * Dev/test: danh sách nếu có, không thì phản chiếu mọi origin (true).
 * Dùng chung cho HTTP (main.ts) và Socket.IO (SocketIoAdapter) để hai nơi không lệch.
 */
export const resolveCorsOrigin = (
  nodeEnv: AppEnv,
  corsOrigins: string[],
): CorsOrigin =>
  nodeEnv === AppEnv.Production
    ? corsOrigins
    : corsOrigins.length > 0
      ? corsOrigins
      : true;
```

`cors.util.spec.ts`: 3 case (prod → list nguyên vẹn kể cả rỗng; dev có list → list; dev rỗng → `true`).

`src/main.ts` — hiện tại dòng 31–36:

```ts
  const corsOrigin =
    nodeEnv === AppEnv.Production
      ? corsOrigins
      : corsOrigins.length > 0
        ? corsOrigins
        : true;
```

thay bằng:

```ts
  const corsOrigin = resolveCorsOrigin(nodeEnv, corsOrigins);

  // Socket.IO dùng chung HTTP server/port; path + cors đọc từ ConfigService,
  // phải gọi trước app.listen() vì gateway được gắn trong app.init().
  app.useWebSocketAdapter(new SocketIoAdapter(app, configService));
```

và thêm import `resolveCorsOrigin` (`@common/utils/cors.util`), `SocketIoAdapter` (`@modules/notifications/socket/socket-io.adapter`).

`src/modules/notifications/socket/socket-io.adapter.ts` (mới):

```ts
import { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import { AppEnv } from '@common/enums/app-env.enum';
import { resolveCorsOrigin } from '@common/utils/cors.util';
import { SOCKET_AUTH_ERRORS } from '../notification.constants';

export class SocketIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly configService: ConfigService,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: Partial<ServerOptions>): Server {
    const nodeEnv = this.configService.get<AppEnv>('app.nodeEnv', AppEnv.Development);
    const corsOrigins = this.configService.get<string[]>('app.corsOrigins', []);
    const server = super.createIOServer(port, {
      ...options,
      path: this.configService.get<string>('socket.path', '/socket.io'),
      // credentials: true bắt buộc để browser gửi cookie; vì vậy origin không bao giờ được là '*'.
      cors: { origin: resolveCorsOrigin(nodeEnv, corsOrigins), credentials: true },
    }) as Server;

    // Root namespace "/" luôn tồn tại trong socket.io và không có middleware auth của gateway.
    // Từ chối mọi kết nối vào "/" để không ai giữ được kết nối chưa xác thực.
    server.of('/').use((_socket, next) => next(new Error(SOCKET_AUTH_ERRORS.UNAUTHORIZED)));

    return server;
  }
}
```

`socket-io.adapter.spec.ts`: `jest.spyOn(IoAdapter.prototype, 'createIOServer').mockReturnValue(fakeServer)` với `fakeServer = { of: jest.fn().mockReturnValue({ use: jest.fn() }) }`; `configService = mock<ConfigService>()` với `get.mockImplementation((key, def) => map[key] ?? def)`. Assert: `super.createIOServer` nhận `{ ...options, path: '/custom', cors: { origin: ['http://a'], credentials: true } }`; dev không list → `origin: true`; `of('/')` được gọi và middleware gọi `next(Error('UNAUTHORIZED'))`. Constructor: truyền `{ getUnderlyingHttpServer: () => ({}) } as unknown as INestApplicationContext` hoặc `undefined as never` (IoAdapter chấp nhận `httpServer` bất kỳ).

Kiểm chứng: `npm test -- src/common/utils/cors.util.spec.ts src/modules/notifications/socket/socket-io.adapter.spec.ts`; `npm run build`; `npm run start:dev` vẫn boot (chưa có gateway nên `/socket.io/` trả 404 — bình thường).

### [x] Bước 4 – `WsAuthService` + spec (1.25 giờ)

Đặt trong `modules/notifications/socket/` (README D21) để không rơi vào threshold 90/85 của `src/common/`. Không dùng `JwtStrategy`/passport vì handshake không phải HTTP request có `req.user`. Kiểm tra user lặp lại đúng `JwtStrategy.validate()` (`findByIdForAuth` + `isActive`) và thêm `deletedAt === null` (repo `findById` dùng `findUnique` không lọc xóa mềm).

```ts
// src/modules/notifications/socket/ws-auth.service.ts
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { parse as parseCookie } from 'cookie';
import type { Socket } from 'socket.io';
import { JwtPayload } from '@/types/jwt-payload.type';
import { UsersService } from '@modules/users/users.service';
import { SOCKET_AUTH_ERRORS } from '../notification.constants';

type Handshake = Socket['handshake'];

export type SocketAuthErrorCode =
  (typeof SOCKET_AUTH_ERRORS)[keyof typeof SOCKET_AUTH_ERRORS];

/** Kết quả handshake hợp lệ; lưu vào socket.data.user. exp tính bằng giây (epoch) như JWT. */
export interface WsUser {
  userId: number;
  email: string;
  exp: number;
}

/** message === code để gateway đưa thẳng vào next(new Error(code)) → FE nhận connect_error.message. */
export class WsAuthError extends Error {
  constructor(readonly code: SocketAuthErrorCode) {
    super(code);
    this.name = 'WsAuthError';
  }
}

const BEARER = /^Bearer\s+(.+)$/i;

@Injectable()
export class WsAuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {}

  /** Thứ tự README 4.6: cookie accessToken → handshake.auth.token → Authorization: Bearer. */
  extractToken(handshake: Handshake): string | null {
    const cookieHeader = handshake.headers.cookie;
    if (cookieHeader) {
      const accessToken = parseCookie(cookieHeader).accessToken;
      if (accessToken) {
        return accessToken;
      }
    }

    const auth = handshake.auth as Record<string, unknown>;
    if (typeof auth?.token === 'string' && auth.token.length > 0) {
      return auth.token;
    }

    const match = handshake.headers.authorization
      ? BEARER.exec(handshake.headers.authorization)
      : null;

    return match ? match[1] : null;
  }

  async authenticate(handshake: Handshake): Promise<WsUser> {
    const token = this.extractToken(handshake);
    if (!token) {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    }

    // Đọc secret ngoài try để lỗi cấu hình không bị đổi thành UNAUTHORIZED.
    const secret = this.configService.getOrThrow<string>('jwt.accessSecret');
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token, { secret });
    } catch (error) {
      // jsonwebtoken: TokenExpiredError | JsonWebTokenError | NotBeforeError (same check as JwtAuthGuard.handleRequest)
      const name = (error as { name?: string })?.name;
      throw new WsAuthError(
        name === 'TokenExpiredError'
          ? SOCKET_AUTH_ERRORS.TOKEN_EXPIRED
          : SOCKET_AUTH_ERRORS.UNAUTHORIZED,
      );
    }

    // Token của hệ thống luôn có exp (TokenService ký với expiresIn); thiếu exp → không cho socket sống vô hạn.
    if (typeof payload.userId !== 'number' || typeof payload.exp !== 'number') {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    }

    const user = await this.usersService.findByIdForAuth(payload.userId);
    if (!user) {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    }
    if (!user.isActive || user.deletedAt !== null) {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.USER_INACTIVE);
    }

    return { userId: user.id, email: user.email, exp: payload.exp };
  }
}
```

`ws-auth.service.spec.ts` (`mock<JwtService>()`, `mock<ConfigService>()`, `mock<UsersService>()`, `makeUserEntity` từ `../../../../test/factories/user.factory`; handshake giả `{ headers: {}, auth: {} } as Socket['handshake']`):

- `extractToken`: cookie có `accessToken` → lấy cookie kể cả khi `auth.token` cũng có; cookie header có cookie khác nhưng không có `accessToken` → rơi sang `auth.token`; không cookie, `auth.token` chuỗi → lấy; `auth.token` không phải string (số/object) → bỏ qua; header `Authorization: Bearer x` (case-insensitive) → `x`; header `Basic ...` → `null`; không có gì → `null`; chỉ có cookie `refreshToken` → `null`.
- `authenticate`: không token → `WsAuthError('UNAUTHORIZED')`; `verifyAsync` reject `{ name: 'TokenExpiredError' }` → `TOKEN_EXPIRED`; reject `{ name: 'JsonWebTokenError' }` → `UNAUTHORIZED`; payload thiếu `exp` → `UNAUTHORIZED`; user `null` → `UNAUTHORIZED`; `isActive: false` → `USER_INACTIVE`; `deletedAt` khác null → `USER_INACTIVE`; hợp lệ → `{ userId, email, exp }` và `verifyAsync` được gọi với `{ secret: 'access-secret' }` từ `getOrThrow('jwt.accessSecret')`; `getOrThrow` ném → lỗi nổi nguyên (không bị đổi thành WsAuthError).

Kiểm chứng: `npm test -- src/modules/notifications/socket/ws-auth.service.spec.ts`.

### [x] Bước 5 – `NotificationsGateway` và wiring `NotificationsModule` (2.5 giờ)

Nest **không** chạy Guard/Interceptor/Filter ở handshake và `handleConnection`; mọi xác thực làm tay trong middleware namespace. Không khai báo `@SubscribeMessage` nào (README D18): nếu có, `APP_GUARD` toàn cục (`ThrottlerGuard`, `JwtAuthGuard`) và `HttpExceptionFilter` (`@Catch()` gọi `switchToHttp()`) sẽ được áp lên context `ws` và fail.

```ts
// src/modules/notifications/notifications.gateway.ts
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
}
type ClientEvents = Record<string, never>;

export interface NotificationSocketData {
  user?: WsUser;
  expiryTimer?: NodeJS.Timeout;
}

export type NotificationsNamespace = Namespace<ClientEvents, ServerToClientEvents, Record<string, never>, NotificationSocketData>;
export type NotificationSocket = Socket<ClientEvents, ServerToClientEvents, Record<string, never>, NotificationSocketData>;

/** setTimeout tối đa 2^31-1 ms (~24,8 ngày). JWT_ACCESS_EXPIRES_IN=14d trong .env vừa đủ; clamp để cấu hình dài hơn không làm timer bắn ngay. */
const MAX_TIMER_MS = 2_147_483_647;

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
    this.maxSocketsPerUser = configService.get<number>('socket.maxSocketsPerUser', 10);
  }

  /** Middleware namespace: chạy trước event 'connection'. next(err) → client nhận connect_error, err.message = mã lỗi. */
  afterInit(server: NotificationsNamespace): void {
    server.use((socket, next) => {
      this.authorize(socket).then(
        () => next(),
        (error: unknown) => next(this.toHandshakeError(socket, error)),
      );
    });
    this.logger.log(`Namespace ${SOCKET_NAMESPACE} ready, maxSocketsPerUser=${this.maxSocketsPerUser}`);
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
    this.server?.sockets.forEach((socket) => clearTimeout(socket.data.expiryTimer));
  }

  // ---------- NotificationPublisher (README 4.7) ----------

  async publishNew(recipientUserId: number, notification: NotificationResponseDto): Promise<void> {
    this.emitToUser(recipientUserId, SOCKET_EVENTS.NEW, notification);
  }

  async publishUnreadCount(recipientUserId: number, unreadCount: number): Promise<void> {
    this.emitToUser(recipientUserId, SOCKET_EVENTS.UNREAD_COUNT, { unreadCount });
  }

  /** Emit notification.session rồi ngắt mọi socket trong room. engine.io flush buffer trước khi close nên client nhận event trước 'disconnect'. */
  async disconnectUser(userId: number, reason: SessionEndReason): Promise<void> {
    if (!this.server) {
      return;
    }
    const room = userRoom(userId);
    this.server.to(room).emit(SOCKET_EVENTS.SESSION, { reason });
    this.server.in(room).disconnectSockets(true);
    this.logger.log(`disconnectUser userId=${userId} reason=${reason}`);
  }

  @OnEvent(NOTIFICATION_EVENTS.USER_SESSION_ENDED, { async: true, suppressErrors: true })
  async handleSessionEnded(event: UserSessionEndedEvent): Promise<void> {
    await this.disconnectUser(event.userId, event.reason);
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
      this.logger.warn(`handshake rejected socket=${socket.id} code=${error.code} address=${socket.handshake.address}`);
      return new Error(error.code);
    }
    // Lỗi hạ tầng (DB down...). Không trả UNAUTHORIZED vì FE sẽ hiểu là "đừng reconnect".
    this.logger.error(`handshake failed socket=${socket.id}`, error instanceof Error ? error.stack : String(error));
    return new Error(SOCKET_AUTH_ERRORS.SERVER_ERROR);
  }

  private emitToUser<E extends keyof ServerToClientEvents>(
    userId: number,
    event: E,
    ...args: Parameters<ServerToClientEvents[E]>
  ): void {
    if (!this.server) {
      this.logger.warn(`server not initialized, drop ${event} for userId=${userId}`);
      return;
    }
    // Room rỗng (user offline) → no-op, không lỗi.
    this.server.to(userRoom(userId)).emit(event, ...args);
  }

  private scheduleExpiry(socket: NotificationSocket, expMs: number): void {
    const delay = expMs - Date.now();
    if (delay <= 0) {
      this.endSession(socket, 'TOKEN_EXPIRED');
      return;
    }
    socket.data.expiryTimer = setTimeout(() => {
      if (Date.now() < expMs) {
        this.scheduleExpiry(socket, expMs); // đã bị clamp, hẹn tiếp
        return;
      }
      this.endSession(socket, 'TOKEN_EXPIRED');
    }, Math.min(delay, MAX_TIMER_MS));
  }

  private endSession(socket: NotificationSocket, reason: SessionEndReason): void {
    socket.emit(SOCKET_EVENTS.SESSION, { reason });
    socket.disconnect(true);
  }

  private onDisconnect(socket: NotificationSocket, reason: DisconnectReason): void {
    clearTimeout(socket.data.expiryTimer);
    this.logger.log(`disconnected socket=${socket.id} userId=${socket.data.user?.userId} reason=${reason}`);
  }
}
```

Ghi chú khi code thật:

- `SOCKET_AUTH_ERRORS.SERVER_ERROR` đã được chốt vào README 4.6 (D39) → thêm `SERVER_ERROR: 'SERVER_ERROR'` vào `notification.constants.ts`. FE (phần 06) thử lại 1 lần sau 5–10 giây hoặc khi focus, khác `UNAUTHORIZED` là dừng hẳn.
- Nếu TS phàn nàn ở `emitToUser` generic, bỏ helper và gọi `this.server.to(room).emit(SOCKET_EVENTS.NEW, notification)` trực tiếp trong 2 method.
- Không inject `NotificationsService` vào gateway (service → publisher → gateway → service = circular). Gateway chỉ cần `WsAuthService`, `ConfigService`.
- `socket.once('disconnect')` được dùng thay `handleDisconnect` để có `reason` cho log (Nest không truyền reason vào `handleDisconnect`).
- `@OnEvent(..., { async: true, suppressErrors: true })`: đối chiếu option với `node_modules/@nestjs/event-emitter/dist/interfaces/on-event-options.interface.d.ts` như phần 03 đã làm; không có `suppressErrors` thì bỏ, `disconnectUser` đã không throw.
- Import `NotificationResponseDto` theo README 4.8 (`./dto/notification-response.dto`). README đánh file này là phần 04 trong khi port (phần 03) đã tham chiếu; dùng đúng đường dẫn phần 03 đã tạo.

`notifications.module.ts` — trạng thái đích sau bước này (phần in đậm là thay đổi của 05; phần 03/04 giữ nguyên):

```ts
@Module({
  imports: [
    JwtModule.register({}),   // 05: AuthModule không export JwtService; secret truyền mỗi lần verifyAsync (như TokenService)
    UsersModule,              // 05: UsersService.findByIdForAuth cho WsAuthService (ngoại lệ README mục 3)
  ],
  controllers: [/* 04 */],
  providers: [
    /* 03: NotificationsService, NotificationsListener, RecipientsResolver, repositories... */
    WsAuthService,                                                   // 05
    NotificationsGateway,                                            // 05
    { provide: NOTIFICATION_PUBLISHER, useExisting: NotificationsGateway }, // 05: thay { provide: NOTIFICATION_PUBLISHER, useClass: NoopNotificationPublisher }
    /* 03: { provide: EMAIL_NOTIFIER, useClass: NoopEmailNotifier } — phần 08 thay */
  ],
})
export class NotificationsModule {}
```

Giữ file `ports/noop-notification-publisher.ts` (test/e2e có thể `overrideProvider(NOTIFICATION_PUBLISHER).useClass(NoopNotificationPublisher)` khi cần tắt socket).

Kiểm chứng bước 5 bằng chạy thật (cần Postgres: `npm run dev:infra`):

```bash
npm run start:dev
# log phải có: "Namespace /notifications ready, maxSocketsPerUser=10"
# Handshake polling bằng curl (không cần FE). Lấy token: đăng nhập rồi copy cookie accessToken hoặc lấy accessToken trong body.
TOKEN=$(curl -s -c /dev/null -X POST http://localhost:8017/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"Admin@123456"}' | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).item.accessToken))")
SID=$(curl -s -H "Cookie: accessToken=$TOKEN" "http://localhost:8017/socket.io/?EIO=4&transport=polling" | sed 's/^0//' | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).sid))")
curl -s -X POST -H "Cookie: accessToken=$TOKEN" --data '40/notifications,' "http://localhost:8017/socket.io/?EIO=4&transport=polling&sid=$SID"   # ok
curl -s -H "Cookie: accessToken=$TOKEN" "http://localhost:8017/socket.io/?EIO=4&transport=polling&sid=$SID"
# thành công: 40/notifications,{"sid":"..."}   | sai token: 44/notifications,{"message":"UNAUTHORIZED"}
```

Cookie phải gửi ở request GET **đầu tiên** (mở engine.io) vì `handshake.headers` là header của request mở kết nối. Log server phải có dòng `connected socket=... userId=1`. Bỏ header Cookie → log `handshake rejected ... code=UNAUTHORIZED`.

### [x] Bước 6 – Unit test gateway + wiring spec (1.5 giờ)

`notifications.gateway.spec.ts` — dựng bằng `new NotificationsGateway(wsAuthService, configService)` với `mock<WsAuthService>()`, `configService.get.mockReturnValue(2)` (max 2 để test dễ). Server: `server = mock<NotificationsNamespace>()`, `broadcast = mock<BroadcastOperator<ServerToClientEvents, NotificationSocketData>>()`, `server.to.mockReturnValue(broadcast)`, `server.in.mockReturnValue(broadcast)`, gán `gateway.server = server`. Socket giả:

```ts
const makeSocket = (over: Partial<NotificationSocket> = {}) =>
  ({
    id: 'sock-1',
    data: {},
    nsp: server,
    handshake: { headers: {}, auth: {}, address: '127.0.0.1' },
    join: jest.fn(),
    emit: jest.fn(),
    disconnect: jest.fn(),
    once: jest.fn(),
    ...over,
  }) as unknown as NotificationSocket;
```

Lấy middleware: `gateway.afterInit(server); const middleware = server.use.mock.calls[0][0];` rồi `await new Promise(r => middleware(socket, (err) => { captured = err; r(undefined); }))`.

Case bắt buộc:

- `afterInit` đăng ký đúng 1 middleware và log.
- middleware: `authenticate` resolve + `fetchSockets` trả `[]` → `next()` không tham số, `socket.data.user` được set.
- middleware: `authenticate` reject `WsAuthError('TOKEN_EXPIRED')` → `next(Error)` với `message === 'TOKEN_EXPIRED'`; tương tự `UNAUTHORIZED`, `USER_INACTIVE`.
- middleware: `fetchSockets` trả 2 phần tử (= max) → `TOO_MANY_CONNECTIONS`, `authenticate` vẫn được gọi trước.
- middleware: `authenticate` reject `new Error('db down')` → `next(Error('SERVER_ERROR'))` và `logger.error` được gọi (spy `Logger.prototype.error`).
- `handleConnection` không có `data.user` → `disconnect(true)`, không `join`.
- `handleConnection` hợp lệ → `join('user:7')`, `once('disconnect', fn)`, timer được đặt (`jest.useFakeTimers()`; `jest.getTimerCount() === 1`).
- Hết hạn giữa phiên: `exp = now + 60s` → `advanceTimersByTime(60_000)` → `socket.emit('notification.session', { reason: 'TOKEN_EXPIRED' })` rồi `disconnect(true)` (kiểm tra thứ tự bằng `mock.invocationCallOrder`).
- `exp` đã qua tại handleConnection → emit + disconnect ngay, không đặt timer.
- `exp` xa hơn `MAX_TIMER_MS` (ví dụ now + 30 ngày) → sau `advanceTimersByTime(MAX_TIMER_MS)` chưa disconnect, timer được hẹn lại (`getTimerCount() === 1`); sau đủ thời gian còn lại → disconnect.
- Disconnect sớm: gọi callback đã đăng ký qua `once('disconnect')` với reason `'client namespace disconnect'` → `clearTimeout` (spy `global.clearTimeout`) và `getTimerCount() === 0`; sau đó advance quá `exp` không emit gì.
- `publishNew(7, dto)` → `server.to('user:7')` và `broadcast.emit('notification.new', dto)` với **đúng object dto** (không thêm/bớt field; dto không có `recipientUserId`/`emailSentAt` là trách nhiệm của `toResponse` phần 03, nhưng spec ở đây assert `toHaveBeenCalledWith('notification.new', dto)` để chắc gateway không bọc thêm).
- `publishUnreadCount(7, 3)` → `emit('notification.unread-count', { unreadCount: 3 })`.
- `server` undefined → `publishNew`/`publishUnreadCount`/`disconnectUser` không throw, `logger.warn`.
- `disconnectUser(7, 'LOGGED_OUT')` → `to('user:7').emit('notification.session', { reason: 'LOGGED_OUT' })` **trước** `in('user:7').disconnectSockets(true)`.
- `handleSessionEnded({ userId: 7, reason: 'PASSWORD_CHANGED' })` gọi `disconnectUser` đúng tham số.
- `onModuleDestroy` clear timer của mọi socket trong `server.sockets` (Map giả với 2 socket có `data.expiryTimer`).

`notifications.module.spec.ts` (theo `attachments.module.spec.ts`):

```ts
const moduleRef = await Test.createTestingModule({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [jwtConfig, socketConfig] }), EventEmitterModule.forRoot(), PrismaModule, NotificationsModule],
})
  .overrideProvider(PrismaService).useValue(mockDeep<PrismaService>())
  .compile();

expect(moduleRef.get(NOTIFICATION_PUBLISHER)).toBe(moduleRef.get(NotificationsGateway)); // useExisting → cùng instance
expect(moduleRef.get(NotificationsService)).toBeInstanceOf(NotificationsService);
```

`compile()` không init gateway (không tạo server) nên không cần Postgres/port. Nếu phần 08 đã thêm BullMQ thì override thêm queue provider.

Kiểm chứng: `npm test -- src/modules/notifications`; `npm run test:cov` → `coverage/coverage-summary.json` global ≥ 80/75/80/80, `src/common/` ≥ 90/85 (`cors.util.ts` phải 100%). Nếu gateway kéo `functions` xuống, bổ sung case thay vì loại file khỏi `collectCoverageFrom` (README mục 5 yêu cầu `*.gateway.ts` có spec).

### [x] Bước 7 – Emit `user.session-ended` từ logout và đổi mật khẩu (1 giờ)

Cả hai module (`AuthModule`, `MeModule`) chỉ `eventEmitter.emit(...)` với type từ `notification-events.ts`; không import `NotificationsModule` (README D19). `EventEmitter2` inject được ở mọi module vì `EventEmitterModule.forRoot()` (phần 02) là global.

**7a. `RefreshTokenRepository.revokeByHash` trả userId của session vừa revoke.** `tokenHash` là `@unique` trong schema. Chỉ emit khi session **thật sự** bị revoke để một refresh token giả (`{ userId: victim }` ký sai) gửi tới `DELETE /auth/logout` (route `@Public`) không ngắt được socket người khác. Hiện tại (dòng 63–73):

```ts
  async revokeByHash(tokenHash: string): Promise<void> {
    await this.prisma.refreshTokenSession.updateMany({
      where: {
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }
```

thay bằng:

```ts
  /** Trả userId của session vừa revoke; null nếu hash không tồn tại hoặc đã revoke (để AuthService quyết định emit user.session-ended). */
  async revokeByHash(tokenHash: string): Promise<{ userId: number } | null> {
    const session = await this.prisma.refreshTokenSession.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, revokedAt: true },
    });

    if (!session || session.revokedAt) {
      return null;
    }

    await this.prisma.refreshTokenSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    return { userId: session.userId };
  }
```

`refresh-token.repository.spec.ts` `describe('revokeByHash')` (dòng 89–103) viết lại 3 case: tìm thấy & chưa revoke → `update` với `{ where: { id }, data: { revokedAt: expect.any(Date) } }` và trả `{ userId }`; không tìm thấy → `null`, không `update`; đã có `revokedAt` → `null`, không `update`.

**7b. `AuthService.logout`.** Constructor hiện tại (dòng 59–67) thêm tham số cuối `private readonly eventEmitter: EventEmitter2` (import từ `@nestjs/event-emitter`). Method hiện tại (dòng 244–252):

```ts
  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) {
      return;
    }

    await this.refreshTokenRepository.revokeByHash(
      this.tokenService.hashToken(refreshToken),
    );
  }
```

thay bằng:

```ts
  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) {
      return;
    }

    const revoked = await this.refreshTokenRepository.revokeByHash(
      this.tokenService.hashToken(refreshToken),
    );

    if (revoked) {
      const event: UserSessionEndedEvent = { userId: revoked.userId, reason: 'LOGGED_OUT' };
      this.eventEmitter.emit(NOTIFICATION_EVENTS.USER_SESSION_ENDED, event);
    }
  }
```

`auth.service.spec.ts`: dòng 36–43 `new AuthService(...)` thêm `eventEmitter = mock<EventEmitter2>()` cuối; `describe('logout')` (dòng 459–474): case "revoke" bổ sung `revokeByHash.mockResolvedValue({ userId: 9 })` → `eventEmitter.emit` gọi với `('user.session-ended', { userId: 9, reason: 'LOGGED_OUT' })`; thêm case `mockResolvedValue(null)` → không emit; case không token → không gọi repo, không emit.

**7c. `MeService.changePassword`.** Constructor (dòng 12–15) thêm `private readonly eventEmitter: EventEmitter2`. Method hiện tại (dòng 28–34):

```ts
  changePassword(user: JwtPayload, dto: ChangePasswordDto): Promise<void> {
    return this.usersService.changePassword(
      user.userId,
      dto.currentPassword,
      dto.newPassword,
    );
  }
```

thay bằng:

```ts
  async changePassword(user: JwtPayload, dto: ChangePasswordDto): Promise<void> {
    await this.usersService.changePassword(
      user.userId,
      dto.currentPassword,
      dto.newPassword,
    );

    // Chỉ tới đây khi mật khẩu cũ đúng và đã ghi DB → user đã xác thực, không ai giả được.
    const event: UserSessionEndedEvent = { userId: user.userId, reason: 'PASSWORD_CHANGED' };
    this.eventEmitter.emit(NOTIFICATION_EVENTS.USER_SESSION_ENDED, event);
  }
```

`me.service.spec.ts`: dòng 19 `new MeService(usersService, storageService)` thêm `eventEmitter`; `describe('changePassword')` thêm assert emit; thêm case `usersService.changePassword.mockRejectedValue(new BusinessException(INVALID_CURRENT_PASSWORD, 400))` → reject và **không** emit. `MeController` giữ 204 (`@HttpCode(HttpStatus.NO_CONTENT)`), không đổi.

Emit là fire-and-forget (`emit`, không `emitAsync`): gateway lỗi không làm fail request. `ignoreErrors: true` ở `EventEmitterModule.forRoot` (phần 02) và `suppressErrors` ở handler bảo đảm điều đó.

Kiểm chứng: `npm test -- src/modules/auth src/modules/me`; `npm run build`; chạy thật: mở kết nối như bước 5 (long-poll GET đang treo), gọi `curl -X DELETE -b "refreshToken=$RT" http://localhost:8017/api/v1/auth/logout` → GET trả `42/notifications,["notification.session",{"reason":"LOGGED_OUT"}]` rồi `41/notifications` (disconnect); log `disconnectUser userId=1 reason=LOGGED_OUT`.

### [x] Bước 8 – E2E handshake (khuyến nghị) và kiểm tra tay 2 tab (1 giờ)

`test/e2e/create-app.ts` — trước `await app.init();` chèn:

```ts
  app.useWebSocketAdapter(new SocketIoAdapter(app, app.get(ConfigService)));
```

để e2e dùng đúng adapter production (path, cors, chặn root namespace). e2e REST của phần 04 không bị ảnh hưởng (socket.io chỉ bắt request trên `SOCKET_PATH`).

`test/e2e/notifications-socket.e2e-spec.ts` (Docker + testcontainers như `global-setup.ts`):

```ts
import { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { io, Socket } from 'socket.io-client';
import { createE2EApp } from './create-app';
import { resetDatabase } from './db-reset.helper';
import { PrismaService } from '@database/prisma/prisma.service';
import { NOTIFICATION_PUBLISHER, NotificationPublisher } from '@modules/notifications/ports/notification-publisher.port';
import { SOCKET_AUTH_ERRORS, SOCKET_EVENTS, SOCKET_NAMESPACE } from '@modules/notifications/notification.constants';
import { hashPassword } from '@common/utils/crypto.util';

// app.listen(0) → port ngẫu nhiên; JwtService lấy strict:false (JwtModule.register({}) ở AuthModule/NotificationsModule đều không export)
const connect = (url: string, opts: Parameters<typeof io>[1]) =>
  new Promise<{ socket: Socket; error?: Error }>((resolve) => {
    const socket = io(url, { transports: ['websocket'], reconnection: false, ...opts });
    socket.once('connect', () => resolve({ socket }));
    socket.once('connect_error', (error) => resolve({ socket, error }));
  });
```

Case e2e:

1. Tạo user active bằng `PrismaService` (`password: await hashPassword('x')`), ký `token = jwtService.signAsync({ userId, email }, { secret: config.getOrThrow('jwt.accessSecret'), expiresIn: '10m' })`.
2. `extraHeaders: { cookie: \`accessToken=${token}\` }` → `connect` ok.
3. Không header/auth → `connect_error.message === SOCKET_AUTH_ERRORS.UNAUTHORIZED`.
4. `expiresIn: '1ms'` (đợi 10ms) → `TOKEN_EXPIRED`.
5. `auth: { token }` không cookie → connect ok (fallback).
6. User `isActive: false` → `USER_INACTIVE`.
7. Sau connect: `app.get<NotificationPublisher>(NOTIFICATION_PUBLISHER).publishNew(userId, dto)` → client nhận `notification.new` với `dto` deep-equal (JSON round-trip: `Date` → string ISO — dto đã là string theo README 4.4).
8. Mở 2 client cùng user → `publishUnreadCount(userId, 5)` → cả 2 nhận `{ unreadCount: 5 }`; user khác không nhận.
9. `disconnectUser(userId, 'LOGGED_OUT')` → client nhận `notification.session { reason: 'LOGGED_OUT' }` rồi `disconnect` với reason `'io server disconnect'`.
10. Kết nối vào root `io(\`http://localhost:${port}/\`)` → `connect_error` `UNAUTHORIZED` (adapter chặn); namespace lạ `/foo` → `connect_error` `Invalid namespace` (socket.io tự trả).
11. `afterAll`: `socket.close()` mọi client, `app.close()`.

Chạy: `npm run test:e2e -- notifications-socket`. Nếu chưa có Docker, bỏ qua bước e2e nhưng bắt buộc làm kiểm tra tay dưới.

Kiểm tra tay 2 tab không cần FE (dùng `socket.io-client` devDependency), lưu tạm ngoài repo hoặc `scripts/socket-smoke.mjs`:

```js
// node scripts/socket-smoke.mjs <accessToken> [count=2]
import { io } from 'socket.io-client';
const [token, count = '2'] = process.argv.slice(2);
for (let i = 0; i < Number(count); i++) {
  const s = io('http://localhost:8017/notifications', {
    path: process.env.SOCKET_PATH ?? '/socket.io',
    transports: ['websocket', 'polling'],
    extraHeaders: { cookie: `accessToken=${token}` },
  });
  s.on('connect', () => console.log(`[tab${i}] connected`, s.id, 'active=', s.active));
  s.on('connect_error', (e) => console.log(`[tab${i}] connect_error`, e.message, 'active=', s.active));
  s.on('notification.new', (n) => console.log(`[tab${i}] new`, n.id, n.type));
  s.on('notification.unread-count', (p) => console.log(`[tab${i}] unread`, p.unreadCount));
  s.on('notification.session', (p) => console.log(`[tab${i}] session`, p.reason));
  s.on('disconnect', (r) => console.log(`[tab${i}] disconnect`, r));
}
```

Kịch bản tay (seed phần 01 có `admin@example.com` và `member@example.com`):

1. Đăng nhập `admin` lấy `accessToken`; chạy script với `count=2` → 2 dòng `connected`.
2. Dùng Swagger `/docs` đăng nhập `member`, `PUT /v1/cards/:id` gán assignee = admin → cả 2 "tab" in `new CARD_ASSIGNED` và `unread N` (< 1 giây).
3. Tab admin gọi `PATCH /v1/me/notifications/:id/read` (phần 04) → cả 2 tab in `unread N-1`.
4. `DELETE /v1/auth/logout` với cookie refresh của admin → 2 tab in `session LOGGED_OUT` rồi `disconnect io server disconnect`.
5. Chạy script với `count=11` → tab thứ 11 `connect_error TOO_MANY_CONNECTIONS active= false`, 10 tab đầu vẫn sống.
6. Tắt `npm run start:dev`, script in `disconnect transport close`, bật lại → tự `connected` (backoff mặc định 1–5 giây).
7. Đổi `.env` `JWT_ACCESS_EXPIRES_IN=1m`, đăng nhập lại, chạy script → sau ~60 giây in `session TOKEN_EXPIRED` + `disconnect`. Trả `.env` về `14d`.
8. Không truyền token → `connect_error UNAUTHORIZED`; token cắt bớt 1 ký tự → `UNAUTHORIZED`; đổi `isActive=false` của admin bằng Prisma Studio → connect lại `USER_INACTIVE`.

### [x] Bước 9 – Contract cho FE, docs, cập nhật README (0.5 giờ)

Contract này là nguồn phần 06 dùng để viết `lib/socket.ts` và `useNotificationSocket`. Sao chép vào `docs/api/notifications.md` (nếu phần 04 đã tạo file) dưới heading `## WebSocket /notifications` đặt **cuối file**; heading không khớp regex `## METHOD /path` nên script `check_api_docs.py` gộp vào block endpoint trước đó — tuyệt đối không viết `_id` (ví dụ không ghi tên cột `recipient_user_id`). Chạy `python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py /home/hiunt/Documents/Hiu/Backlog/BE/docs/api` phải `API docs OK`. Nếu 04 chưa xong thì contract nằm ở đây và README 4.6.

| Mục | Giá trị |
| --- | --- |
| URL | `` `${new URL(API_ROOT).origin}${SOCKET_NAMESPACE}` `` → dev `http://localhost:8017/notifications`; prod `wss://<api-host>/notifications`. Không dùng `API_ROOT` trực tiếp (chứa `/api`) |
| Path | `/socket.io` (`SOCKET_PATH` BE = `NEXT_PUBLIC_SOCKET_PATH` FE) |
| Options client | `{ path, withCredentials: true, transports: ['websocket', 'polling'], autoConnect: false, auth: { token } }` — `auth.token` là `currentUser.accessToken` (body login/refresh), chỉ là fallback khi cookie không đi kèm (khác domain, third-party cookie bị chặn); server ưu tiên cookie |
| Handshake | 1 lần verify JWT + 1 query user; thành công → join `user:{userId}` |
| Server → client | `notification.new` (`NotificationResponseDto`, cùng shape REST); `notification.unread-count` (`{ unreadCount }`, sau mọi tạo/đọc/xóa, mọi tab); `notification.session` (`{ reason }`, luôn **ngay trước** `disconnect`) |
| Client → server | không có; event lạ bị bỏ qua; payload > 1 MB bị engine.io đóng kết nối |
| `connect_error.message` | `UNAUTHORIZED` · `TOKEN_EXPIRED` · `USER_INACTIVE` · `TOO_MANY_CONNECTIONS` · `SERVER_ERROR` (đề xuất) · `Invalid namespace` (socket.io) · `xhr poll error` / `websocket error` (transport, ví dụ CORS sai, server down) |
| `socket.active` sau `connect_error` | `false` khi middleware từ chối (5 mã trên, `Invalid namespace`) → **không tự reconnect**, FE phải gọi `socket.connect()` nếu muốn; `true` với lỗi transport → socket.io tự reconnect (backoff `reconnectionDelay` 1s → `reconnectionDelayMax` 5s, `randomizationFactor` 0.5) |
| `disconnect` reason | `io server disconnect` (server ngắt: TOKEN_EXPIRED/LOGGED_OUT/PASSWORD_CHANGED, đã có `notification.session` trước) → không tự reconnect; `ping timeout` / `transport close` / `transport error` → tự reconnect; `io client disconnect` (FE gọi `disconnect()`) |
| FE nên làm | `TOKEN_EXPIRED` (connect_error hoặc session) → `GET /v1/auth/refresh_token` (dedupe với `refreshTokenPromise` của axios) → cập nhật `currentUser.accessToken` → `socket.connect()`; `UNAUTHORIZED` / `USER_INACTIVE` / refresh lỗi → `disconnect()`, không thử lại; `LOGGED_OUT` / `PASSWORD_CHANGED` → không reconnect; `TOO_MANY_CONNECTIONS` / `SERVER_ERROR` → thử lại 1 lần sau 5–10 giây hoặc khi tab focus; đặt `reconnectionAttempts` hữu hạn (ví dụ 20) để tránh storm khi BE down lâu |
| Đồng bộ cache | `invalidateQueries(['notifications'])` ở **cả** `connect` lẫn `reconnect` (sau `socket.connect()` thủ công socket.io chỉ bắn `connect`); event bị mất trong lúc đứt kết nối được bù bằng refetch (README: REST là nguồn sự thật) |
| Heartbeat | ping/pong mặc định (`pingInterval` 25s, `pingTimeout` 20s); FE không tự gửi heartbeat |
| Giới hạn | 10 socket / user / instance (`SOCKET_MAX_SOCKETS_PER_USER`); socket rớt mạng có thể được đếm tới 45 giây sau khi client mất kết nối |
| Bảo mật | không có event client → server nên client không tự join room; server không bao giờ tin `userId` từ client; DTO không chứa `recipientUserId`/`emailSentAt` |
| Reverse proxy (prod) | nginx: `proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_read_timeout 60s;` (> 45s ping cycle). Render (host prod hiện tại) hỗ trợ WebSocket sẵn. Cookie prod `SameSite=None; Secure` → bắt buộc HTTPS/WSS |

Cuối bước: đổi `Trạng thái` phần 05 trong README mục 2. Các contract change bên dưới đã được xử lý ngày 26/09/2026 (D38–D40 và README 4.6/4.8/4.9), không còn gì phải ghi thêm.

## Case cần cover

**Handshake – token và cookie**

- [x] Không có cookie, không `auth.token`, không header Authorization → middleware `next(Error('UNAUTHORIZED'))`; client `connect_error.message === 'UNAUTHORIZED'`, `socket.active === false`; server không join room, không tạo timer; log `warn` có `code=UNAUTHORIZED`, không có token trong log.
- [x] Header Cookie có cookie khác (`io=...`, `refreshToken=...`) nhưng không có `accessToken` → rơi sang `auth.token`; nếu cũng không có → `UNAUTHORIZED` (không bao giờ chấp nhận `refreshToken` làm access token).
- [x] Token sai chữ ký (ký bằng `refreshSecret` hoặc secret lạ) → `UNAUTHORIZED`.
- [x] Token malformed (cắt ký tự, không phải JWT) → `UNAUTHORIZED`, không crash.
- [x] Token hết hạn ngay tại handshake → `TOKEN_EXPIRED`; FE refresh rồi `socket.connect()` với cookie mới → `connect`.
- [x] Token hợp lệ nhưng payload thiếu `exp` hoặc `userId` không phải số → `UNAUTHORIZED` (không cho socket sống vô hạn).
- [x] Cookie `accessToken` hết hạn nhưng `auth.token` còn hạn → vẫn `TOKEN_EXPIRED` (cookie được ưu tiên vì là bản mới nhất sau refresh); sau refresh cookie mới → connect được.
- [x] Không cookie, có `auth.token` hợp lệ (deploy khác domain, third-party cookie bị chặn) → connect được.
- [x] `auth.token` không phải string (số, object, chuỗi rỗng) → bỏ qua, xét tiếp Bearer.
- [x] Header `Authorization: Bearer <token>` (client Node/e2e) → connect được; `Authorization: Basic ...` → `UNAUTHORIZED`.
- [x] Token hợp lệ nhưng user không tồn tại (đã xóa cứng) → `UNAUTHORIZED`.
- [x] User `isActive = false` (chưa verify hoặc bị deactivate) → `USER_INACTIVE`, FE không reconnect.
- [x] User xóa mềm (`deletedAt` khác null) dù `isActive = true` → `USER_INACTIVE`.
- [x] `getOrThrow('jwt.accessSecret')` ném (thiếu env) → lỗi hạ tầng → `SERVER_ERROR` + `logger.error`, không phải `UNAUTHORIZED`.
- [x] `UsersService.findByIdForAuth` ném (DB down) → `SERVER_ERROR`, log stack, kết nối bị từ chối; FE thử lại sau vài giây.
- [x] Cookie header có nhiều cookie, giá trị URL-encoded → `cookie.parse` tách đúng `accessToken`.

**Handshake – giới hạn và namespace**

- [x] User đang có `SOCKET_MAX_SOCKETS_PER_USER` (10) socket → socket thứ 11 nhận `TOO_MANY_CONNECTIONS`; 10 socket cũ không bị ảnh hưởng; `authenticate` vẫn chạy trước (không lộ số kết nối cho token sai).
- [x] Hai handshake của cùng user đến đồng thời khi còn đúng 1 slot → cả hai có thể được nhận (đếm không nguyên tử) → chấp nhận vượt 1–2 socket, ghi rõ trong docs; không cần lock.
- [x] Socket rớt mạng đột ngột chưa bị `ping timeout` (≤ 45 giây) vẫn được đếm → user reconnect ngay có thể tạm thời chạm giới hạn; sau ping timeout slot được trả.
- [x] Client kết nối root namespace `/` → adapter từ chối `UNAUTHORIZED` (không có kết nối chưa xác thực nào được giữ).
- [x] Client kết nối namespace lạ `/foo` → socket.io tự trả `connect_error` `Invalid namespace`.
- [x] Client dùng `path` khác `SOCKET_PATH` → polling 404 / `websocket error` (lỗi transport, `active=true`, tự retry) → docs nhấn mạnh FE/BE phải cùng path.
- [x] `setGlobalPrefix('api/v1')` không ảnh hưởng: `/socket.io/` ở root, `/api/v1/socket.io` không tồn tại.

**Phiên đang mở**

- [x] Token hết hạn giữa phiên → đúng thời điểm `exp` (±1 giây) server emit `notification.session { reason: 'TOKEN_EXPIRED' }` rồi `disconnect(true)`; client nhận session **trước** `disconnect` (`io server disconnect`), `socket.active === false`.
- [x] Client tự ngắt trước `exp` → timer bị `clearTimeout`, không có emit về sau, không leak timer (`jest.getTimerCount() === 0`).
- [x] `exp` xa hơn 24,8 ngày (`JWT_ACCESS_EXPIRES_IN=30d`) → timer clamp `MAX_TIMER_MS` và hẹn lại, không bắn ngay.
- [x] `exp` đã qua tại `handleConnection` (lệch giờ) → emit TOKEN_EXPIRED + disconnect ngay, không đặt timer.
- [x] FE refresh token (REST 410 flow) trong khi socket còn sống → socket vẫn dùng `exp` của token cũ; tới hạn cũ server ngắt với `TOKEN_EXPIRED` → FE refresh (đã mới, dedupe) → `connect()` → gián đoạn vài trăm ms, refetch bù event bị mất.
- [x] `JWT_ACCESS_EXPIRES_IN=15m` (theo `.env.example`) → mỗi 15 phút mỗi tab ngắt/nối lại 1 lần; với `14d` (`.env` thật) gần như không xảy ra; ghi rõ trade-off trong docs.
- [x] Server shutdown (`SIGTERM`, `enableShutdownHooks`) → `onModuleDestroy` clear mọi timer; client nhận `transport close` và tự reconnect khi server lên lại; process thoát không treo.
- [x] `nest start --watch` reload → như shutdown; client tự nối lại.
- [x] Ping/pong: client mất mạng im lặng → server phát hiện sau ≤ 45 giây (`ping timeout`) → `disconnect` callback dọn timer; server bị kill → client `ping timeout` → tự reconnect với backoff; không có heartbeat tự viết.

**Logout / đổi mật khẩu / deactivate**

- [x] `DELETE /v1/auth/logout` với cookie `refreshToken` hợp lệ → `revokeByHash` trả `{ userId }` → emit `user.session-ended LOGGED_OUT` → mọi socket của user (mọi tab cùng browser) nhận `notification.session { reason: 'LOGGED_OUT' }` rồi `disconnect`; FE không reconnect.
- [x] Logout không có cookie `refreshToken` → `AuthService.logout` return sớm, không emit, socket còn sống tới `exp` (FE phải tự `socket.disconnect()` khi logout — phần 06).
- [x] Logout với refresh token giả/không tồn tại/đã revoke → `revokeByHash` trả `null` → không emit → không ngắt được socket người khác (chống DoS qua route `@Public`).
- [x] Refresh token của user A nhưng logout gửi từ thiết bị khác → vẫn chỉ ngắt room `user:A` (toàn bộ thiết bị của A) — hành vi theo README; ghi caveat đa thiết bị ở "Rủi ro".
- [x] `PUT /v1/me/password` đúng mật khẩu cũ → 204 và mọi socket của user nhận `PASSWORD_CHANGED` rồi bị ngắt, kể cả tab đang đổi.
- [x] `PUT /v1/me/password` sai mật khẩu cũ → 400 `INVALID_CURRENT_PASSWORD`, **không** emit, socket giữ nguyên.
- [x] Gateway lỗi trong `disconnectUser` (server chưa init) → không throw, request logout/đổi mật khẩu vẫn 200/204 (`emit` fire-and-forget, `suppressErrors`).
- [x] User bị deactivate/xóa mềm trong khi socket đang mở → không có endpoint nên không có hook; socket sống tới `exp` nhưng không nhận gì mới (RecipientsResolver phần 03 lọc `isActive`/`deletedAt`); handshake tiếp theo trả `USER_INACTIVE`. Ghi rõ giới hạn.

**Publish**

- [x] `publishNew` tới user không có socket nào → `to(room).emit` trên room rỗng, không lỗi, không log error (tối đa `debug`).
- [x] Cùng user mở N tab → room có N socket → mỗi tab nhận đúng 1 bản `notification.new` và `notification.unread-count`.
- [x] Payload `notification.new` là đúng object `NotificationResponseDto` từ `toResponse` (phần 03) — gateway không bọc `{ item }`, không thêm field; không có `recipientUserId`, `emailSentAt`, `payload` giữ nguyên JSON.
- [x] `publishUnreadCount` payload chính xác `{ unreadCount: number }`.
- [x] Thứ tự `publishNew` → `publishUnreadCount` trong `dispatch()` (phần 03); FE phải chịu được thứ tự bất kỳ (socket.io giữ thứ tự trên 1 kết nối nhưng 2 event vẫn có thể tới sau REST refetch).
- [x] `dispatch()` gọi publish khi `server` chưa gán (chỉ xảy ra trong unit test hoặc app chưa `init`) → `warn` và bỏ qua, không throw → notification vẫn đã nằm trong DB.
- [x] Gateway khởi tạo trước khi listener bắt đầu emit: `afterInit` chạy trong `app.init()` trước `onApplicationBootstrap` của `EventSubscribersLoader`; HTTP request chỉ tới sau `listen()` → không có cửa sổ mất event khi boot.
- [x] Event từ `RecipientsResolver` cho user A không bao giờ tới room của user B (room theo `userId` từ token đã verify, không nhận từ client).

**CORS / proxy / bảo mật**

- [x] Dev `CORS_ORIGINS` rỗng → `cors.origin === true` (phản chiếu origin), `credentials: true` → browser gửi cookie; dev có list → chỉ list; prod → chỉ list, origin lạ bị transport error (`xhr poll error`/`websocket error`, `active=true`, client tự retry theo backoff — FE giới hạn `reconnectionAttempts`).
- [x] Không bao giờ `origin: '*'` cùng `credentials: true` (browser từ chối); spec adapter assert.
- [x] `helmet` (CSP bật ở prod) chỉ áp cho response Express; engine.io bắt request `/socket.io/` trước Express nên header helmet/compression/cookieParser không chạy cho socket; CSP chặn `connect-src` là chuyện của trang FE (Next, hiện không set CSP) → không chặn WebSocket. Nếu FE thêm CSP sau này phải có `connect-src ws://localhost:8017 wss://<api-host>`.
- [x] Reverse proxy không forward `Upgrade`/`Connection` → websocket fail nhưng polling vẫn chạy (FE có `transports: ['websocket','polling']`) → chậm nhưng không mất tính năng; runbook prod ghi header nginx và `proxy_read_timeout > 45s`.
- [x] Prod cookie `Secure` → chỉ đi kèm WSS; http/ws sẽ rơi về `auth.token`.
- [x] Log không chứa token, không chứa email; chỉ `socket.id`, `userId`, `code`, `reason`, `address`.
- [x] Client gửi event lạ (`socket.emit('hack', ...)`) → không có `@SubscribeMessage` → bị bỏ qua, không log, không crash, không đi qua `APP_GUARD`/`HttpExceptionFilter`.
- [x] Client gửi payload > 1 MB (`maxHttpBufferSize` mặc định) → engine.io đóng kết nối (`transport close`/`transport error`), server không crash; client tự reconnect.
- [x] Client mở kết nối engine.io nhưng không gửi CONNECT packet → socket.io đóng sau `connectTimeout` 45s mặc định.
- [x] Handshake không qua `ThrottlerGuard` (engine.io ở trước Express) → không có rate limit unauthenticated; giới hạn theo user sau auth; ghi risk, phần 10 xem xét rate limit ở proxy.

**Hạ tầng / scale / test**

- [x] Redis adapter chưa bật (1 instance): room, `fetchSockets`, `disconnectSockets` chỉ local; chạy 2 instance sẽ mất realtime chéo instance và đếm giới hạn sai → ghi rõ trong docs, phần 10 bật `SOCKET_REDIS_ADAPTER_ENABLED`.
- [x] `test/e2e/create-app.ts` với gateway trong `AppModule` và không `listen()` → `app.init()` vẫn pass; e2e REST phần 04 không đổi.
- [x] Unit spec không cần cổng mạng/Postgres (mock `Namespace`, fake timers); `Test.createTestingModule(...).compile()` không tạo server socket.
- [x] Coverage: `notifications.gateway.ts`, `socket/*.ts`, `cors.util.ts`, `socket.config.ts` đều được tính; sau `npm run test:cov` global ≥ 80/75/80/80 và `src/common/` ≥ 90/85.
- [x] Không phá 43 spec hiện có: `auth.service.spec.ts`, `me.service.spec.ts`, `refresh-token.repository.spec.ts` được cập nhật cùng bước 7.
- [x] i18n: server chỉ gửi mã (`TOKEN_EXPIRED`...) và `type` + `payload`; không có chuỗi hiển thị nào từ BE → FE dịch theo `i18n.language`.

## Test

### [x] Unit

| File | Nội dung chính | Lệnh |
| --- | --- | --- |
| `src/common/utils/cors.util.spec.ts` | 3 nhánh `resolveCorsOrigin` | `npm test -- src/common/utils/cors.util.spec.ts` |
| `src/modules/notifications/socket/socket-io.adapter.spec.ts` | merge `path`/`cors`, `credentials: true`, `origin` theo env, chặn root namespace | `npm test -- src/modules/notifications/socket` |
| `src/modules/notifications/socket/ws-auth.service.spec.ts` | 8 case `extractToken`, 9 case `authenticate` (bước 4) | như trên |
| `src/modules/notifications/notifications.gateway.spec.ts` | middleware, handleConnection, timer (fake timers), publish, disconnectUser, `@OnEvent`, `onModuleDestroy` (bước 6) | `npm test -- src/modules/notifications/notifications.gateway.spec.ts` |
| `src/modules/notifications/notifications.module.spec.ts` | DI wiring, `NOTIFICATION_PUBLISHER` là cùng instance với gateway | `npm test -- src/modules/notifications/notifications.module.spec.ts` |
| `src/modules/auth/repositories/refresh-token.repository.spec.ts` | `revokeByHash` 3 case | `npm test -- src/modules/auth` |
| `src/modules/auth/auth.service.spec.ts` | `logout` emit / không emit | như trên |
| `src/modules/me/me.service.spec.ts` | `changePassword` emit sau thành công, không emit khi lỗi | `npm test -- src/modules/me` |

Toàn bộ: `npm test` rồi `npm run test:cov` (xem `coverage/dashboard.html`).

### [x] E2E / kiểm tra tay

- `npm run test:e2e -- notifications-socket` (Docker) — 10 case ở bước 8.
- `npm run test:e2e` toàn bộ để chắc e2e phần 04 vẫn xanh với gateway trong `AppModule`.
- Kiểm tra tay 8 kịch bản ở bước 8 với `scripts/socket-smoke.mjs` + Swagger; curl polling ở bước 5 cho handshake không cần Node client.
- Đọc `logs/app.log`: có `connected`, `disconnected reason=...`, `handshake rejected code=...`, `disconnectUser`.

## Tiêu chí hoàn thành

- [x] `npm run lint`, `npm run build`, `npm test` pass; coverage đạt cổng coverage D46 (module `src/modules/notifications/**` ≥ 85/80, global không thấp hơn baseline 60.27/51.25/51/60.19); `npm run test:e2e` pass nếu có Docker.
- [x] Gán assignee bằng user B trong Swagger → tab của user A (script smoke hoặc FE sau phần 06) nhận `notification.new` + `notification.unread-count` dưới 1 giây; mở 2 tab cùng user đều nhận.
- [x] Không cookie/không token → `UNAUTHORIZED`; token hết hạn → `TOKEN_EXPIRED`; user inactive → `USER_INACTIVE`; socket thứ 11 → `TOO_MANY_CONNECTIONS`; kết nối root `/` bị từ chối.
- [x] Token hết hạn giữa phiên (`JWT_ACCESS_EXPIRES_IN=1m` thử nghiệm) → `notification.session TOKEN_EXPIRED` rồi disconnect đúng lúc.
- [x] Logout / đổi mật khẩu → mọi socket của user nhận `notification.session` với reason đúng rồi bị ngắt; refresh token giả không ngắt được ai.
- [x] `NotificationsService` (phần 03) không thay đổi; chỉ đổi provider `NOTIFICATION_PUBLISHER`.
- [x] `.env.example`, Joi, `socket.config.ts`, `ConfigKey` đủ 3 key `SOCKET_*`.
- [x] Contract FE (bước 9) đã ghi vào `docs/api/notifications.md` (nếu 04 xong) và pass `check_api_docs.py`; README mục 2 cập nhật trạng thái; contract change bên dưới đã được xử lý (xem dòng `Đã xử lý` ở mục cuối file).
- [x] Commit trong `BE/` theo conventional commit, ví dụ `feat: socket.io gateway for notifications with cookie auth`, không gộp 4 file dirty sẵn có.

## Rủi ro và ghi chú riêng phần này

- **`cors` không đặt trong decorator `@WebSocketGateway`** như README 4.6 mà trong `SocketIoAdapter` (bước 3), vì decorator được đánh giá trước khi `ConfigModule.forRoot()` nạp `.env`. Đây là chỗ lệch contract có chủ đích; đã ghi ở "Thay đổi contract đề xuất".
- **`IoAdapter` 11.1.20 không có default `cors`/`maxHttpBufferSize`** (đọc nguồn thật, khác với vài phiên bản cũ có `origin: '*'`). Không set `cors` là browser cross-origin fail ngay ở polling. `maxHttpBufferSize` mặc định của socket.io là 1e6.
- **Logout ngắt toàn bộ room `user:{id}`** (mọi thiết bị) trong khi refresh session chỉ bị revoke cho 1 thiết bị và access token stateless vẫn sống ở thiết bị khác. Với cùng browser nhiều tab thì đúng (cookie chung bị clear); với 2 thiết bị thì thiết bị còn lại mất realtime cho tới khi reload/`connect()` dù vẫn đăng nhập. Đủ dùng cho đồ án (demo 1 thiết bị/user); nếu cần chính xác, thêm `accessTokenHash?` vào `UserSessionEndedEvent` và lưu hash token trên `socket.data` để chỉ ngắt socket cùng token — xem câu hỏi mở.
- **Đổi mật khẩu không thu hồi refresh session** (`UsersService.changePassword` chỉ `updatePassword`; `RefreshTokenRepository.revokeAllForUser` chỉ được `resetPassword` gọi). Sau `PASSWORD_CHANGED` FE không reconnect nhưng REST vẫn hoạt động → tab đang đổi mất realtime. Hai cách xử lý (chọn ở phần 06/07 hoặc câu hỏi mở): FE gọi `socket.connect()` lại ngay sau khi đổi mật khẩu thành công; hoặc BE thu hồi session + FE ép đăng nhập lại (cần chuyển `RefreshTokenRepository` ra module dùng chung).
- **Access token 14 ngày (`.env` thật) và không có blacklist** → socket sống theo token; logout/đổi mật khẩu chỉ ngắt nhờ event này, không có cơ chế nào khác. Nếu `JWT_ACCESS_EXPIRES_IN` được rút về 15m như `.env.example`, mỗi tab sẽ ngắt/nối lại mỗi 15 phút (chấp nhận được, FE refetch khi `connect`).
- **Handshake không qua `ThrottlerGuard`** (engine.io đứng trước Express) → kẻ tấn công có thể spam handshake sai token (mỗi lần 1 verify JWT, không query DB khi chữ ký sai). Giới hạn theo user chỉ áp sau auth. Phần 10 cân nhắc rate limit ở proxy hoặc `allowRequest` theo IP.
- **Đếm `fetchSockets` không nguyên tử** và chỉ local → có thể vượt giới hạn 1–2 socket khi reconnect đồng thời; 1 instance nên đủ.
- **`socket.active`/reconnect**: từ chối ở middleware và `disconnect(true)` phía server đều làm client **không** tự reconnect. FE phải tự `connect()` sau refresh; ngược lại lỗi transport tự reconnect vô hạn theo mặc định → FE nên đặt `reconnectionAttempts` hữu hạn để tránh storm khi BE down lâu.
- **`APP_GUARD`/`HttpExceptionFilter` và context ws**: nếu tương lai thêm `@SubscribeMessage`, phải (a) thêm nhánh `context.getType() === 'ws'` vào `JwtAuthGuard`, `ThrottlerGuard` (hoặc bỏ qua) và `HttpExceptionFilter`, (b) hoặc chuyển guard global sang controller-level. Phần này cố tình không có handler nào.
- **e2e phần 04** giờ chạy với gateway trong `AppModule`: `app.init()` gắn socket.io vào http server chưa `listen` — không ảnh hưởng supertest. Nếu 04 muốn tắt hẳn socket, `overrideProvider(NOTIFICATION_PUBLISHER).useClass(NoopNotificationPublisher)`.
- **README 4.8 đánh `dto/notification-response.dto.ts` là phần 04** nhưng port `NotificationPublisher` (phần 03) đã tham chiếu `NotificationResponseDto` → phần 03 thực tế phải tạo file này; gateway import theo đường dẫn phần 03 đã dùng.
- **`docker-compose.yml` đang dirty** → phần env `SOCKET_*` trong `environment` hoãn; `env_file: .env` đã truyền key nên không ảnh hưởng runtime.
- **`cookie@1.x`** là CJS có types (đã xác minh `npm view`), không cài `@types/cookie` (deprecated); `cookie@2` ESM-only không dùng với `module: commonjs`.
- **`@nestjs/websockets@12` peer core ^12** → không nâng lẻ; nếu nâng toàn bộ Nest lên 11.2.6 thì cài `@nestjs/websockets@11.2.6` + `@nestjs/platform-socket.io@11.2.6` (cùng `socket.io 4.8.3`).

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README 4.6 dòng "CORS + path" + D38, decorator chỉ còn `namespace`; (2) nhận → README 4.6 + `SOCKET_AUTH_ERRORS.SERVER_ERROR` + D39; (3) nhận → README 4.8 (adapter, `notifications.module.spec.ts`, `cors.util.ts`, e2e socket, `socket-smoke.mjs`, `create-app.ts`, `main.ts`); (4) nhận → README 4.9 (`socket.io-client` devDependency của BE); (5) nhận → README 4.6 dòng "Logout / đổi mật khẩu" + D40; (6) **hoãn** → README mục 7 "Đã cân nhắc và hoãn" mục 1, không làm trong Phase 1–3.

Các đề xuất dưới đây giữ lại để tra cứu lý do; kết quả xử lý ở dòng trên.

1. README 4.6 dòng "CORS": `cors` và `path` đặt trong `SocketIoAdapter.createIOServer` (`src/modules/notifications/socket/socket-io.adapter.ts`, gắn bằng `app.useWebSocketAdapter` trong `main.ts`) thay vì `@WebSocketGateway({ namespace, cors })`; decorator chỉ còn `{ namespace: SOCKET_NAMESPACE }`. Lý do: thứ tự nạp `.env` (bước 3).
2. README 4.6 "Mã lỗi handshake" + `SOCKET_AUTH_ERRORS`: thêm `SERVER_ERROR = 'SERVER_ERROR'` cho lỗi hạ tầng khi handshake (DB down, thiếu secret) để FE phân biệt "thử lại sau" với `UNAUTHORIZED` ("dừng"). FE (phần 06) xử lý: retry 1 lần sau 5–10 giây hoặc khi focus.
3. README 4.8 file BE: thêm `src/modules/notifications/socket/socket-io.adapter.ts` (+ `.spec.ts`), `src/modules/notifications/notifications.module.spec.ts`, `src/common/utils/cors.util.ts` (+ `.spec.ts`), `test/e2e/notifications-socket.e2e-spec.ts`, `scripts/socket-smoke.mjs` (tùy chọn); `test/e2e/create-app.ts` và `src/main.ts` thuộc danh sách "Sửa" của phần 05.
4. README 4.9: thêm `npm i -D socket.io-client@^4.8.4` cho BE (e2e/smoke).
5. README 4.6 dòng "Logout / đổi mật khẩu": ghi rõ `AuthService.logout` chỉ emit khi `RefreshTokenRepository.revokeByHash` thực sự revoke một session (chữ ký đổi thành `Promise<{ userId: number } | null>`); logout không có cookie refresh → không emit.
6. Tùy chọn (không bắt buộc cho Phase 1): `UserSessionEndedEvent` thêm `accessTokenHash?: string` (sha256 của access token của phiên gọi logout) để `disconnectUser` chỉ ngắt socket cùng token khi có, giữ nguyên hành vi room-wide khi không có (`PASSWORD_CHANGED`). Giải quyết caveat đa thiết bị.

## Progress Summary

- **Tasks Completed:** 9/9
- **Status:** Done (13/10/2026)
- **Verification:** `@nestjs/websockets@11.1.20`, `@nestjs/platform-socket.io@11.1.20`, `socket.io@4.8.4`, `cookie@1.1.1`, devDep `socket.io-client@4.8.4` đã cài; `npm run build` pass; `npm test` 61 suite / 864 test pass (mới: `cors.util.spec.ts`, `socket-io.adapter.spec.ts`, `ws-auth.service.spec.ts`, `notifications.gateway.spec.ts`; sửa `notifications.module.spec.ts` assert `NOTIFICATION_PUBLISHER` là cùng instance gateway, `refresh-token.repository.spec.ts`, `auth.service.spec.ts`, `me.service.spec.ts`); coverage `src/modules/notifications` 98.5/96.22/94.5/98.43, `socket/` 100%, `src/common/utils` 100/92.85, global 63.49/52.94/55.38/63.38. `npm run test:e2e` 2 suite / 32 test pass, exit 0 (`notifications-socket.e2e-spec.ts` 9 case: cookie, không token → UNAUTHORIZED, hết hạn → TOKEN_EXPIRED, `auth.token` fallback, inactive → USER_INACTIVE, `notification.new` đúng DTO, `unread-count` tới 2 tab cùng user và không tới user khác, `disconnectUser` → session rồi `io server disconnect`, root `/` → UNAUTHORIZED và `/foo` → `Invalid namespace`). Kiểm tra tay trên `node dist/main.js` + DB dev: log `Namespace /notifications ready, maxSocketsPerUser=10`; handshake polling bằng curl không cookie → `44/notifications,{"message":"UNAUTHORIZED"}`, có cookie → `40/notifications,{"sid":...}`; `scripts/socket-smoke.mjs` 2 tab admin: member sửa card → cả 2 tab nhận `new CARD_UPDATED` + `unread 3`; admin `PATCH :id/read` → cả 2 tab `unread 2`; `DELETE /auth/logout` → cả 2 tab `session LOGGED_OUT` rồi `disconnect io server disconnect`; log server có `connected`/`disconnected`/`handshake rejected code=UNAUTHORIZED`/`disconnectUser userId=1 reason=LOGGED_OUT`. `check_api_docs.py` → OK sau khi thêm mục `## WebSocket /notifications` vào `docs/api/notifications.md`. Dữ liệu dev đã trả về như cũ.
- **Ghi chú:** (1) `AuthService.logout` và `MeService.changePassword` emit qua `emitNotificationEvent` (helper phần 02, D36) thay vì gọi thẳng `eventEmitter.emit` như plan viết — cùng hành vi, giữ quy tắc "module nghiệp vụ chỉ gọi helper". (2) `test/jest-e2e.json` thêm `maxWorkers: 1`: hai suite e2e dùng chung 1 container và `TRUNCATE` trong `beforeAll` nên chạy song song sẽ đụng nhau (unique email). (3) `scripts/socket-smoke.mjs` đã thêm vào repo để phần 11 dùng lại. (4) `docker-compose.yml` không sửa (env `SOCKET_*` có default Joi, `env_file: .env` truyền key).
