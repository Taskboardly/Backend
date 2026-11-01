import { Module } from '@nestjs/common';
import { StorageModule } from '@shared/storage/storage.module';
import { UsersRepository } from './repositories/users.repository';
import { UsersService } from './users.service';

@Module({
  imports: [StorageModule],
  providers: [UsersService, UsersRepository],
  exports: [UsersService],
})
export class UsersModule {}
