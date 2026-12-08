import { getTrustedPhotoSourceId } from 'src/utils/photo-source.js';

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
