import { resolveStoredExtension } from './upload.utils';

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
