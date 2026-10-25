import { ServerResponse } from 'node:http';
import {
  applyUserFileHeaders,
  mimeTypeForStoredExtension,
  resolveStoredExtension,
} from './upload.utils';

const makeRes = () => {
  const headers: Record<string, string> = {};
  const res = {
    setHeader: jest.fn((name: string, value: string) => {
      headers[name] = value;
    }),
  };
  return { res: res as unknown as ServerResponse, headers };
};

describe('mimeTypeForStoredExtension', () => {
  it('should map a stored extension back to its mimetype', () => {
    expect(mimeTypeForStoredExtension('.png')).toBe('image/png');
    expect(mimeTypeForStoredExtension('.PDF')).toBe('application/pdf');
    expect(mimeTypeForStoredExtension('.svg')).toBe('image/svg+xml');
  });

  it('should return an empty string for unknown extensions', () => {
    expect(mimeTypeForStoredExtension('.html')).toBe('');
    expect(mimeTypeForStoredExtension('')).toBe('');
  });
});

describe('applyUserFileHeaders', () => {
  it('should always set nosniff and allow cross-origin embedding', () => {
    const { res, headers } = makeRes();

    applyUserFileHeaders(res, 'image/png');

    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Cross-Origin-Resource-Policy']).toBe('cross-origin');
  });

  it('should not sandbox bitmap images or PDF so they still open inline', () => {
    for (const mime of ['image/png', 'image/jpeg', 'application/pdf']) {
      const { res, headers } = makeRes();
      applyUserFileHeaders(res, mime);
      expect(headers['Content-Security-Policy']).toBeUndefined();
    }
  });

  it('should sandbox SVG, documents and unknown types', () => {
    for (const mime of ['image/svg+xml', 'text/plain', '', 'text/html']) {
      const { res, headers } = makeRes();
      applyUserFileHeaders(res, mime);
      expect(headers['Content-Security-Policy']).toBe(
        "default-src 'none'; sandbox",
      );
    }
  });
});

describe('resolveStoredExtension', () => {
  it('should map an allow-listed mimetype to its extension', () => {
    expect(resolveStoredExtension('image/png')).toBe('.png');
    expect(resolveStoredExtension('image/jpeg')).toBe('.jpg');
    expect(resolveStoredExtension('image/svg+xml')).toBe('.svg');
    expect(resolveStoredExtension('application/zip')).toBe('.zip');
  });

  it('should ignore parameters and letter case', () => {
    expect(resolveStoredExtension('IMAGE/JPEG; charset=binary')).toBe('.jpg');
    expect(resolveStoredExtension('  text/plain  ')).toBe('.txt');
  });

  it('should return no extension for unknown or dangerous mimetypes', () => {
    expect(resolveStoredExtension('text/html')).toBe('');
    expect(resolveStoredExtension('application/octet-stream')).toBe('');
    expect(resolveStoredExtension('')).toBe('');
  });
});
