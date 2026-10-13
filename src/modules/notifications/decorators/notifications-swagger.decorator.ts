import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '@common/dto/response.dto';
import {
  ApiItemResponse,
  ApiListResponse,
} from '@common/decorators/api-response.decorator';
import {
  DeleteNotificationResponseDto,
  MarkAllReadResponseDto,
  NotificationListResponseDto,
  NotificationResponseDto,
  UnreadCountResponseDto,
} from '../dto/notification-response.dto';
import {
  PreferenceItemDto,
  UpdatePreferencesDto,
} from '../dto/notification-preference.dto';

const authDocs = [
  ApiCookieAuth('accessToken'),
  ApiBearerAuth('bearer'),
  ApiUnauthorizedResponse({
    description: 'Missing or invalid access token.',
    type: ApiErrorResponseDto,
  }),
  ApiResponse({
    status: 410,
    description: 'Access token expired. FE should refresh token then retry.',
    type: ApiErrorResponseDto,
  }),
];

const idParam = ApiParam({ name: 'id', type: Number, example: 152 });

export function ApiNotificationsControllerDocs() {
  return applyDecorators(ApiTags('notifications'));
}

export function ApiListNotificationsDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'List my notifications',
      description:
        'Cursor-paginated notifications of the current user, newest first. ' +
        'Response is NOT wrapped in { item }: { items, total, nextCursor, unreadCount }.',
    }),
    ...authDocs,
    ApiOkResponse({
      description: 'Notifications page.',
      type: NotificationListResponseDto,
    }),
    ApiBadRequestResponse({
      description:
        'Invalid query (limit out of 1..50, malformed cursor → errorCode NOTIFICATION_INVALID_CURSOR).',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiUnreadCountDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Count my unread notifications',
      description: 'Global unread total of the current user (badge value).',
    }),
    ...authDocs,
    ApiItemResponse(UnreadCountResponseDto, {
      description: 'Unread count.',
    }),
  );
}

export function ApiMarkNotificationReadDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Mark one notification as read',
      description:
        'Idempotent: an already-read notification is returned unchanged.',
    }),
    ...authDocs,
    idParam,
    ApiItemResponse(NotificationResponseDto, {
      description: 'The notification after marking it read.',
    }),
    ApiBadRequestResponse({
      description: 'id is not a number.',
      type: ApiErrorResponseDto,
    }),
    ApiNotFoundResponse({
      description:
        'Notification not found, belongs to another user, or already deleted.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiMarkAllNotificationsReadDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Mark all my notifications as read',
      description:
        'Optionally restricted to one board via body.boardId. Returns the new global unread count.',
    }),
    ...authDocs,
    ApiItemResponse(MarkAllReadResponseDto, {
      description: 'Number of rows updated and the global unread count.',
    }),
    ApiBadRequestResponse({
      description: 'Invalid body.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiDeleteNotificationDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Delete one notification',
      description:
        'Soft delete. Deleting an already-deleted notification returns 404.',
    }),
    ...authDocs,
    idParam,
    ApiItemResponse(DeleteNotificationResponseDto, {
      description: 'Deletion flag and the global unread count.',
    }),
    ApiBadRequestResponse({
      description: 'id is not a number.',
      type: ApiErrorResponseDto,
    }),
    ApiNotFoundResponse({
      description:
        'Notification not found, belongs to another user, or already deleted.',
      type: ApiErrorResponseDto,
    }),
  );
}

// ── Preferences (phần 08) ───────────────────────────────────────────

export function ApiNotificationPreferencesControllerDocs() {
  return applyDecorators(ApiTags('notifications'));
}

export function ApiGetNotificationPreferencesDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get my notification preferences',
      description:
        'Return every supported (type, channel) pair merged with defaults. ' +
        '17 items; (BOARD_INVITED, EMAIL) is never returned. Response is { items, total }.',
    }),
    ...authDocs,
    ApiListResponse(PreferenceItemDto, {
      description: 'Merged preferences.',
    }),
  );
}

export function ApiUpdateNotificationPreferencesDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Update my notification preferences',
      description:
        'Partial update: pairs not sent keep their value. Returns the merged list like GET.',
    }),
    ...authDocs,
    ApiBody({ type: UpdatePreferencesDto }),
    ApiListResponse(PreferenceItemDto, {
      description: 'Merged preferences after the update.',
    }),
    ApiBadRequestResponse({
      description:
        'Invalid item, duplicated pair, or unsupported (BOARD_INVITED, EMAIL) pair (errorCode NOTIFICATION_PREFERENCE_INVALID).',
      type: ApiErrorResponseDto,
    }),
  );
}
