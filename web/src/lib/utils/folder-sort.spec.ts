import { FolderSortBy } from '#lib/stores/preferences.store.ts';
import { sortFolderAssets } from '#lib/utils/folder-sort.ts';

const asset = (name: string, fileCreatedAt: string) => ({ name, fileCreatedAt });

describe('sortFolderAssets', () => {
  const byName = [
    asset('a', '2024-05-02T10:00:00.000Z'),
    asset('b', '2023-01-01T10:00:00.000Z'),
    asset('c', '2025-03-01T10:00:00.000Z'),
    asset('d', '2023-01-01T10:00:00.000Z'),
  ];
  const names = (sortBy: FolderSortBy) => sortFolderAssets(byName, sortBy).map(({ name }) => name);

  it('should keep the order of the names', () => {
    expect(names(FolderSortBy.Name)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('should put the oldest first, files of one moment by name', () => {
    expect(names(FolderSortBy.Oldest)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('should put the newest first', () => {
    expect(names(FolderSortBy.Newest)).toEqual(['c', 'a', 'd', 'b']);
  });

  it('should not change the list it was given', () => {
    sortFolderAssets(byName, FolderSortBy.Newest);

    expect(byName.map(({ name }) => name)).toEqual(['a', 'b', 'c', 'd']);
  });
});
