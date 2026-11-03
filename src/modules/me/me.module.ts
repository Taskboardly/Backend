import { Module } from '@nestjs/common';
import { StorageModule } from '@shared/storage/storage.module';
import { UsersModule } from '@modules/users/users.module';
import { RefreshTokenRepository } from '@modules/auth/repositories/refresh-token.repository';
import { MeController } from './me.controller';
import { MeService } from './me.service';

@Module({
  imports: [UsersModule, StorageModule],
  controllers: [MeController],
  // RefreshTokenRepository chỉ cần PrismaService: đổi mật khẩu thu hồi các phiên khác.
  providers: [MeService, RefreshTokenRepository],
})
export class MeModule {}
