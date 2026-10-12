import { LlmTool } from '../llm/llm-provider.interface';
import { AiToolContext } from './tool-context';
import {
  createGetCardTool,
  createGetStatisticsTool,
  createSearchCardsTool,
} from './read-tools';
import {
  createProposeCreateCardTool,
  createProposeDeleteCardTool,
  createProposeUpdateCardTool,
} from './propose-tools';

/**
 * Tool đọc luôn có; tool đề xuất ghi chỉ đăng ký khi user là contributor
 * (defence in depth — ngoài việc system prompt nói rõ quyền).
 */
export const buildTools = (ctx: AiToolContext): LlmTool[] => {
  const tools: LlmTool[] = [
    createSearchCardsTool(ctx),
    createGetCardTool(ctx),
    createGetStatisticsTool(ctx),
  ];

  if (ctx.canWrite) {
    tools.push(
      createProposeCreateCardTool(ctx),
      createProposeUpdateCardTool(ctx),
      createProposeDeleteCardTool(ctx),
    );
  }

  return tools;
};

export { AiToolContext, ToolInputError } from './tool-context';
