import { LlmTool, LlmToolResult } from '../llm/llm-provider.interface';
import { AiUiLanguage } from '../ai-stream-event';
import { ToolInputError, asRecord } from './tool-context';

export const UI_LANGUAGES: readonly AiUiLanguage[] = ['vi', 'en'];

const LANGUAGE_NAMES: Record<AiUiLanguage, string> = {
  vi: 'Tiếng Việt',
  en: 'English',
};

const parseLanguage = (value: unknown): AiUiLanguage => {
  if (typeof value !== 'string') {
    throw new ToolInputError('"language" is required ("vi" or "en").');
  }
  const normalized = value.trim().toLowerCase();
  if (!UI_LANGUAGES.includes(normalized as AiUiLanguage)) {
    throw new ToolInputError('"language" must be "vi" or "en".');
  }
  return normalized as AiUiLanguage;
};

/**
 * Tool "phía client": BE không làm gì, chỉ phát event `ui_action` để FE tự
 * đổi ngôn ngữ giao diện (i18n + ?lang= trên URL).
 */
export const createSetUiLanguageTool = (): LlmTool => ({
  name: 'set_ui_language',
  label: 'Đổi ngôn ngữ giao diện',
  description:
    'Switch the language of the app user interface (menus, buttons, labels) ' +
    'between Vietnamese ("vi") and English ("en"). Use when the user asks to ' +
    'change the website / interface language. It does not affect the language ' +
    'you reply in.',
  inputSchema: {
    type: 'object',
    properties: {
      language: {
        type: 'string',
        enum: [...UI_LANGUAGES],
        description: '"vi" for Vietnamese, "en" for English.',
      },
    },
    required: ['language'],
    additionalProperties: false,
  },
  run(input: unknown): Promise<LlmToolResult> {
    const language = parseLanguage(asRecord(input).language);
    return Promise.resolve({
      content: JSON.stringify({
        status: 'applied',
        language,
        note: 'The interface language has been switched on the client. Confirm briefly to the user.',
      }),
      summary: LANGUAGE_NAMES[language],
      events: [{ type: 'ui_action', action: 'set_language', language }],
    });
  },
});
