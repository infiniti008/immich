import { getPhotoFolderMovePreview, getPhotoFolders, movePhotoFolderBatch } from '@immich/sdk';
import { beforeEach, describe, expect, it, MockedFunction, vi } from 'vitest';

import { listFolders, moveFolder, normalizeFolder } from 'src/commands/folder';

vi.mock('@immich/sdk');
vi.mock('src/utils.js', () => ({
  authenticate: vi.fn(() => Promise.resolve({})),
  requirePermissions: vi.fn(() => Promise.resolve()),
}));

const preview = getPhotoFolderMovePreview as MockedFunction<typeof getPhotoFolderMovePreview>;
const batch = movePhotoFolderBatch as MockedFunction<typeof movePhotoFolderBatch>;

const previewOf = (count: number) =>
  ({
    from: 'Илья',
    to: 'Слава/Илья',
    before: '2026-12-09T00:00:00.000Z',
    folders: count > 0 ? [{ folder: 'Илья', target: 'Слава/Илья', count }] : [],
  }) as never;

const options = { configDirectory: '' };

describe('normalizeFolder', () => {
  it('trims slashes and spaces and composes Unicode', () => {
    expect(normalizeFolder(' /Илья//2019/ ')).toBe('Илья/2019');
    expect(normalizeFolder('Й')).toBe('Й');
  });
});

describe('moveFolder', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.exitCode = undefined;
  });

  it('does nothing when the folder is empty', async () => {
    preview.mockResolvedValue(previewOf(0));

    await moveFolder('Илья', 'Слава/Илья', options);

    expect(batch).not.toHaveBeenCalled();
  });

  it('does not move anything in a dry run', async () => {
    preview.mockResolvedValue(previewOf(5));

    await moveFolder('Илья', 'Слава/Илья', options, { dryRun: true });

    expect(batch).not.toHaveBeenCalled();
  });

  it('follows the cursor until the server has no more files', async () => {
    preview.mockResolvedValue(previewOf(30));
    batch
      .mockResolvedValueOnce({ moved: 12, failed: 0, nextId: 'a' })
      .mockResolvedValueOnce({ moved: 12, failed: 0, nextId: 'b' })
      .mockResolvedValueOnce({
        moved: 6,
        failed: 0, // eslint-disable-next-line unicorn/no-null
        nextId: null,
      });

    await moveFolder(' /Илья/ ', 'Слава/Илья', options);

    expect(batch).toHaveBeenCalledTimes(3);
    expect(batch).toHaveBeenNthCalledWith(2, {
      photoFolderMoveDto: { from: 'Илья', to: 'Слава/Илья', before: '2026-12-09T00:00:00.000Z', afterId: 'a' },
    });
    expect(process.exitCode).toBeUndefined();
  });

  it('reports failed files with a non-zero exit code', async () => {
    preview.mockResolvedValue(previewOf(2));
    batch.mockResolvedValue({
      moved: 1,
      failed: 1, // eslint-disable-next-line unicorn/no-null
      nextId: null,
    });

    await moveFolder('Илья', 'Слава/Илья', options);

    expect(process.exitCode).toBe(1);
  });
});

describe('moveFolder for another account', () => {
  it('passes the account to the preview and to every batch', async () => {
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    preview.mockResolvedValue({ before: 'now', folders: [{ folder: 'A', target: 'B', count: 1 }] } as never);
    // eslint-disable-next-line unicorn/no-null
    batch.mockResolvedValue({ moved: 1, failed: 0, nextId: null });

    await moveFolder('A', 'B', options, { user: 'parents@immich.test' });

    expect(preview).toHaveBeenCalledWith({ $from: 'A', to: 'B', user: 'parents@immich.test' });
    expect(batch.mock.calls[0][0].photoFolderMoveDto.user).toBe('parents@immich.test');
  });
});

describe('listFolders', () => {
  it('prints every folder with its count', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    (getPhotoFolders as MockedFunction<typeof getPhotoFolders>).mockResolvedValue({
      folders: [{ folder: 'Илья', count: 3 }],
    } as never);

    await listFolders(options);

    expect(console.log).toHaveBeenCalledWith('3\tИлья');
  });
});
