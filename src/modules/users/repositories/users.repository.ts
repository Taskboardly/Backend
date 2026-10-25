import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PaginatedResponse } from '@common/dto/response.dto';
import { PrismaService } from '@database/prisma/prisma.service';
import { BasePrismaRepository } from '@database/prisma/repositories';
import { toPaginatedResponse } from '@common/utils/pagination.util';
import { buildUserCode } from '@common/utils/user-code.util';
import { UserEntity } from '../entities/user.entity';

type FindPaginatedUsersParams = {
  page: number;
  limit: number;
  sortBy: keyof Pick<
    UserEntity,
    'createdAt' | 'updatedAt' | 'email' | 'displayName'
  >;
  sortOrder: 'asc' | 'desc';
};

type CreateUserData = {
  email: string;
  displayName?: string;
  /** Null với tài khoản tạo bằng Google (chưa có mật khẩu). */
  password: string | null;
  phone?: string;
  avatar?: string | null;
  googleId?: string | null;
  verifyToken: string;
};

type LinkGoogleAccountData = {
  googleId: string;
  /** Chỉ dùng khi user chưa có avatar. */
  avatar?: string | null;
  /**
   * Tài khoản chưa xác minh có thể do người khác đăng ký trước bằng email này.
   * Google đã xác minh email nên người đang đăng nhập mới là chủ: bỏ mật khẩu cũ
   * và cấp verifyToken mới để link trong mail cũ vô hiệu.
   */
  resetCredentials?: { verifyToken: string };
};

type UpdateUserData = Partial<
  Pick<UserEntity, 'displayName' | 'phone' | 'isActive'>
>;

type UpdateProfileData = Partial<
  Pick<UserEntity, 'displayName' | 'avatar' | 'phone'>
>;

const ACTIVE_FILTER: Prisma.UserWhereInput = {
  isActive: true,
  deletedAt: null,
};

const omitUndefined = <T extends Record<string, unknown>>(
  data: T,
): Partial<T> =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  ) as Partial<T>;

@Injectable()
export class UsersRepository extends BasePrismaRepository<
  PrismaService['user']
> {
  constructor(private readonly prisma: PrismaService) {
    super(prisma.user);
  }

  async findPaginatedUsers(
    params: FindPaginatedUsersParams,
  ): Promise<PaginatedResponse<UserEntity>> {
    const result = await this.paginate({
      page: params.page,
      limit: params.limit,
      args: {
        where: ACTIVE_FILTER,
        orderBy: { [params.sortBy]: params.sortOrder },
      },
    });

    return toPaginatedResponse(
      result.items.map((user) => this.toEntity(user)),
      result.total,
    );
  }

  async findById(id: number): Promise<UserEntity | null> {
    const user = await this.delegate.findUnique({ where: { id } });
    return user ? this.toEntity(user) : null;
  }

  async findActiveById(id: number): Promise<UserEntity | null> {
    const user = await this.delegate.findFirst({
      where: { id, ...ACTIVE_FILTER },
    });
    return user ? this.toEntity(user) : null;
  }

  async findByEmail(email: string): Promise<UserEntity | null> {
    const user = await this.delegate.findUnique({ where: { email } });
    return user ? this.toEntity(user) : null;
  }

  async findByGoogleId(googleId: string): Promise<UserEntity | null> {
    const user = await this.delegate.findUnique({ where: { googleId } });
    return user ? this.toEntity(user) : null;
  }

  async verifyAccount(id: number, token: string): Promise<UserEntity | null> {
    const existing = await this.delegate.findFirst({
      where: { id, verifyToken: token },
    });

    if (!existing) {
      return null;
    }

    const user = await this.delegate.update({
      where: { id },
      data: { isActive: true, verifyToken: null },
    });

    return this.toEntity(user);
  }

  async createUser(data: CreateUserData): Promise<UserEntity> {
    const defaultDisplayName = data.email.split('@')[0];
    const displayName = data.displayName?.trim() || defaultDisplayName;

    // `userCode` sinh từ `id` nên chỉ biết được sau khi insert. Bọc create +
    // update trong một transaction để không bao giờ để lại user thiếu mã.
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: data.email,
          displayName,
          avatar: data.avatar ?? null,
          password: data.password,
          phone: data.phone ?? null,
          googleId: data.googleId ?? null,
          verifyToken: data.verifyToken,
          isActive: false,
        },
      });

      return tx.user.update({
        where: { id: created.id },
        data: { userCode: buildUserCode(created.id) },
      });
    });

    return this.toEntity(user);
  }

  async updateUser(
    id: number,
    data: UpdateUserData,
  ): Promise<UserEntity | null> {
    const existing = await this.delegate.findFirst({
      where: { id, ...ACTIVE_FILTER },
    });

    if (!existing) {
      return null;
    }

    const cleanData = omitUndefined(data);

    const user = await this.delegate.update({
      where: { id },
      data: cleanData,
    });

    return this.toEntity(user);
  }

  async updateProfile(
    id: number,
    data: UpdateProfileData,
  ): Promise<UserEntity | null> {
    const existing = await this.delegate.findFirst({
      where: { id, ...ACTIVE_FILTER },
    });

    if (!existing) {
      return null;
    }

    const user = await this.delegate.update({
      where: { id },
      data: omitUndefined(data),
    });

    return this.toEntity(user);
  }

  /**
   * Gắn Google ID vào user đã có (đăng ký bằng email trước đó). Không lọc
   * ACTIVE_FILTER: user chưa xác minh email vẫn được liên kết, chỉ bỏ qua user đã xóa.
   */
  async linkGoogleAccount(
    id: number,
    data: LinkGoogleAccountData,
  ): Promise<UserEntity | null> {
    const existing = await this.delegate.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existing) {
      return null;
    }

    const user = await this.delegate.update({
      where: { id },
      data: {
        googleId: data.googleId,
        ...(existing.avatar === null && data.avatar
          ? { avatar: data.avatar }
          : {}),
        ...(data.resetCredentials
          ? { password: null, verifyToken: data.resetCredentials.verifyToken }
          : {}),
      },
    });

    return this.toEntity(user);
  }

  async updatePassword(id: number, hashedPassword: string): Promise<void> {
    await this.delegate.update({
      where: { id },
      data: { password: hashedPassword },
    });
  }

  async setResetPasswordToken(
    id: number,
    token: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.delegate.update({
      where: { id },
      data: {
        resetPasswordToken: token,
        resetPasswordExpiresAt: expiresAt,
      },
    });
  }

  async resetPassword(id: number, hashedPassword: string): Promise<void> {
    await this.delegate.update({
      where: { id },
      data: {
        password: hashedPassword,
        resetPasswordToken: null,
        resetPasswordExpiresAt: null,
      },
    });
  }

  async softDelete(id: number): Promise<UserEntity | null> {
    const existing = await this.delegate.findFirst({
      where: { id, ...ACTIVE_FILTER },
    });

    if (!existing) {
      return null;
    }

    const user = await this.delegate.update({
      where: { id },
      data: { isActive: false, deletedAt: new Date() },
    });

    return this.toEntity(user);
  }

  private toEntity(user: Prisma.UserGetPayload<object>): UserEntity {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatar: user.avatar,
      userCode: user.userCode,
      password: user.password,
      phone: user.phone,
      googleId: user.googleId,
      verifyToken: user.verifyToken,
      resetPasswordToken: user.resetPasswordToken,
      resetPasswordExpiresAt: user.resetPasswordExpiresAt,
      isActive: user.isActive,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      deletedAt: user.deletedAt,
    };
  }
}
