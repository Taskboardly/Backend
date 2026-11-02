import { ApiProperty } from '@nestjs/swagger';

export class AttachmentResponseDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 'screenshot.png' })
  fileName: string;

  /** Link ký sẵn cho người xem qua endpoint download, không phải URL storage. */
  @ApiProperty({
    example:
      'http://localhost:8017/v1/attachments/1/download?u=7&exp=1793440800&sig=…',
  })
  fileUrl: string;

  @ApiProperty({ example: 'image/png' })
  mimeType: string;

  @ApiProperty({ example: 20480 })
  fileSize: number;
}
