import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '@common/dto/response.dto';
import { ApiItemResponse } from '@common/decorators/api-response.decorator';
import { ApiSingleFileUploadDocs, IMAGE_MIME_TYPES } from '@common/upload';
import { UserResponseDto } from '@modules/users/dto/user-response.dto';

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

export function ApiMeControllerDocs() {
  return applyDecorators(ApiTags('me'));
}

export function ApiGetProfileDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get my profile',
      description: 'Return the profile of the currently authenticated user.',
    }),
    ...authDocs,
    ApiItemResponse(UserResponseDto, {
      description: 'Current user profile.',
    }),
  );
}

export function ApiUpdateProfileDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Update my profile',
      description: 'Update displayName, avatar, or phone of the current user.',
    }),
    ...authDocs,
    ApiItemResponse(UserResponseDto, {
      description: 'Updated profile.',
    }),
    ApiBadRequestResponse({
      description: 'Invalid payload.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiUploadAvatarDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Upload my avatar',
      description:
        'Upload an image file and set it as the current user avatar.',
    }),
    ...authDocs,
    ApiSingleFileUploadDocs({
      fieldName: 'avatar',
      allowedMimeTypes: IMAGE_MIME_TYPES,
    }),
    ApiItemResponse(UserResponseDto, {
      description: 'Updated profile with the new avatar URL.',
    }),
    ApiBadRequestResponse({
      description: 'Missing file, unsupported type, or file too large.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiChangePasswordDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Change password',
      description:
        'Verify current password then replace it with the new password. ' +
        'A Google-created account without a password may omit currentPassword to set its first one.',
    }),
    ...authDocs,
    ApiNoContentResponse({ description: 'Password changed successfully.' }),
    ApiBadRequestResponse({
      description:
        'Current password is incorrect (or missing while one is set) or payload is invalid.',
      type: ApiErrorResponseDto,
    }),
  );
}
