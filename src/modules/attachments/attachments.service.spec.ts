import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { BusinessException } from '@common/exceptions/business.exception';
import { BoardAccessService } from '@modules/boards/board-access.service';
import { StorageService } from '@shared/storage/storage.service';
import { AttachmentsService, DownloadLink } from './attachments.service';
import { AttachmentsRepository } from './repositories/attachments.repository';

const NOW = new Date('2026-11-02T13:30:00.000Z');
const HOUR = 60 * 60;

const config: Record<string, string> = {
  'jwt.accessSecret': 'a'.repeat(32),
  'app.publicUrl': 'https://taskboardly.com/',
  'app.apiPrefix': 'api/v1',
};

const attachment = {
  id: 3,
  fileName: 'plan.docx',
  mimeType: 'application/msword',
  fileSize: 100,
};

const linkOf = (fileUrl: string): DownloadLink => {
  const params = new URL(fileUrl).searchParams;
  return {
    u: Number(params.get('u')),
    exp: Number(params.get('exp')),
    sig: params.get('sig')!,
  };
};

describe('AttachmentsService download links', () => {
  let service: AttachmentsService;
  let repository: MockProxy<AttachmentsRepository>;
  let storage: MockProxy<StorageService>;
  let boardAccess: MockProxy<BoardAccessService>;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    repository = mock<AttachmentsRepository>();
    storage = mock<StorageService>();
    boardAccess = mock<BoardAccessService>();
    const configService = {
      get: jest.fn((key: string, fallback?: string) => config[key] ?? fallback),
      getOrThrow: jest.fn((key: string) => config[key]),
    } as unknown as ConfigService;
    service = new AttachmentsService(
      repository,
      storage,
      boardAccess,
      configService,
    );

    repository.findActiveWithBoardContext.mockResolvedValue({
      id: 3,
      fileName: 'plan.docx',
      fileKey: 'attachments/abc.docx',
      mimeType: 'application/msword',
      card: { boardId: 9 },
      comment: null,
    } as never);
    storage.getAccessTarget.mockResolvedValue({
      type: 'local',
      absolutePath: '/srv/uploads/attachments/abc.docx',
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('signs the download url for the viewer with an hour-aligned expiry of 1–2 hours', () => {
    const { fileUrl } = service.toResponse(attachment, 7);
    const url = new URL(fileUrl);
    const link = linkOf(fileUrl);
    const nowSeconds = NOW.getTime() / 1000;

    expect(url.origin + url.pathname).toBe(
      'https://taskboardly.com/api/v1/attachments/3/download',
    );
    expect(link.u).toBe(7);
    expect(link.exp % HOUR).toBe(0);
    expect(link.exp - nowSeconds).toBeGreaterThan(HOUR);
    expect(link.exp - nowSeconds).toBeLessThanOrEqual(2 * HOUR);
    expect(link.sig).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('keeps the same url within one hour window so browsers can cache it', () => {
    const first = service.toResponse(attachment, 7).fileUrl;
    jest.setSystemTime(new Date('2026-11-02T13:59:59.000Z'));

    expect(service.toResponse(attachment, 7).fileUrl).toBe(first);
  });

  it('accepts its own link and checks board membership for the signed user', async () => {
    const link = linkOf(service.toResponse(attachment, 7).fileUrl);

    const target = await service.getDownloadTarget(3, link);

    expect(boardAccess.ensureMember).toHaveBeenCalledWith(9, 7);
    expect(storage.getAccessTarget).toHaveBeenCalledWith(
      'attachments/abc.docx',
      { mimeType: 'application/msword', fileName: 'plan.docx' },
    );
    expect(target).toEqual(
      expect.objectContaining({ type: 'local', fileName: 'plan.docx' }),
    );
  });

  it.each([
    ['another attachment id', (l: DownloadLink) => [4, l] as const],
    ['another user', (l: DownloadLink) => [3, { ...l, u: 8 }] as const],
    [
      'an extended expiry',
      (l: DownloadLink) => [3, { ...l, exp: l.exp + HOUR }] as const,
    ],
    [
      'a tampered signature',
      (l: DownloadLink) =>
        [
          3,
          {
            ...l,
            sig: `${l.sig.slice(0, -1)}${l.sig.endsWith('A') ? 'B' : 'A'}`,
          },
        ] as const,
    ],
  ])('rejects a link reused for %s', async (_case, mutate) => {
    const [id, link] = mutate(
      linkOf(service.toResponse(attachment, 7).fileUrl),
    );

    await expect(service.getDownloadTarget(id, link)).rejects.toMatchObject({
      status: HttpStatus.UNAUTHORIZED,
    });
    expect(boardAccess.ensureMember).not.toHaveBeenCalled();
    expect(repository.findActiveWithBoardContext).not.toHaveBeenCalled();
  });

  it('rejects an expired link', async () => {
    const link = linkOf(service.toResponse(attachment, 7).fileUrl);
    jest.setSystemTime(new Date(link.exp * 1000));

    await expect(service.getDownloadTarget(3, link)).rejects.toBeInstanceOf(
      BusinessException,
    );
  });

  it('rejects links signed with a different secret', async () => {
    const link = linkOf(service.toResponse(attachment, 7).fileUrl);
    const otherConfig = {
      get: jest.fn((key: string, fallback?: string) => config[key] ?? fallback),
      getOrThrow: jest.fn((key: string) =>
        key === 'jwt.accessSecret' ? 'b'.repeat(32) : config[key],
      ),
    } as unknown as ConfigService;
    const other = new AttachmentsService(
      repository,
      storage,
      boardAccess,
      otherConfig,
    );

    await expect(other.getDownloadTarget(3, link)).rejects.toMatchObject({
      status: HttpStatus.UNAUTHORIZED,
    });
  });
});
