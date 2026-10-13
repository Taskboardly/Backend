import { Body, Controller, Get, Put } from '@nestjs/common';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { JwtPayload } from '@/types/jwt-payload.type';
import {
  ApiGetNotificationPreferencesDocs,
  ApiNotificationPreferencesControllerDocs,
  ApiUpdateNotificationPreferencesDocs,
} from './decorators/notifications-swagger.decorator';
import { UpdatePreferencesDto } from './dto/notification-preference.dto';
import { NotificationPreferencesService } from './notification-preferences.service';

/** D15: controller riêng, không đụng MeController; userId luôn từ token. */
@ApiNotificationPreferencesControllerDocs()
@Controller('me/notification-preferences')
export class NotificationPreferencesController {
  constructor(
    private readonly preferencesService: NotificationPreferencesService,
  ) {}

  @ApiGetNotificationPreferencesDocs()
  @Get()
  getPreferences(@CurrentUser() user: JwtPayload) {
    return this.preferencesService.getMerged(user.userId);
  }

  @ApiUpdateNotificationPreferencesDocs()
  @Put()
  updatePreferences(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdatePreferencesDto,
  ) {
    return this.preferencesService.update(user.userId, dto);
  }
}
