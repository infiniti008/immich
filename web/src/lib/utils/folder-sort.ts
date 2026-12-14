import { FolderSortBy } from '#lib/stores/preferences.store.ts';

/** The files of a folder arrive in the order of their names, which also decides between files of the same moment */
export const sortFolderAssets = <T extends { fileCreatedAt: string }>(assets: T[], sortBy: FolderSortBy): T[] => {
  if (sortBy === FolderSortBy.Name) {
    return assets;
  }

  const oldestFirst = [...assets].sort((a, b) => Date.parse(a.fileCreatedAt) - Date.parse(b.fileCreatedAt));
  return sortBy === FolderSortBy.Oldest ? oldestFirst : oldestFirst.reverse();
};
