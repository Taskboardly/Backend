import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { JwtPayload } from '@/types/jwt-payload.type';
import {
  ApiDeleteNotificationDocs,
  ApiListNotificationsDocs,
  ApiMarkAllNotificationsReadDocs,
  ApiMarkNotificationReadDocs,
  ApiNotificationsControllerDocs,
  ApiUnreadCountDocs,
} from './decorators/notifications-swagger.decorator';
import {
  ListNotificationsQueryDto,
  MarkAllReadDto,
} from './dto/notification.dto';
import { NotificationsService } from './notifications.service';

/** JwtAuthGuard global bảo vệ mọi route; userId luôn lấy từ token, không từ client (D15). */
@ApiNotificationsControllerDocs()
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @ApiListNotificationsDocs()
  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListNotificationsQueryDto,
  ) {
    return this.notificationsService.list(user.userId, query);
  }

  @ApiUnreadCountDocs()
  @Get('unread-count')
  unreadCount(@CurrentUser() user: JwtPayload) {
    return this.notificationsService.unreadCount(user.userId);
  }

  @ApiMarkNotificationReadDocs()
  @Patch(':id/read')
  markRead(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.notificationsService.markRead(user.userId, id);
  }

  @ApiMarkAllNotificationsReadDocs()
  @HttpCode(HttpStatus.OK)
  @Post('read-all')
  markAllRead(@CurrentUser() user: JwtPayload, @Body() dto: MarkAllReadDto) {
    return this.notificationsService.markAllRead(user.userId, dto.boardId);
  }

  @ApiDeleteNotificationDocs()
  @Delete(':id')
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.notificationsService.remove(user.userId, id);
  }
}
