import { Controller, Get, Param, ParseIntPipe, Res } from '@nestjs/common';
import { Response } from 'express';
import { CurrentUser } from '@common/decorators/current-user.decorator';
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

    // File do người dùng upload: cấm sniff + sandbox CSP để SVG/HTML không
    // chạy được script trên origin API. SVG luôn ép tải về thay vì mở inline,
    // vì trình duyệt thực thi <script> trong SVG mở trực tiếp.
    res.setHeader('Content-Type', target.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const disposition =
      target.mimeType === 'image/svg+xml' ? 'attachment' : 'inline';
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${encodeURIComponent(target.fileName)}"`,
    );
    res.sendFile(target.absolutePath);
  }
}
