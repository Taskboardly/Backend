import { mock, MockProxy } from 'jest-mock-extended';
import { Response } from 'express';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { DownloadLinkQueryDto } from './dto/download-link-query.dto';

const link: DownloadLinkQueryDto = {
  u: 1,
  exp: 1793440800,
  sig: 'x'.repeat(43),
};

const makeRes = () => {
  const headers: Record<string, string> = {};
  const res = {
    setHeader: jest.fn((name: string, value: string) => {
      headers[name] = value;
    }),
    sendFile: jest.fn(),
    redirect: jest.fn(),
  };
  return { res: res as unknown as Response, raw: res, headers };
};

describe('AttachmentsController', () => {
  let service: MockProxy<AttachmentsService>;
  let controller: AttachmentsController;

  beforeEach(() => {
    service = mock<AttachmentsService>();
    controller = new AttachmentsController(service);
  });

  describe('download (local driver)', () => {
    it('should stream bitmap images inline with nosniff and cross-origin CORP, without sandbox', async () => {
      service.getDownloadTarget.mockResolvedValue({
        type: 'local',
        root: '/srv/uploads',
        path: 'a.png',
        fileName: 'photo.png',
        mimeType: 'image/png',
      });
      const { res, raw, headers } = makeRes();

      await controller.download(1, link, res);

      expect(headers['Content-Type']).toBe('image/png');
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['Cross-Origin-Resource-Policy']).toBe('cross-origin');
      expect(headers['Content-Security-Policy']).toBeUndefined();
      expect(headers['Content-Disposition']).toBe(
        'inline; filename="photo.png"',
      );
      expect(raw.sendFile).toHaveBeenCalledWith('a.png', {
        root: '/srv/uploads',
      });
      expect(service.getDownloadTarget).toHaveBeenCalledWith(1, link);
    });

    it('should force SVG to download and sandbox it', async () => {
      service.getDownloadTarget.mockResolvedValue({
        type: 'local',
        root: '/srv/uploads',
        path: 'a.svg',
        fileName: 'logo.svg',
        mimeType: 'image/svg+xml',
      });
      const { res, headers } = makeRes();

      await controller.download(1, link, res);

      expect(headers['Content-Disposition']).toBe(
        'attachment; filename="logo.svg"',
      );
      expect(headers['Content-Security-Policy']).toBe(
        "default-src 'none'; sandbox",
      );
    });

    it('should keep PDF inline without sandbox so the browser viewer still works', async () => {
      service.getDownloadTarget.mockResolvedValue({
        type: 'local',
        root: '/srv/uploads',
        path: 'a.pdf',
        fileName: 'spec.pdf',
        mimeType: 'application/pdf',
      });
      const { res, headers } = makeRes();

      await controller.download(1, link, res);

      expect(headers['Content-Disposition']).toBe(
        'inline; filename="spec.pdf"',
      );
      expect(headers['Content-Security-Policy']).toBeUndefined();
    });
  });

  describe('download (s3 driver)', () => {
    it('should redirect to the presigned url without touching headers', async () => {
      service.getDownloadTarget.mockResolvedValue({
        type: 'redirect',
        url: 'https://bucket.s3/presigned',
        fileName: 'logo.svg',
        mimeType: 'image/svg+xml',
      });
      const { res, raw } = makeRes();

      await controller.download(1, link, res);

      expect(raw.redirect).toHaveBeenCalledWith(
        302,
        'https://bucket.s3/presigned',
      );
      expect(raw.setHeader).not.toHaveBeenCalled();
      expect(raw.sendFile).not.toHaveBeenCalled();
    });
  });
});
