import { Module } from '@nestjs/common';
import { BoardsModule } from '@modules/boards/boards.module';
import { AiChatController } from './ai-chat.controller';
import { AiChatService } from './ai-chat.service';
import { AiConversationsService } from './ai-conversations.service';
import { AiBoardContextService } from './board-context.service';
import { AiQuotaService } from './ai-quota.service';
import { ClaudeProvider } from './llm/claude.provider';
import { LlmProvider } from './llm/llm-provider.interface';
import { RedisModule } from '@shared/redis/redis.module';
import { StorageModule } from '@shared/storage/storage.module';

/**
 * Agent chạy ở BE. `LlmProvider` là adapter: hiện chỉ có ClaudeProvider,
 * muốn thêm provider khác thì viết class mới và đổi `useClass` theo env.
 */
@Module({
  imports: [BoardsModule, StorageModule, RedisModule],
  controllers: [AiChatController],
  providers: [
    AiChatService,
    AiConversationsService,
    AiBoardContextService,
    AiQuotaService,
    { provide: LlmProvider, useClass: ClaudeProvider },
  ],
})
export class AiAssistantModule {}
