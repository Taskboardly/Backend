import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { ApiItemResponse } from '@common/decorators/api-response.decorator';
import { ApiErrorResponseDto } from '@common/dto/response.dto';
import { JwtPayload } from '@/types/jwt-payload.type';
import { AiSuggestService } from './ai-suggest.service';
import {
  SimilarCardsRequestDto,
  SimilarCardsResponseDto,
  SuggestCardRequestDto,
  SuggestCardResponseDto,
} from './dto/ai-suggest.dto';

@ApiTags('ai')
@ApiBearerAuth('bearer')
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@ApiForbiddenResponse({ type: ApiErrorResponseDto })
@Controller('ai')
export class AiSuggestController {
  constructor(private readonly suggestService: AiSuggestService) {}

  @ApiOperation({
    summary: 'Find cards that may duplicate a card being written',
    description:
      'Embedding similarity when configured, otherwise keyword (TF-IDF) match. No LLM call, no AI quota.',
  })
  @ApiItemResponse(SimilarCardsResponseDto)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('similar-cards')
  similarCards(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SimilarCardsRequestDto,
  ) {
    return this.suggestService.similarCards(user, dto);
  }

  @ApiOperation({
    summary:
      'Suggest fields for a new card (description, type, priority, assignee, estimate)',
    description:
      'One structured call on the light model (retried once on the main model if it returns no field), grounded on the board: members and workload, and similar past cards. ' +
      'Returns suggestions only; the form applies them. 502 AI_UNAVAILABLE when no field can be suggested. Counts toward the daily AI quota. Contributors only.',
  })
  @ApiItemResponse(SuggestCardResponseDto)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('suggest-card')
  suggestCard(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SuggestCardRequestDto,
  ) {
    return this.suggestService.suggestCard(user, dto);
  }
}
