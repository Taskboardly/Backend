import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { Public } from '@common/decorators/public.decorator';
import { applyUserFileHeaders } from '@common/upload/upload.utils';
import {
  ApiAttachmentsControllerDocs,
  ApiDownloadAttachmentDocs,
} from './decorators/attachments-swagger.decorator';
import { AttachmentsService } from './attachments.service';
import { DownloadLinkQueryDto } from './dto/download-link-query.dto';

@ApiAttachmentsControllerDocs()
@Controller()
export class AttachmentsController {
  constructor(private readonly attachmentsService: AttachmentsService) {}

  // Mở bằng <a href>/<img src> nên không có Bearer: xác thực bằng chữ ký
  // trong link (u/exp/sig) thay cho JwtAuthGuard, rồi vẫn kiểm quyền board.
  @Public()
  @ApiDownloadAttachmentDocs()
  @Get('attachments/:id/download')
  async download(
    @Param('id', ParseIntPipe) id: number,
    @Query() link: DownloadLinkQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const target = await this.attachmentsService.getDownloadTarget(id, link);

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
    res.sendFile(target.path, { root: target.root });
  }
}
