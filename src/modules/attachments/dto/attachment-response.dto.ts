import { ApiProperty } from '@nestjs/swagger';

export class AttachmentResponseDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 'screenshot.png' })
  fileName: string;

  /** Link qua endpoint download có kiểm tra quyền, không phải URL storage. */
  @ApiProperty({ example: 'http://localhost:8017/v1/attachments/1/download' })
  fileUrl: string;

  @ApiProperty({ example: 'image/png' })
  mimeType: string;

  @ApiProperty({ example: 20480 })
  fileSize: number;
}
