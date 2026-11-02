import { applyDecorators } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '@common/dto/response.dto';

export function ApiAttachmentsControllerDocs() {
  return applyDecorators(ApiTags('attachments'));
}

export function ApiDownloadAttachmentDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Download attachment',
      description:
        'Trả nội dung file (redirect tới presigned URL nếu dùng S3, hoặc ' +
        'stream trực tiếp nếu lưu local). Không dùng Bearer: gọi đúng ' +
        '`fileUrl` API trả về (đã kèm `u`, `exp`, `sig` — chữ ký HMAC cho ' +
        'người xem, sống 1–2 giờ). Người được cấp link phải còn là thành ' +
        'viên board chứa comment/card sở hữu attachment. Ảnh/PDF mở ' +
        'inline; SVG luôn trả Content-Disposition: attachment.',
    }),
    ApiParam({ name: 'id', type: Number, example: 1 }),
    ApiUnauthorizedResponse({
      description: 'Missing, tampered or expired download link signature.',
      type: ApiErrorResponseDto,
    }),
    ApiForbiddenResponse({
      description:
        'The user the link was issued to is no longer a board member.',
      type: ApiErrorResponseDto,
    }),
    ApiNotFoundResponse({
      description: 'Attachment not found.',
      type: ApiErrorResponseDto,
    }),
  );
}
