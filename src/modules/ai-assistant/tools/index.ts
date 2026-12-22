import { LlmTool } from '../llm/llm-provider.interface';
import { AiToolContext } from './tool-context';
import {
  createGetCardTool,
  createGetStatisticsTool,
  createSearchCardsTool,
} from './read-tools';
import {
  createProposeCreateCardTool,
  createProposeCreateCardsTool,
  createProposeDeleteCardTool,
  createProposeUpdateCardTool,
  createProposeUpdateCardsTool,
} from './propose-tools';
import { createSetUiLanguageTool } from './ui-tools';
import { createAnalyzeRisksTool, createGetActivityTool } from './insight-tools';
import {
  createFindSimilarCardsTool,
  createReadAttachmentTool,
} from './content-tools';

/**
 * Tool đọc luôn có; tool đề xuất ghi chỉ đăng ký khi user là contributor,
 * tool đề xuất xoá chỉ cho ADMIN / PM (defence in depth — ngoài việc system
 * prompt nói rõ quyền).
 */
export const buildTools = (ctx: AiToolContext): LlmTool[] => {
  const tools: LlmTool[] = [
    createSearchCardsTool(ctx),
    createGetCardTool(ctx),
    createGetStatisticsTool(ctx),
    createGetActivityTool(ctx),
    createAnalyzeRisksTool(ctx),
    createFindSimilarCardsTool(ctx),
    createReadAttachmentTool(ctx),
    createSetUiLanguageTool(),
  ];

  if (ctx.canWrite) {
    tools.push(
      createProposeCreateCardTool(ctx),
      createProposeUpdateCardTool(ctx),
      createProposeCreateCardsTool(ctx),
      createProposeUpdateCardsTool(ctx),
    );
  }
  if (ctx.canDelete) {
    tools.push(createProposeDeleteCardTool(ctx));
  }

  return tools;
};

export { AiToolContext, ToolInputError } from './tool-context';
