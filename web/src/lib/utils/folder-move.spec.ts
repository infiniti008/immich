import { getFolderName, getPasteTarget, runFolderMove } from '#lib/utils/folder-move.ts';

describe('getPasteTarget', () => {
  it('should put the folder inside the destination under its own name', () => {
    expect(getPasteTarget('Trips/Turkey', 'Family')).toBe('Family/Turkey');
  });

  it('should put the folder at the top of the library', () => {
    expect(getPasteTarget('Trips/Turkey', '')).toBe('Turkey');
  });

  it('should not move a folder to where it already is', () => {
    expect(getPasteTarget('Trips/Turkey', 'Trips')).toBeUndefined();
    expect(getPasteTarget('Turkey', '')).toBeUndefined();
  });

  it('should not move a folder into itself or into a folder inside it', () => {
    expect(getPasteTarget('Trips', 'Trips')).toBeUndefined();
    expect(getPasteTarget('Trips', 'Trips/Turkey')).toBeUndefined();
  });

  it('should allow a folder next to one whose name starts the same', () => {
    expect(getPasteTarget('Trips', 'Trips 2')).toBe('Trips 2/Trips');
  });

  it('should refuse a destination that is too deep', () => {
    const deep = Array.from({ length: 16 }, (_, index) => `d${index}`).join('/');
    expect(getPasteTarget('Turkey', deep)).toBeUndefined();
  });
});

describe('getFolderName', () => {
  it('should give the last name of the folder', () => {
    expect(getFolderName('Trips/Turkey')).toBe('Turkey');
    expect(getFolderName('Turkey')).toBe('Turkey');
  });
});

describe('runFolderMove', () => {
  it('should continue from the cursor until no files are left', async () => {
    const step = vi
      .fn()
      .mockResolvedValueOnce({ moved: 12, failed: 0, nextId: 'a' })
      .mockResolvedValueOnce({ moved: 11, failed: 1, nextId: 'b' })
      .mockResolvedValueOnce({ moved: 3, failed: 0, nextId: null });
    const onProgress = vi.fn();

    const result = await runFolderMove(step, { onProgress, isCancelled: () => false });

    expect(result).toEqual({ moved: 26, failed: 1, cancelled: false });
    expect(step.mock.calls).toEqual([[undefined], ['a'], ['b']]);
    expect(onProgress).toHaveBeenLastCalledWith(26, 1);
  });

  it('should stop between groups when cancelled', async () => {
    let cancelled = false;
    const step = vi.fn().mockImplementation(() => {
      cancelled = true;
      return Promise.resolve({ moved: 12, failed: 0, nextId: 'a' });
    });

    const result = await runFolderMove(step, { onProgress: vi.fn(), isCancelled: () => cancelled });

    expect(result).toEqual({ moved: 12, failed: 0, cancelled: true });
    expect(step).toHaveBeenCalledTimes(1);
  });

  it('should pass on an error from the server', async () => {
    const step = vi.fn().mockRejectedValue(new Error('down'));

    await expect(runFolderMove(step, { onProgress: vi.fn(), isCancelled: () => false })).rejects.toThrow('down');
  });
});
