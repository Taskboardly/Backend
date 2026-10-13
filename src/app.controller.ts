import { Controller, Get } from '@nestjs/common';
import {
  ApiInternalServerErrorResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { NotificationMetricsDto } from '@modules/notifications/dto/notification-metrics.dto';
import {
  NotificationMetrics,
  NotificationMetricsService,
} from '@modules/notifications/notification-metrics.service';
import { Public } from '@common/decorators/public.decorator';
import { ApiErrorResponseDto } from '@common/dto/response.dto';

class ApiInfoResponseDto {
  @ApiProperty({ example: 'ok' })
  status: 'ok';
}

class ApiStatusResponseDto {
  @ApiProperty({ example: 'APIs V1 are ready to use.' })
  message: string;

  /** Phần 10: null khi metric lỗi (status không bao giờ 500 vì metric). */
  @ApiPropertyOptional({ type: NotificationMetricsDto, nullable: true })
  notifications: NotificationMetricsDto | null;
}

type ApiInfo = {
  status: 'ok';
};

@ApiTags('status')
@Controller()
export class AppController {
  constructor(
    private readonly notificationMetrics: NotificationMetricsService,
  ) {}

  @ApiOperation({
    summary: 'API info',
    description: 'Return a minimal API reachability payload.',
  })
  @ApiOkResponse({
    description: 'API process is reachable.',
    type: ApiInfoResponseDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'API process has an unexpected error.',
    type: ApiErrorResponseDto,
  })
  @Public()
  @Get()
  getInfo(): ApiInfo {
    return {
      status: 'ok',
    };
  }

  @ApiOperation({
    summary: 'API status',
    description: 'Smoke-test endpoint for FE/dev tooling.',
  })
  @ApiOkResponse({
    description: 'API v1 process is reachable.',
    type: ApiStatusResponseDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'API process has an unexpected error.',
    type: ApiErrorResponseDto,
  })
  @Public()
  @Get('status')
  async getStatus(): Promise<ApiStatusResponseDto> {
    let notifications: NotificationMetrics | null = null;
    try {
      notifications = await this.notificationMetrics.collect();
    } catch {
      notifications = null;
    }
    return { message: 'APIs V1 are ready to use.', notifications };
  }
}
