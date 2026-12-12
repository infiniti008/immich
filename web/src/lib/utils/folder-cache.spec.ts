import { clearFolderCache, fromFolderCache, holdFolderCache } from '#lib/utils/folder-cache.ts';

describe('fromFolderCache', () => {
  // an earlier hold must not carry over into the next test
  beforeEach(() => holdFolderCache(-1_000_000));

  it('should load a list once while it is fresh', async () => {
    const load = vi.fn().mockResolvedValue(['a']);

    expect(await fromFolderCache('k', load, 1000)).toEqual(['a']);
    expect(await fromFolderCache('k', load, 30_000)).toEqual(['a']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('should share a load that is still running', async () => {
    const load = vi.fn().mockResolvedValue(1);

    await Promise.all([fromFolderCache('k', load, 1000), fromFolderCache('k', load, 1000)]);

    expect(load).toHaveBeenCalledTimes(1);
  });

  it('should load again when the list is old', async () => {
    const load = vi.fn().mockResolvedValue(1);

    await fromFolderCache('k', load, 1000);
    await fromFolderCache('k', load, 32_000);

    expect(load).toHaveBeenCalledTimes(2);
  });

  it('should load again after it was cleared', async () => {
    const load = vi.fn().mockResolvedValue(1);

    await fromFolderCache('k', load, 1000);
    clearFolderCache();
    await fromFolderCache('k', load, 1000);

    expect(load).toHaveBeenCalledTimes(2);
  });

  it('should not keep lists while files are still being filed after an upload', async () => {
    const load = vi.fn().mockResolvedValue(1);

    await fromFolderCache('k', load, 1000);
    holdFolderCache(2000);
    await fromFolderCache('k', load, 3000);
    await fromFolderCache('k', load, 4000);
    expect(load).toHaveBeenCalledTimes(3);

    await fromFolderCache('k', load, 23_000);
    await fromFolderCache('k', load, 24_000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('should keep lists of different folders apart', async () => {
    expect(await fromFolderCache('a', () => Promise.resolve(1), 1000)).toBe(1);
    expect(await fromFolderCache('b', () => Promise.resolve(2), 1000)).toBe(2);
  });

  it('should not serve a failed load again', async () => {
    await expect(fromFolderCache('k', () => Promise.reject(new Error('down')), 1000)).rejects.toThrow('down');
    await Promise.resolve();

    expect(await fromFolderCache('k', () => Promise.resolve('ok'), 1000)).toBe('ok');
  });

  it('should keep a list that is in use when there are too many', async () => {
    const used = vi.fn().mockResolvedValue(1);
    await fromFolderCache('used', used, 1000);
    for (let i = 0; i < 40; i++) {
      await fromFolderCache(`other-${i}`, () => Promise.resolve(i), 1000);
      await fromFolderCache('used', used, 1000);
    }

    expect(used).toHaveBeenCalledTimes(1);
  });

  it('should forget the oldest list when there are too many', async () => {
    const first = vi.fn().mockResolvedValue(1);
    await fromFolderCache('first', first, 1000);
    for (let i = 0; i < 30; i++) {
      await fromFolderCache(`other-${i}`, () => Promise.resolve(i), 1000);
    }
    await fromFolderCache('first', first, 1000);

    expect(first).toHaveBeenCalledTimes(2);
  });
});
