import { registerAs } from '@nestjs/config';

const firstNonEmpty = (
  ...values: Array<string | undefined>
): string | undefined => values.map((value) => value?.trim()).find(Boolean);

export type AiProviderName = 'claude' | 'gemini' | 'openai-compatible';

/** Endpoint chuẩn OpenAI của Gemini (key lấy ở aistudio.google.com). */
export const GEMINI_OPENAI_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/openai';

const DEFAULT_MODELS: Record<AiProviderName, string> = {
  claude: 'claude-opus-5-5',
  gemini: 'gemini-2.5-flash',
  'openai-compatible': '',
};

export const aiConfig = registerAs('ai', () => {
  const provider = (firstNonEmpty(process.env.AI_PROVIDER) ??
    'claude') as AiProviderName;
  return {
    provider,
    anthropicApiKey: firstNonEmpty(process.env.ANTHROPIC_API_KEY),
    // Chỉ cần khi API key là key cấp tổ chức (không gắn workspace).
    anthropicWorkspaceId: firstNonEmpty(process.env.ANTHROPIC_WORKSPACE_ID),
    // Dùng cho provider gemini / openai-compatible.
    apiKey: firstNonEmpty(process.env.AI_API_KEY),
    baseUrl: firstNonEmpty(
      process.env.AI_BASE_URL,
      provider === 'gemini' ? GEMINI_OPENAI_BASE_URL : undefined,
    ),
    model: firstNonEmpty(process.env.AI_MODEL) ?? DEFAULT_MODELS[provider],
    modelLight: process.env.AI_MODEL_LIGHT ?? 'claude-haiku-4-5',
    maxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS ?? 8000),
    // Số lượt /ai/chat mỗi user mỗi ngày (UTC); 0 = không giới hạn. Xem AiQuotaService.
    dailyRequestLimit: Number(process.env.AI_DAILY_REQUEST_LIMIT ?? 200),
  };
});
