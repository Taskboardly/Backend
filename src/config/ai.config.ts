import { registerAs } from '@nestjs/config';

const firstNonEmpty = (
  ...values: Array<string | undefined>
): string | undefined => values.map((value) => value?.trim()).find(Boolean);

export const aiConfig = registerAs('ai', () => ({
  provider: process.env.AI_PROVIDER ?? 'claude',
  anthropicApiKey: firstNonEmpty(process.env.ANTHROPIC_API_KEY),
  // Chỉ cần khi API key là key cấp tổ chức (không gắn workspace).
  anthropicWorkspaceId: firstNonEmpty(process.env.ANTHROPIC_WORKSPACE_ID),
  model: process.env.AI_MODEL ?? 'claude-opus-5-5',
  modelLight: process.env.AI_MODEL_LIGHT ?? 'claude-haiku-4-5',
  maxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS ?? 8000),
  // Số lượt /ai/chat mỗi user mỗi ngày (UTC); 0 = không giới hạn. Xem AiQuotaService.
  dailyRequestLimit: Number(process.env.AI_DAILY_REQUEST_LIMIT ?? 200),
}));
