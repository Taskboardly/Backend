import { Controller, Get, Param, ParseIntPipe, Res } from '@nestjs/common';
import { Response } from 'express';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { applyUserFileHeaders } from '@common/upload/upload.utils';
import { JwtPayload } from '@/types/jwt-payload.type';
import {
  ApiAttachmentsControllerDocs,
  ApiDownloadAttachmentDocs,
} from './decorators/attachments-swagger.decorator';
import { AttachmentsService } from './attachments.service';

@ApiAttachmentsControllerDocs()
@Controller()
export class AttachmentsController {
  constructor(private readonly attachmentsService: AttachmentsService) {}

  @ApiDownloadAttachmentDocs()
  @Get('attachments/:id/download')
  async download(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ): Promise<void> {
    const target = await this.attachmentsService.getDownloadTarget(user, id);

    if (target.type === 'redirect') {
      res.redirect(302, target.url);
      return;
    }

    // File do người dùng upload: nosniff + CORP cross-origin (thumbnail <img>
    // từ origin FE) + CSP sandbox cho loại không phải ảnh/PDF. SVG luôn ép
    // tải về thay vì mở inline, vì trình duyệt thực thi <script> trong SVG
    // mở trực tiếp. Nhánh S3 xử lý tương đương qua presigned URL.
    res.setHeader('Content-Type', target.mimeType);
    applyUserFileHeaders(res, target.mimeType);
    const disposition =
      target.mimeType === 'image/svg+xml' ? 'attachment' : 'inline';
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${encodeURIComponent(target.fileName)}"`,
    );
    res.sendFile(target.absolutePath);
  }
}
