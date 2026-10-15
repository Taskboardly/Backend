import { ApiProperty } from '@nestjs/swagger';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  ValidateNested,
} from 'class-validator';
import { PREFERENCE_PAIR_COUNT } from '../notification.constants';

export class PreferenceItemDto {
  @ApiProperty({
    enum: NotificationType,
    example: NotificationType.CARD_ASSIGNED,
  })
  @IsEnum(NotificationType)
  type: NotificationType;

  @ApiProperty({
    enum: NotificationChannel,
    example: NotificationChannel.EMAIL,
  })
  @IsEnum(NotificationChannel)
  channel: NotificationChannel;

  @ApiProperty({ example: false })
  @IsBoolean() // JSON boolean thật; "true" (string) → 400
  enabled: boolean;
}

export class UpdatePreferencesDto {
  @ApiProperty({
    type: [PreferenceItemDto],
    minItems: 1,
    maxItems: PREFERENCE_PAIR_COUNT,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PREFERENCE_PAIR_COUNT)
  @ValidateNested({ each: true })
  @Type(() => PreferenceItemDto)
  items: PreferenceItemDto[];
}

export class PreferencesResponseDto {
  @ApiProperty({ type: [PreferenceItemDto] })
  items: PreferenceItemDto[];

  @ApiProperty({ example: PREFERENCE_PAIR_COUNT })
  total: number;
}
