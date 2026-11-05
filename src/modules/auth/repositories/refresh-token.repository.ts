import { Injectable } from '@nestjs/common';
import { RefreshTokenSession } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';

type CreateRefreshTokenSessionInput = {
  userId: number;
  tokenHash: string;
  expiresAt: Date;
};

@Injectable()
export class RefreshTokenRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateRefreshTokenSessionInput): Promise<void> {
    await this.prisma.refreshTokenSession.create({
      data: input,
    });
  }

  findActiveByHash(
    userId: number,
    tokenHash: string,
  ): Promise<RefreshTokenSession | null> {
    return this.prisma.refreshTokenSession.findFirst({
      where: {
        userId,
        tokenHash,
        revokedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
    });
  }

  /** Session theo hash bất kể trạng thái — để phân biệt "đã xoay" với "đã logout / không tồn tại". */
  findByHash(
    userId: number,
    tokenHash: string,
  ): Promise<RefreshTokenSession | null> {
    return this.prisma.refreshTokenSession.findFirst({
      where: { userId, tokenHash },
    });
  }

  /**
   * Xoay token có điều kiện: chỉ revoke + tạo session mới khi session cũ CÒN
   * sống. Hai request refresh song song cùng cookie → chỉ một request xoay
   * được (trả true), request kia nhận false để AuthService xử lý theo khoảng
   * ân hạn thay vì cấp thêm một cặp token nữa.
   */
  async rotate(input: {
    sessionId: number;
    userId: number;
    newTokenHash: string;
    newExpiresAt: Date;
  }): Promise<boolean> {
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.refreshTokenSession.updateMany({
        where: { id: input.sessionId, revokedAt: null },
        data: {
          revokedAt: now,
          replacedByTokenHash: input.newTokenHash,
        },
      });

      if (count === 0) {
        return false;
      }

      await tx.refreshTokenSession.create({
        data: {
          userId: input.userId,
          tokenHash: input.newTokenHash,
          expiresAt: input.newExpiresAt,
        },
      });

      return true;
    });
  }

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

  /**
   * Thu hồi mọi session còn sống của user. `exceptTokenHash` giữ lại đúng một
   * session (phiên đang dùng khi đổi mật khẩu) để người đổi không bị đăng xuất.
   */
  async revokeAllForUser(
    userId: number,
    options: { exceptTokenHash?: string } = {},
  ): Promise<void> {
    await this.prisma.refreshTokenSession.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(options.exceptTokenHash
          ? { tokenHash: { not: options.exceptTokenHash } }
          : {}),
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }
}
