import { registerAs } from '@nestjs/config';

const firstNonEmpty = (
  ...values: Array<string | undefined>
): string | undefined => values.map((value) => value?.trim()).find(Boolean);

export const aiConfig = registerAs('ai', () => ({
  provider: process.env.AI_PROVIDER ?? 'claude',
  anthropicApiKey: firstNonEmpty(process.env.ANTHROPIC_API_KEY),
  model: process.env.AI_MODEL ?? 'claude-opus-5-5',
  modelLight: process.env.AI_MODEL_LIGHT ?? 'claude-haiku-5-5',
  maxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS ?? 8000),
}));
