import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiInternalServerErrorResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Response } from 'express';
import { Public } from '@common/decorators/public.decorator';
import { ApiErrorResponseDto } from '@common/dto/response.dto';
import { HealthService, HealthStatus } from './health.service';

class HealthServicesResponseDto {
  @ApiProperty({ enum: ['up', 'down'], example: 'up' })
  postgres: 'up' | 'down';

  @ApiProperty({ enum: ['up', 'down'], example: 'up' })
  redis: 'up' | 'down';
}

class HealthResponseDto {
  @ApiProperty({ enum: ['ok', 'error'], example: 'ok' })
  status: 'ok' | 'error';

  @ApiProperty({ example: '2026-05-31T00:00:00.000Z' })
  timestamp: string;

  @ApiProperty({ example: 123.45 })
  uptime: number;

  @ApiProperty({ type: HealthServicesResponseDto })
  services: HealthServicesResponseDto;
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @ApiOperation({
    summary: 'Health check',
    description:
      'Return API health and dependency status for Postgres/Redis. ' +
      'Responds 503 when any dependency is down so load balancers and deploy ' +
      'health checks (curl -f) treat it as a failure.',
  })
  @ApiOkResponse({
    description: 'All dependencies are up.',
    type: HealthResponseDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'Postgres or Redis is down; body still carries the status.',
    type: HealthResponseDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Health check failed unexpectedly.',
    type: ApiErrorResponseDto,
  })
  @Public()
  @Get()
  async check(
    @Res({ passthrough: true }) response: Response,
  ): Promise<HealthStatus> {
    const health = await this.healthService.check();
    // passthrough: chỉ đổi status code, body vẫn đi qua ResponseInterceptor ({ item }).
    if (health.status !== 'ok') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return health;
  }
}
