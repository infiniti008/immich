import { waitForFiling } from '#lib/utils/folder-upload.ts';

const instantly = () => Promise.resolve();

describe('waitForFiling', () => {
  it('should be done at once when nothing was uploaded', async () => {
    const isFiled = vi.fn();

    expect(await waitForFiling([], isFiled, instantly)).toBe(true);
    expect(isFiled).not.toHaveBeenCalled();
  });

  it('should wait until the files are filed', async () => {
    const calls = new Map<string, number>();
    const isFiled = (id: string) => {
      calls.set(id, (calls.get(id) ?? 0) + 1);
      return Promise.resolve(calls.get(id)! >= 3);
    };

    expect(await waitForFiling(['a', 'b'], isFiled, instantly)).toBe(true);
    expect(calls.get('a')).toBe(3);
  });

  it('should give up when nothing is filed any more', async () => {
    const isFiled = vi.fn().mockResolvedValue(false);

    expect(await waitForFiling(['a'], isFiled, instantly)).toBe(false);
    expect(isFiled).toHaveBeenCalledTimes(40);
  });

  it('should ask about three files only while none of a large batch is filed', async () => {
    const ids = Array.from({ length: 100 }, (_, index) => `id-${index}`);
    const isFiled = vi.fn().mockResolvedValue(false);

    await waitForFiling(ids, isFiled, instantly);

    expect(isFiled).toHaveBeenCalledTimes(120);
    expect(isFiled).toHaveBeenCalledWith('id-99');
    expect(isFiled).toHaveBeenCalledWith('id-0');
  });

  it('should go on when the last file of a large batch never gets filed', async () => {
    const ids = Array.from({ length: 100 }, (_, index) => `id-${index}`);
    const isFiled = vi.fn((id: string) => Promise.resolve(id !== 'id-99'));

    expect(await waitForFiling(ids, isFiled, instantly)).toBe(false);
    expect(isFiled).toHaveBeenCalledWith('id-98');
  });

  it('should keep waiting for a file that is missing after the last one was filed', async () => {
    const ids = Array.from({ length: 30 }, (_, index) => `id-${index}`);
    let round = 0;
    const isFiled = vi.fn((id: string) => Promise.resolve(id !== 'id-3' || round >= 2));
    const wait = () => {
      round++;
      return Promise.resolve();
    };

    expect(await waitForFiling(ids, isFiled, wait)).toBe(true);
  });
});
