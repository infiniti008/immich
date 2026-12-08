import { getTrustedPhotoSourceId, parsePhotoPathHeader } from 'src/utils/photo-source.js';

describe('parsePhotoPathHeader', () => {
  it('rejects raw non-ASCII values, which arrive garbled', () => {
    expect(parsePhotoPathHeader(Buffer.from('Café').toString('latin1'))).toBeUndefined();
    expect(parsePhotoPathHeader(encodeURIComponent('Café'))).toBe('Café');
  });

  it('limits the total length of the path', () => {
    expect(parsePhotoPathHeader(Array.from({ length: 5 }, () => 'a'.repeat(204)).join('/'))).toBeDefined();
    expect(parsePhotoPathHeader(Array.from({ length: 5 }, () => 'a'.repeat(205)).join('/'))).toBeUndefined();
  });
});

describe(getTrustedPhotoSourceId.name, () => {
  const proxyToken = 'a'.repeat(64);

  it('requires the proxy token unless in direct mode', () => {
    expect(getTrustedPhotoSourceId({ folders: {}, proxyToken }, { sourceId: 'tablet' })).toBeUndefined();
    expect(getTrustedPhotoSourceId({ folders: {}, proxyToken }, { sourceId: 'tablet', proxyToken })).toBe('tablet');
    expect(getTrustedPhotoSourceId({ folders: {}, direct: true }, { sourceId: 'tablet' })).toBe('tablet');
  });

  it('rejects a malformed source in direct mode', () => {
    expect(getTrustedPhotoSourceId({ folders: {}, direct: true }, { sourceId: '../tablet' })).toBeUndefined();
    expect(getTrustedPhotoSourceId({ folders: {}, direct: true })).toBeUndefined();
  });
});
