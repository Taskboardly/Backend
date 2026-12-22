import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConfigKey } from '@common/enums/config-key.enum';
import { BoardsModule } from '@modules/boards/boards.module';
import { AiChatController } from './ai-chat.controller';
import { AiChatService } from './ai-chat.service';
import { AiSuggestController } from './ai-suggest.controller';
import { AiSuggestService } from './ai-suggest.service';
import { AiConversationsService } from './ai-conversations.service';
import { AiBoardContextService } from './board-context.service';
import { AiQuotaService } from './ai-quota.service';
import { EmbeddingClient } from './similarity/embedding.client';
import { CardSimilarityService } from './similarity/card-similarity.service';
import { ClaudeProvider } from './llm/claude.provider';
import { LlmProvider } from './llm/llm-provider.interface';
import { OpenAiCompatibleProvider } from './llm/openai-compatible.provider';
import { RedisModule } from '@shared/redis/redis.module';
import { StorageModule } from '@shared/storage/storage.module';

/**
 * Agent chạy ở BE. `LlmProvider` là adapter, chọn theo `AI_PROVIDER`:
 * `claude` → ClaudeProvider (SDK Anthropic); `gemini` / `openai-compatible`
 * → OpenAiCompatibleProvider (API chuẩn OpenAI Chat Completions).
 */
@Module({
  imports: [BoardsModule, StorageModule, RedisModule],
  controllers: [AiChatController, AiSuggestController],
  providers: [
    AiChatService,
    AiSuggestService,
    AiConversationsService,
    AiBoardContextService,
    AiQuotaService,
    EmbeddingClient,
    CardSimilarityService,
    {
      provide: LlmProvider,
      inject: [ConfigService],
      useFactory: (config: ConfigService): LlmProvider =>
        config.get<string>(ConfigKey.AI_PROVIDER) === 'claude'
          ? new ClaudeProvider(config)
          : new OpenAiCompatibleProvider(config),
    },
  ],
})
export class AiAssistantModule {}
