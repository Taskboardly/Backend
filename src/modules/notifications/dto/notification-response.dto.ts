import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationType } from '@prisma/client';
import { NotificationPayload } from '../notification-payload.types';

export class NotificationActorDto {
  @ApiProperty({ example: 3 })
  id: number;

  @ApiProperty({ example: 'Member' })
  displayName: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: null })
  avatar: string | null;
}

/** Response REST và payload socket `notification.new` (README 4.4). */
export class NotificationResponseDto {
  @ApiProperty({ example: 152 })
  id: number;

  @ApiProperty({
    enum: NotificationType,
    example: NotificationType.CARD_ASSIGNED,
  })
  type: NotificationType;

  @ApiPropertyOptional({ type: () => NotificationActorDto, nullable: true })
  actor: NotificationActorDto | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1 })
  boardId: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 87 })
  cardId: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: null })
  commentId: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: null })
  invitationId: number | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'Snapshot theo type (README mục 4.4). FE render câu chữ từ type + payload.',
    example: {
      boardTitle: 'PIPC Board',
      boardCode: 'PIPC',
      cardCode: 'PIPC-2',
      cardTitle: 'Fix login',
      actorDisplayName: 'Member',
    },
  })
  payload: NotificationPayload;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
  })
  readAt: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-09-26T08:12:00.000Z',
  })
  createdAt: string;
}

export class NotificationListResponseDto {
  @ApiProperty({ type: [NotificationResponseDto] })
  items: NotificationResponseDto[];

  @ApiProperty({
    example: 42,
    description: 'Số thông báo chưa xóa khớp filter (unreadOnly, boardId).',
  })
  total: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'MjAyNi0wOS0yNlQwODoxMjowMC4wMDBafDE1Mg',
  })
  nextCursor: string | null;

  @ApiProperty({
    example: 5,
    description: 'Tổng chưa đọc toàn cục, không phụ thuộc filter.',
  })
  unreadCount: number;
}

export class UnreadCountResponseDto {
  @ApiProperty({ example: 5 })
  unreadCount: number;
}

export class MarkAllReadResponseDto {
  @ApiProperty({ example: 3, description: 'Số dòng vừa chuyển sang đã đọc.' })
  updated: number;

  @ApiProperty({ example: 0 })
  unreadCount: number;
}

export class DeleteNotificationResponseDto {
  @ApiProperty({ example: true })
  deleted: true;

  @ApiProperty({ example: 4 })
  unreadCount: number;
}
