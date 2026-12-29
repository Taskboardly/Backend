import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile as UploadedFileParam,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import {
  ApiItemResponse,
  ApiListResponse,
} from '@common/decorators/api-response.decorator';
import { ApiErrorResponseDto } from '@common/dto/response.dto';
import { JwtPayload } from '@/types/jwt-payload.type';
import { BoardAccessService } from '@modules/boards/board-access.service';
import {
  ApiSingleFileUploadDocs,
  UploadedFile,
  UseSingleFileUpload,
  createUploadedFilePipe,
} from '@common/upload';
import {
  AiChatRequestDto,
  AiReadFileDto,
  AiReadFileResponseDto,
} from './dto/ai-chat.dto';
import { CHAT_FILE_UPLOAD_OPTIONS, readChatFile } from './chat-files';
import {
  AiConversationDetailDto,
  AiConversationSummaryDto,
  DeleteAiConversationResponseDto,
  ListAiConversationsQueryDto,
  UpdateAiProposalDto,
} from './dto/ai-conversation.dto';
import { AiChatService } from './ai-chat.service';
import { AiConversationsService } from './ai-conversations.service';

@ApiTags('ai')
@ApiBearerAuth('bearer')
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@Controller('ai')
export class AiChatController {
  constructor(
    private readonly aiChatService: AiChatService,
    private readonly conversations: AiConversationsService,
    private readonly boardAccessService: BoardAccessService,
  ) {}

  @ApiOperation({
    summary: 'Chat with the board AI assistant (SSE)',
    description:
      'Streams Server-Sent Events: `conversation`, `token`, `tool_start`, `tool_result`, ' +
      '`cards`, `proposal`, `done`, `error`. Each event is `event: <type>` + `data: <json>`. ' +
      'Omit `conversationId` to start a new conversation (its id arrives in the `conversation` event). ' +
      'Write actions are only *proposed*; the client applies them through the regular REST endpoints.',
  })
  @ApiBody({ type: AiChatRequestDto })
  @ApiProduces('text/event-stream')
  @ApiResponse({ status: 200, description: 'SSE stream.' })
  @ApiForbiddenResponse({
    description: 'Current user is not a member of the board.',
    type: ApiErrorResponseDto,
  })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('chat')
  async chat(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AiChatRequestDto,
    @Res() res: Response,
  ): Promise<void> {
    // Quyền/ngữ cảnh kiểm tra trước, lỗi trả JSON chuẩn qua HttpExceptionFilter.
    const session = await this.aiChatService.prepare(user, dto);

    // Không await: stream có thể dài hơn TimeoutInterceptor (30s). Service tự
    // bắt mọi lỗi và đóng response.
    void this.aiChatService.stream(session, res);
  }

  @ApiOperation({
    summary: 'Read the text of a file dropped into the AI chat',
    description:
      'PDF, .docx, txt, csv, md up to 5 MB. The file is not stored: send the returned `text` ' +
      'back in `files` of `POST /ai/chat`.',
  })
  @ApiSingleFileUploadDocs({
    ...CHAT_FILE_UPLOAD_OPTIONS,
    bodyType: AiReadFileDto,
  })
  @ApiItemResponse(AiReadFileResponseDto)
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseSingleFileUpload(CHAT_FILE_UPLOAD_OPTIONS)
  @Post('files')
  async readFile(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AiReadFileDto,
    @UploadedFileParam(createUploadedFilePipe(CHAT_FILE_UPLOAD_OPTIONS))
    file: UploadedFile,
  ): Promise<AiReadFileResponseDto> {
    await this.boardAccessService.ensureMember(dto.boardId, user.userId);
    return readChatFile(file);
  }

  @ApiOperation({
    summary: 'List my AI conversations on a board',
    description: 'Newest first. Conversations are private to the current user.',
  })
  @ApiListResponse(AiConversationSummaryDto)
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @Get('conversations')
  async list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListAiConversationsQueryDto,
  ) {
    await this.boardAccessService.ensureMember(query.boardId, user.userId);
    return this.conversations.list(user.userId, query.boardId);
  }

  @ApiOperation({ summary: 'Get one AI conversation with its messages' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiItemResponse(AiConversationDetailDto)
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @Get('conversations/:id')
  detail(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.conversations.getDetail(id, user.userId);
  }

  @ApiOperation({ summary: 'Delete an AI conversation (soft delete)' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiItemResponse(DeleteAiConversationResponseDto)
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @Delete('conversations/:id')
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.conversations.softDelete(id, user.userId);
  }

  @ApiOperation({
    summary: 'Record what the user did with an AI proposal',
    description:
      'Called by the client after it applied / cancelled a proposal through the REST API, ' +
      'so reloading the conversation does not show the Apply button again.',
  })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiParam({ name: 'proposalId', type: String, example: 'p_1a2b3c4d5e' })
  @ApiBody({ type: UpdateAiProposalDto })
  @ApiResponse({ status: 200, description: 'Updated proposal state.' })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @Patch('conversations/:id/proposals/:proposalId')
  patchProposal(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
    @Param('proposalId') proposalId: string,
    @Body() dto: UpdateAiProposalDto,
  ) {
    return this.conversations.patchProposal(
      id,
      user.userId,
      proposalId.slice(0, 40),
      dto,
    );
  }
}
